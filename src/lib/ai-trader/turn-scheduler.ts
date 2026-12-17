// AI 트레이더 일일 턴 스케줄러 — prod(Railway 단일 컨테이너)의 Next.js 서버 프로세스 안에서
// 평일 16:45(기본, KST)에 차트콕·뉴스콕·재무콕 실턴(scripts/ai-trader/run-turn-live.mjs)을 순차 실행한다.
// 워치 배치 스케줄러(src/lib/watch/scheduler.ts)와 같은 상주-틱 패턴이라 별도 크론 인프라가 필요 없다.
//
// 파이프라인: krchart 오늘 갱신 확인(스크리너 미갱신이면 refresh 유도 후 대기) → 소스별 턴 실행
//   (당일 판단 로그가 있으면 스킵 — 재배포·재기동 중복 방어) → 요약 → 디스코드 봇 REST 1회 전송.
// 휴장 판정은 krchart 오늘 봉 유무로 한다(주말·공휴일은 자동 생략, 1회 보고).
//
// 수동 재실행: POST /api/ai-trader/cron/tick  (Authorization: Bearer $AI_TRADER_CRON_SECRET, ?force=1)
//
// 환경변수(모두 기본값 있음 — dev 스택에서도 동작):
//   AI_TRADER_TURN_HOUR_KST(기본 16) · AI_TRADER_TURN_MINUTE_KST(기본 45)
//   JAROO_DISABLE_AI_TRADER_SCHEDULER  '1'이면 상시 스케줄러 비활성화(tick 라우트는 동작)
//   AITRADER_URL(3042) · PAPER_TRADE_URL(3041) · KRCHART_BASE_URL(13100) · NEWS_BASE_URL · FINANCE_BASE_URL
//     — 러너(run-turn-live.mjs)·호스트 스크립트와 같은 이름. 사이드카 주소 하나로 턴과 저널이 같은 원장을 봐야 한다.
//     (AI_TRADER_URL 도 하위호환으로 받지만 혼용 금지 — 2026-12-01 사고: 테스트가 AITRADER_URL 로 스크래치를
//      지정했는데 스케줄러가 AI_TRADER_URL 만 읽어 실제 저널에 허위 기록이 쓰였다.)
//   AI_TRADER_DEEPSCAN_API  ④딥스캔 엔드포인트. 기본 웹 /api/deepscan(dev 무과금).
//     prod는 과금 게이트(401)를 피하려 크롤러 canonical 직통을 설정한다:
//     http://127.0.0.1:3040/api/source/wisereport-fnguide-krx-polygon-fmp-deepscan-package/deepscan/canonical
//   NEWS_BASE_URL · FINANCE_BASE_URL  러너(run-turn-live.mjs)가 받는 소스 서비스 베이스
//   OPENGATEWAY_API_KEY(턴 LLM) · DISCORD_BOT_TOKEN + AI_TRADER_ALERT_CHANNEL_ID(요약 전송)

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const TICK_INTERVAL_MS = 60_000
const DEFAULT_TURN_HOUR_KST = 16
const DEFAULT_TURN_MINUTE_KST = 45
const TURN_TIMEOUT_MS = 15 * 60_000
const SCREENER_WAIT_MS = 10 * 60_000
const SCREENER_POLL_MS = 15_000
const DISCORD_MESSAGE_LIMIT = 1900

const RUNNER_SCRIPT = path.join('scripts', 'ai-trader', 'run-turn-live.mjs')
const OUTPUT_DIR = path.join('scripts', 'ai-trader', 'output')

const TURN_SOURCES = ['chart', 'news', 'finance'] as const
type TurnSource = (typeof TURN_SOURCES)[number]

const SOURCE_META: Record<TurnSource, { label: string; slug: string }> = {
  chart: { label: '차트콕', slug: 'chart-cok' },
  news: { label: '뉴스콕', slug: 'news-cok' },
  finance: { label: '재무콕', slug: 'finance-cok' },
}

export type AiTraderTurnRunKind =
  | 'ran' // 한 소스라도 실제 실행(부분 실패 포함)
  | 'nothing-to-do' // 전부 당일 이미 실행(침묵)
  | 'holiday' // 오늘 봉 없음 — 휴장/시장 데이터 없음(생략 보고)
  | 'krchart-unreachable' // krchart 자체 응답 불가 — 다음 틱 재시도
  | 'screener-failed' // 오늘 갱신 확보 실패 — 다음 틱 재시도

export type AiTraderTurnRunResult = {
  date: string
  kind: AiTraderTurnRunKind
  ran: string[]
  skipped: string[]
  failed: Array<{ source: string; reason: string }>
  lines: string[]
}

// ---------------------------------------------------------------- 시간(KST)

type KstParts = { date: string; hour: number; minute: number }

function kstNowParts(): KstParts {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = Object.fromEntries(formatter.formatToParts(new Date()).map((part) => [part.type, part.value]))
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  }
}

function parseNonNegativeInteger(raw: string | undefined, fallback: number, max: number): number {
  const parsed = Number(raw)
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= max ? parsed : fallback
}

function resolveTurnHour(): number {
  return parseNonNegativeInteger(process.env.AI_TRADER_TURN_HOUR_KST, DEFAULT_TURN_HOUR_KST, 23)
}

function resolveTurnMinute(): number {
  return parseNonNegativeInteger(process.env.AI_TRADER_TURN_MINUTE_KST, DEFAULT_TURN_MINUTE_KST, 59)
}

// ---------------------------------------------------------------- 공용

function trimTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '')
}

type RunnerEnv = {
  aiTraderUrl: string
  paperTradeUrl: string
  deepScanApi: string
  krchartBaseUrl: string
}

function resolveRunnerEnv(): RunnerEnv {
  const webPort = process.env.PORT ?? '3000'
  return {
    aiTraderUrl: trimTrailingSlash(process.env.AITRADER_URL ?? process.env.AI_TRADER_URL ?? 'http://127.0.0.1:3042'),
    paperTradeUrl: trimTrailingSlash(process.env.PAPER_TRADE_URL ?? 'http://127.0.0.1:3041'),
    deepScanApi: process.env.AI_TRADER_DEEPSCAN_API ?? `http://127.0.0.1:${webPort}/api/deepscan`,
    krchartBaseUrl: trimTrailingSlash(process.env.KRCHART_BASE_URL ?? 'http://127.0.0.1:13100'),
  }
}

async function fetchJson(url: string, timeoutMs: number, init?: RequestInit): Promise<{ ok: boolean; status: number; body: unknown }> {
  try {
    const res = await fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) })
    const body = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, body }
  } catch {
    return { ok: false, status: 0, body: null }
  }
}

const won = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// ---------------------------------------------------------------- krchart 게이트

type KrchartToday = {
  reachable: boolean
  candleDate: string | null
  screenerRunning: boolean
  screenerLastDate: string | null
}

async function readKrchartToday(krchartBaseUrl: string): Promise<KrchartToday> {
  const [analyze, status] = await Promise.all([
    fetchJson(`${krchartBaseUrl}/api/analyze?symbol=005930`, 30_000),
    fetchJson(`${krchartBaseUrl}/api/screener/status`, 15_000),
  ])
  if (!analyze.ok && !status.ok) {
    return { reachable: false, candleDate: null, screenerRunning: false, screenerLastDate: null }
  }
  const analyzeBody = (analyze.body ?? null) as { last_date?: string } | null
  const statusBody = (status.body ?? null) as { running?: boolean; last?: { started_at?: string } } | null
  return {
    reachable: true,
    candleDate: analyzeBody?.last_date ?? null,
    screenerRunning: Boolean(statusBody?.running),
    screenerLastDate: statusBody?.last?.started_at?.slice(0, 10) ?? null,
  }
}

/** 스크리너 오늘 갱신 확보 — 진행 중이면 기다리고, 미갱신이면 refresh를 유도한 뒤 완료를 기다린다. */
async function ensureScreenerFresh(env: RunnerEnv, today: string): Promise<{ ok: boolean; reason: string }> {
  const deadline = Date.now() + SCREENER_WAIT_MS
  let triggered = false
  for (;;) {
    const state = await readKrchartToday(env.krchartBaseUrl)
    if (!state.reachable) {
      if (Date.now() >= deadline) return { ok: false, reason: 'krchart 응답 없음' }
      await sleep(SCREENER_POLL_MS)
      continue
    }
    if (!state.screenerRunning && state.screenerLastDate === today) {
      return { ok: true, reason: '오늘 갱신 완료' }
    }
    if (Date.now() >= deadline) {
      return { ok: false, reason: `스크리너 갱신 확보 실패(최근 갱신 ${state.screenerLastDate ?? '?'})` }
    }
    if (!state.screenerRunning && !triggered) {
      triggered = true
      console.log('[ai-trader-scheduler] screener refresh 유도 — 오늘 갱신이 없다')
      // krchart의 refresh는 GET 트리거다(pop-os 타이머와 동일 계약) — 완료까지 수 분 걸린다.
      await fetchJson(`${env.krchartBaseUrl}/api/screener/refresh`, 60_000)
    }
    await sleep(SCREENER_POLL_MS)
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

// ---------------------------------------------------------------- 당일 실행 가드(원장 기준)

async function journalHasTodayTurn(aiTraderUrl: string, slug: string, today: string): Promise<boolean> {
  const res = await fetchJson(`${aiTraderUrl}/v1/characters/${slug}/journal?limit=10`, 10_000)
  const body = (res.body ?? null) as { data?: { items?: Array<{ createdAt?: string }> } } | null
  return (body?.data?.items ?? []).some((item) => (item.createdAt ?? '').slice(0, 10) === today)
}

// ---------------------------------------------------------------- 턴 실행

function findTurnOutput(source: string, startedAtMs: number): string | null {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(path.join(process.cwd(), OUTPUT_DIR), { withFileTypes: true })
  } catch {
    return null
  }
  const prefix = `turn-live-${source}-`
  let newest: { file: string; mtimeMs: number } | null = null
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.startsWith(prefix) || !entry.name.endsWith('.json')) continue
    const full = path.join(process.cwd(), OUTPUT_DIR, entry.name)
    const { mtimeMs } = fs.statSync(full)
    if (mtimeMs >= startedAtMs && (!newest || mtimeMs > newest.mtimeMs)) {
      newest = { file: full, mtimeMs }
    }
  }
  return newest?.file ?? null
}

type TurnFacts = {
  fills?: Array<{ d?: { action?: string }; orderStatus?: string }>
  advices?: Array<{ heroScore?: number | null }>
  account?: { cashKrw?: number }
  positions?: unknown[]
}

/** 턴 산출물 JSON 한 줄 요약 — 계좌·조언 상태까지 (원장 뷰가 보여줄 것과 같은 정보) */
export function summarizeTurnFacts(facts: TurnFacts): string {
  const fills = facts.fills ?? []
  const countFilled = (action: string) =>
    fills.filter((fill) => (fill.d?.action ?? '') === action && fill.orderStatus === 'filled').length
  const holds = fills.filter((fill) => (fill.d?.action ?? '') === 'hold').length
  const unfilled = fills.filter((fill) => {
    const action = fill.d?.action ?? ''
    return (action === 'buy' || action === 'sell') && fill.orderStatus !== 'filled'
  }).length
  const heroScores = (facts.advices ?? []).map((advice) => advice.heroScore ?? null).filter((score) => score !== null)
  const cash = facts.account?.cashKrw
  const parts = [`매수 ${countFilled('buy')} · 매도 ${countFilled('sell')} · 관망 ${holds}`]
  if (unfilled > 0) parts.push(`미체결 ${unfilled}`)
  parts.push(
    heroScores.length > 0
      ? `위원회 조언 ${heroScores.join('/')}`
      : '⚠ 위원회 조언 0종목(딥스캔 미응답)',
  )
  parts.push(typeof cash === 'number' ? `현금 ${won(cash)}원 · 보유 ${(facts.positions ?? []).length}종목` : '계좌 정보 없음')
  return parts.join(' | ')
}

function tailError(log: string): string {
  const lines = log
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('at '))
    .filter((line) => /error|fail|실패|HTTP [0-9]|없음|cannot|invalid|timeout/i.test(line))
  const unique = [...new Set(lines)].slice(-2)
  return (unique.join(' — ') || '원인 라인 없음').slice(0, 160)
}

async function runTurn(source: TurnSource, env: RunnerEnv): Promise<{ ok: boolean; summary: string; error?: string }> {
  const startedAtMs = Date.now()
  let log = ''
  const exitCode = await new Promise<number>((resolve) => {
    const child = spawn(process.execPath, [RUNNER_SCRIPT, '--source', source], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        AITRADER_URL: env.aiTraderUrl,
        PAPERTRADE_URL: env.paperTradeUrl,
        DEEPSCAN_API: env.deepScanApi,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    child.stdout.on('data', (chunk: Buffer) => {
      log += chunk.toString()
    })
    child.stderr.on('data', (chunk: Buffer) => {
      log += chunk.toString()
    })
    const timer = setTimeout(() => {
      child.kill('SIGTERM')
      setTimeout(() => child.kill('SIGKILL'), 60_000).unref?.()
    }, TURN_TIMEOUT_MS)
    timer.unref?.()
    child.on('error', () => resolve(-1))
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve(code ?? -1)
    })
  })
  const output = findTurnOutput(source, startedAtMs)
  if (exitCode === 0 && output) {
    try {
      const facts = JSON.parse(fs.readFileSync(output, 'utf8')) as TurnFacts
      return { ok: true, summary: summarizeTurnFacts(facts) }
    } catch (error) {
      return { ok: false, summary: '', error: `산출물 파싱 실패: ${String(error).slice(0, 80)}` }
    }
  }
  if (exitCode === 0 && !output) {
    return { ok: false, summary: '', error: `런은 성공했으나 산출물 없음 — ${tailError(log)}` }
  }
  const timeoutLike = exitCode === 143 || exitCode === 137
  return {
    ok: false,
    summary: '',
    error: `${timeoutLike ? `${Math.round(TURN_TIMEOUT_MS / 60_000)}분 초과` : `실패(exit ${exitCode})`} — ${tailError(log)}`,
  }
}

// ---------------------------------------------------------------- 디스코드 요약

async function notifyDiscord(lines: string[]): Promise<void> {
  const token = process.env.DISCORD_BOT_TOKEN?.trim()
  const channel = process.env.AI_TRADER_ALERT_CHANNEL_ID?.trim()
  const content = lines.join('\n').slice(0, DISCORD_MESSAGE_LIMIT)
  if (!token || !channel) {
    console.log(`[ai-trader-scheduler] 디스코드 미설정 — 요약만 기록:\n${content}`)
    return
  }
  try {
    const res = await fetch(`https://discord.com/api/v10/channels/${channel}/messages`, {
      method: 'POST',
      headers: { Authorization: `Bot ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!res.ok) {
      console.error(`[ai-trader-scheduler] discord send failed: HTTP ${res.status}`)
    }
  } catch (error) {
    console.error('[ai-trader-scheduler] discord send failed', error)
  }
}

// ---------------------------------------------------------------- 일일 루틴(스케줄러·tick 공용)

export async function runAiTraderDailyTurns(options?: {
  force?: boolean
  sources?: readonly TurnSource[]
}): Promise<AiTraderTurnRunResult> {
  const { date } = kstNowParts()
  const env = resolveRunnerEnv()
  const sources = options?.sources && options.sources.length > 0 ? [...options.sources] : [...TURN_SOURCES]
  const lines: string[] = []
  const result: AiTraderTurnRunResult = { date, kind: 'nothing-to-do', ran: [], skipped: [], failed: [], lines }

  const today = await readKrchartToday(env.krchartBaseUrl)
  if (!today.reachable) {
    result.kind = 'krchart-unreachable'
    lines.push('❌ krchart 응답 불가 — 턴을 실행하지 않았다 (다음 틱 재시도)')
  } else if (today.candleDate !== date) {
    result.kind = 'holiday'
    lines.push(`⏸ 오늘 봉이 없다(최신 ${today.candleDate ?? '?'}) — 휴장/시장 데이터 없음. 턴을 생략한다`)
  } else {
    const fresh = await ensureScreenerFresh(env, date)
    if (!fresh.ok) {
      result.kind = 'screener-failed'
      lines.push(`❌ ${fresh.reason} — 턴을 실행하지 않았다 (다음 틱 재시도)`)
    } else {
      for (const source of sources) {
        if (!SOURCE_META[source]) continue
        const meta = SOURCE_META[source]
        if (!options?.force && (await journalHasTodayTurn(env.aiTraderUrl, meta.slug, date))) {
          result.skipped.push(meta.label)
          continue
        }
        const turn = await runTurn(source, env)
        if (turn.ok) {
          result.ran.push(meta.label)
          lines.push(`✅ ${meta.label}: ${turn.summary}`)
        } else {
          result.failed.push({ source: meta.label, reason: turn.error ?? '실행 실패' })
          lines.push(`❌ ${meta.label}: ${turn.error ?? '실행 실패'}`)
        }
      }
      result.kind = result.ran.length > 0 ? 'ran' : 'nothing-to-do'
    }
  }

  result.lines = lines
  console.log(`[ai-trader-scheduler] kind=${result.kind} ran=${result.ran.join(',')} skipped=${result.skipped.join(',')} failed=${result.failed.length}`)

  // 보고 — 같은 날 같은 상태는 1회만 전송(재시도 스팸 방지). 전부 스킵(이미 오늘 실행됨)은 침묵.
  const headerFor: Record<AiTraderTurnRunKind, string> = {
    ran: result.failed.length > 0 ? '❌ AI 트레이더 일일 턴 — 실패 포함' : '✅ AI 트레이더 일일 턴',
    'nothing-to-do': '',
    holiday: '⏸ AI 트레이더 일일 턴 — 휴장 생략',
    'krchart-unreachable': '❌ AI 트레이더 일일 턴 — krchart 응답 불가',
    'screener-failed': '❌ AI 트레이더 일일 턴 — 스크리너 갱신 실패',
  }
  const header = headerFor[result.kind]
  if (header) {
    const stamp = new Intl.DateTimeFormat('ko-KR', {
      timeZone: 'Asia/Seoul',
      month: 'numeric',
      day: 'numeric',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date())
    const content = [`${header} (${stamp})`, ...lines].join('\n')
    const notifyKey = `${date}:${result.kind}`
    if (notifyKey !== lastNotifyKeyOfDay) {
      lastNotifyKeyOfDay = notifyKey
      await notifyDiscord([content])
    }
  }
  return result
}

let lastNotifyKeyOfDay: string | null = null

// ---------------------------------------------------------------- 상시 스케줄러

let running = false
let lastRunDate: string | null = null

export async function runScheduledAiTraderTurnsIfDue(): Promise<void> {
  if (running) {
    return
  }
  const { date, hour, minute } = kstNowParts()
  const turnHour = resolveTurnHour()
  const turnMinute = resolveTurnMinute()
  const due = hour > turnHour || (hour === turnHour && minute >= turnMinute)
  if (!due || lastRunDate === date) {
    return
  }
  running = true
  try {
    const result = await runAiTraderDailyTurns()
    // 완결 상태만 날짜 마킹 — 서비스 장애(krchart·스크리너)는 다음 틱(60초)에 재시도한다.
    if (result.kind === 'ran' || result.kind === 'nothing-to-do' || result.kind === 'holiday') {
      lastRunDate = date
    }
  } catch (error) {
    console.error('[ai-trader-scheduler] daily turn failed', error)
  } finally {
    running = false
  }
}

export function startAiTraderTurnScheduler(): void {
  if (process.env.JAROO_DISABLE_AI_TRADER_SCHEDULER === '1') {
    console.log('[ai-trader-scheduler] disabled by JAROO_DISABLE_AI_TRADER_SCHEDULER')
    return
  }
  const hour = resolveTurnHour()
  const minute = resolveTurnMinute()
  console.log(`[ai-trader-scheduler] started, daily at ${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')} KST`)
  const ticker = setInterval(() => {
    void runScheduledAiTraderTurnsIfDue()
  }, TICK_INTERVAL_MS)
  ticker.unref?.()
}
