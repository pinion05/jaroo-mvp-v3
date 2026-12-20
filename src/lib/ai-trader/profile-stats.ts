// AI 트레이더 프로필 통계 — 원장(판단 로그·보유·계좌) → TraderProfile. 순수 함수(네트워크·시계 의존 없음).
// 계약은 profile-types.ts(이 파일의 export 이름·시그니처는 바뀌지 않는다).
// 입력 모양은 /api/ai-trader/ledger 의 traders[] 항목과 같고(src/app/ai-trader/ledger/page.tsx 와 같은 타입),
// 판단 로그의 fact 스키마는 scripts/ai-trader/run-turn-live.mjs 의 `const fact = {` 조립과 discipline.mjs 의
// rule 결과({ id, label, keep, draw, action })를 근거로 한다. 구형 로그에는 fact 가 없다 — 모든 접근은 null 허용.
import { PERSONA_AGENTS_INFO, RIVAL_PAIRS } from './persona-agents.generated'
import type { PersonaAgentInfo, PersonaRuleParams } from './persona-agents.generated'
import type {
  DayGroup,
  DeepscanMoment,
  HoldingView,
  LedgerJudgment,
  LedgerPosition,
  LedgerTrader,
  NewsReaction,
  QuoteMap,
  RivalView,
  RuleStat,
  Trade,
  TraderProfile,
} from './profile-types'

export type BuildProfileOptions = {
  quotes?: QuoteMap
  allTraders?: LedgerTrader[]
  today?: string
  newsReactions?: NewsReaction[]
}

// ───────────────────────────── 숫자·날짜 유틸

const KST = 'Asia/Seoul'
const DAY_MS = 86_400_000

/** 소수 첫째 자리 반올림. -0 은 0 으로(엄격 비교에서 -0 과 0 은 다르다). */
function round1(x: number): number {
  const r = Math.round(x * 10) / 10
  return r === 0 ? 0 : r
}

/** 유한한 숫자면 그대로, 아니면 null */
function toNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 시세로 쓸 수 있는 양수 가격 — 0·음수·NaN 은 '시세 없음'으로 본다(ledger 페이지와 같은 기준). */
function toPrice(v: unknown): number | null {
  const n = toNum(v)
  return n !== null && n > 0 ? n : null
}

/** null 을 빼고 평균 → 소수 첫째 자리. 값이 없으면 null */
function meanRounded(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null)
  return nums.length > 0 ? round1(nums.reduce((a, b) => a + b, 0) / nums.length) : null
}

function parseMs(s: string | null | undefined): number | null {
  if (!s) return null
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? null : ms
}

const kstDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 시각(ms) → KST 날짜(YYYY-MM-DD). 로캘 포맷 문자열에 기대지 않고 조각을 직접 조립한다. */
function kstDateOfMs(ms: number): string {
  const parts = kstDateParts.formatToParts(new Date(ms))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

const kstWeekday = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, weekday: 'long' })

/** 날짜(YYYY-MM-DD) → KST 요일명('월요일') */
function kstWeekdayOf(date: string): string {
  return kstWeekday.format(new Date(`${date}T12:00:00+09:00`))
}

/** 날짜(YYYY-MM-DD) → epoch 일수(UTC 자정 기준). 바르지 않은 날짜면 null */
function dayNumber(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const n = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS)
  // 2026-02-30 처럼 넘쳐서 정규화되는 날짜는 거른다
  return kstDateOfMs(n * DAY_MS) === date ? n : null
}

function shiftDate(date: string, deltaDays: number): string | null {
  const n = dayNumber(date)
  return n === null ? null : kstDateOfMs((n + deltaDays) * DAY_MS)
}

/** 'YYYY-MM-DD' 또는 파싱 가능한 시각 문자열 → KST 날짜. 아니면 null */
function normalizeDate(s: string | null | undefined): string | null {
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return dayNumber(s) === null ? null : s
  const ms = parseMs(s)
  return ms === null ? null : kstDateOfMs(ms)
}

/**
 * from(제외) ~ to(포함) 사이의 평일 수. 공휴일 캘린더는 쓰지 않는다(토·일만 뺀다).
 * 매수일→매도일이 같은 날이면 0. discipline.mjs 의 거래일 수 세기와 같은 관례다.
 */
function weekdayCount(fromDate: string, toDate: string): number {
  const a = dayNumber(fromDate)
  const b = dayNumber(toDate)
  if (a === null || b === null || b <= a) return 0
  let n = 0
  for (let d = a + 1; d <= b; d += 1) {
    const dow = new Date(d * DAY_MS).getUTCDay()
    if (dow !== 0 && dow !== 6) n += 1
  }
  return n
}

// ───────────────────────────── 판단 로그 fact 접근

type RuleFact = { id: string; label: string | null; draw: string | null }
type DeepscanTier = 'often' | 'sometimes' | 'rare'
type DeepscanFact = {
  tier: DeepscanTier | null
  jongsu: { targetPrice: number | null; deadlineDate: string | null } | null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 판단 로그의 시각(ms) — at ?? loopAt. 없거나 파싱 불가면 null */
function msOf(j: LedgerJudgment): number | null {
  return parseMs(j.at ?? j.loopAt)
}

function orderStatusOf(j: LedgerJudgment): string | null {
  return j.orderStatus ?? j.order?.orderStatus ?? null
}

/** 체결 여부 — orderStatus(또는 order.orderStatus)가 'filled' */
function isFilled(j: LedgerJudgment): boolean {
  return orderStatusOf(j) === 'filled'
}

/** fact.rule — 발화한 규칙. id 가 없으면 null */
function ruleOf(j: LedgerJudgment): RuleFact | null {
  const fact = j.fact
  if (!isRecord(fact)) return null
  const rule = fact.rule
  if (!isRecord(rule) || typeof rule.id !== 'string' || !rule.id) return null
  const label = typeof rule.label === 'string' && rule.label ? rule.label : null
  const draw = typeof rule.draw === 'string' && rule.draw ? rule.draw : null
  return { id: rule.id, label, draw }
}

/** fact.deepscan — used 가 true 인 로그만 */
function deepscanOf(j: LedgerJudgment): DeepscanFact | null {
  const fact = j.fact
  if (!isRecord(fact)) return null
  const ds = fact.deepscan
  if (!isRecord(ds) || ds.used !== true) return null
  const tier: DeepscanTier | null =
    ds.tier === 'often' || ds.tier === 'sometimes' || ds.tier === 'rare' ? ds.tier : null
  const raw = ds.jongsu
  const jongsu = isRecord(raw)
    ? { targetPrice: toNum(raw.targetPrice), deadlineDate: typeof raw.deadlineDate === 'string' ? raw.deadlineDate : null }
    : null
  return { tier, jongsu }
}

/** fact.heroScore — 숫자|null */
function heroScoreOf(j: LedgerJudgment): number | null {
  return isRecord(j.fact) ? toNum(j.fact.heroScore) : null
}

// ───────────────────────────── 체결 복원(FIFO 로트 짝짓기)

type Lot = { quantity: number; priceKrw: number; date: string; rationale: string | null }

/** 복원된 체결 한 행과, Trade 타입에 없는 집계용 부가 정보 */
type TradeRow = {
  trade: Trade
  ruleId: string | null
  reasonCode: string | undefined
}

type Reconstructed = {
  rows: TradeRow[]
  /** 종목 → 마지막 전량매도 이후 첫 매수 체결일. 로그 창 이전 진입(매수 로그 없음)이면 비어 있다 */
  openedAtBySymbol: Map<string, string>
}

/**
 * 판단 로그를 시간 오름차순으로 훑어 체결(filled)된 매수·매도로 종목별 FIFO 로트를 짝짓는다.
 * - 매도는 짝지은 로트의 평단으로 실현손익을 낸다. 짝이 없으면(로그 창 이전 진입) null.
 * - 로트 일부만 짝지어지면 짝지은 몫만으로 계산한다(원화 손익은 그 몫의 합).
 * - holdTradingDays·entryReason 은 가장 오래된(먼저 짝지은) 로트 기준.
 * - 시각·종목·수량이 없는 체결은 순서를 정할 수 없어 제외한다. 수수료는 무시.
 */
function reconstructTrades(sorted: LedgerJudgment[]): Reconstructed {
  const lotsBySymbol = new Map<string, Lot[]>()
  const openedAtBySymbol = new Map<string, string>()
  const rows: TradeRow[] = []

  for (const j of sorted) {
    if (!isFilled(j)) continue
    if (j.decision !== 'buy' && j.decision !== 'sell') continue
    const symbol = typeof j.symbol === 'string' && j.symbol ? j.symbol : null
    const quantity = toNum(j.quantity)
    const ms = msOf(j)
    if (!symbol || quantity === null || quantity <= 0 || ms === null) continue
    const priceKrw = toNum(j.priceKrw) ?? 0
    const date = kstDateOfMs(ms)
    const rule = ruleOf(j)
    const base = {
      logId: j.logId ?? '',
      at: j.at ?? j.loopAt ?? '',
      date,
      symbol,
      name: j.symbolName ?? symbol,
      quantity,
      priceKrw,
      amountKrw: quantity * priceKrw,
      reason: j.rationale ?? '',
      forcedBy: rule ? (rule.draw ? `${rule.id}:${rule.draw}` : rule.id) : null,
    }

    if (j.decision === 'buy') {
      const lots = lotsBySymbol.get(symbol)
      if (!lots || lots.length === 0) openedAtBySymbol.set(symbol, date)
      const lot: Lot = { quantity, priceKrw, date, rationale: j.rationale ?? null }
      if (lots) lots.push(lot)
      else lotsBySymbol.set(symbol, [lot])
      rows.push({
        trade: {
          ...base,
          side: 'buy',
          realizedPnlKrw: null,
          realizedPnlPct: null,
          holdTradingDays: null,
          entryReason: j.rationale ?? null,
        },
        ruleId: rule?.id ?? null,
        reasonCode: j.reasonCode,
      })
      continue
    }

    // 매도 — 종목별 FIFO 로트 짝짓기
    const lots = lotsBySymbol.get(symbol) ?? []
    let remaining = quantity
    let cost = 0
    let proceeds = 0
    let oldest: Lot | null = null
    while (remaining > 1e-9 && lots.length > 0) {
      const lot = lots[0]
      const take = Math.min(lot.quantity, remaining)
      cost += take * lot.priceKrw
      proceeds += take * priceKrw
      if (!oldest) oldest = lot
      lot.quantity -= take
      remaining -= take
      if (lot.quantity <= 1e-9) lots.shift()
    }
    const paired = oldest !== null
    const realizedPnlKrw = paired ? proceeds - cost : null
    const realizedPnlPct = paired && cost > 0 ? round1(((proceeds - cost) / cost) * 100) : null
    rows.push({
      trade: {
        ...base,
        side: 'sell',
        realizedPnlKrw,
        realizedPnlPct,
        holdTradingDays: oldest ? weekdayCount(oldest.date, date) : null,
        entryReason: oldest?.rationale ?? null,
      },
      ruleId: rule?.id ?? null,
      reasonCode: j.reasonCode,
    })
    if (lots.length === 0) {
      // 전량 매도 — 다음 매수가 새 'openedAt'이 된다
      lotsBySymbol.delete(symbol)
      openedAtBySymbol.delete(symbol)
    }
  }

  return { rows, openedAtBySymbol }
}

// ───────────────────────────── 날짜 묶기(타임라인)

const HEADLINE_MAX = 80

/** 그날 첫 체결(rationale 있는) 또는 첫 판단의 rationale 앞 80자 */
function dayHeadline(items: LedgerJudgment[]): string | null {
  const pick = items.find((j) => isFilled(j) && j.rationale) ?? items.find((j) => j.rationale)
  const text = pick?.rationale
  return text ? text.slice(0, HEADLINE_MAX) : null
}

/** "매수 N · 매도 N · 관망 N"(실패가 있으면 " · 실패 N") — 0 인 항목은 뺀다 */
function daySummary(filledBuys: number, filledSells: number, holds: number, failed: number): string {
  const parts: string[] = []
  if (filledBuys > 0) parts.push(`매수 ${filledBuys}`)
  if (filledSells > 0) parts.push(`매도 ${filledSells}`)
  if (holds > 0) parts.push(`관망 ${holds}`)
  if (failed > 0) parts.push(`실패 ${failed}`)
  return parts.length > 0 ? parts.join(' · ') : '기록 없음'
}

/**
 * 판단 로그를 KST 날짜별로 묶는다 — ledger 페이지의 groupJudgmentsByDay 와 같은 규칙.
 * 날짜 내림차순, 요일, 체결/관망/실패 카운트. 시각이 없는 로그는 제외하고, 날짜 안의 순서는 입력 순서를 지킨다.
 * ledger API 는 최신순으로 주므로 '그날 첫' 을 오래된 순으로 세려면 시간 오름차순으로 정리해 넘겨야 한다
 * (buildTraderProfile 이 그렇게 한다).
 */
export function groupJudgmentsByDay(judgments: LedgerJudgment[]): DayGroup[] {
  const byDate = new Map<string, LedgerJudgment[]>()
  for (const j of judgments) {
    const ms = msOf(j)
    if (ms === null) continue
    const date = kstDateOfMs(ms)
    const items = byDate.get(date)
    if (items) items.push(j)
    else byDate.set(date, [j])
  }

  const groups: DayGroup[] = []
  for (const [date, items] of byDate) {
    let filledBuys = 0
    let filledSells = 0
    let holds = 0
    let failed = 0
    for (const j of items) {
      if (j.decision === 'hold') holds += 1
      else if (isFilled(j)) {
        if (j.decision === 'buy') filledBuys += 1
        else filledSells += 1
      } else failed += 1
    }
    groups.push({
      date,
      weekday: kstWeekdayOf(date),
      items,
      filledBuys,
      filledSells,
      holds,
      failed,
      headline: dayHeadline(items),
      summary: daySummary(filledBuys, filledSells, holds, failed),
    })
  }
  groups.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return groups
}

// ───────────────────────────── 선언값(캐릭터 카드)

/** ruleParams 키 → 카드에 선언된 확률. 대응 키가 없는 규칙(overshoot)은 null */
const DECLARED_KEEP_KEY: Record<string, keyof PersonaRuleParams | null> = {
  stop: 'stopKeepPct',
  takeProfit: 'takeProfitKeepPct',
  timeStop: 'timeStopKeepPct',
  thesisBroken: 'thesisBrokenKeepPct',
  breakeven: 'breakevenExitPct',
  avgDown: 'avgDownKeepPct',
  overshoot: null,
}

/** 예외 없이 지키는 규칙(personas.mjs keep 1.0, draw 는 'forced') — 선언 확률 100 */
const ALWAYS_KEPT_RULES = new Set(['forcedLiquidation', 'badDisclosure', 'dividendCut', 'jongsuDeadline'])

function declaredKeepPctOf(agent: PersonaAgentInfo, id: string): number | null {
  if (ALWAYS_KEPT_RULES.has(id)) return 100
  const key = DECLARED_KEEP_KEY[id]
  if (!key) return null
  const v = toNum(agent.ruleParams[key])
  return v === null ? null : round1(v * 100)
}

// ───────────────────────────── 평가

type Valuation = {
  cashKrw: number
  investedBasisKrw: number
  equityKrw: number
  initialCashKrw: number
  totalReturnPct: number | null
}

/** 보유 종목 — 수량이 0 이하인 행(전량 매도 잔재)이나 코드가 문자가 아닌 행은 보유로 치지 않는다 */
function livePositions(trader: LedgerTrader): LedgerPosition[] {
  const positions = trader?.positions
  if (!Array.isArray(positions)) return []
  return positions.filter((p) => p && typeof p.symbol === 'string' && p.symbol && (toNum(p.quantity) ?? 0) > 0)
}

/** 보유를 시세(없으면 평단)로 평가한 계좌 요약. initialCashKrw 는 account → trader 순. 분모 0 이면 수익률 null */
function valueAccount(trader: LedgerTrader, quotes?: QuoteMap): Valuation {
  const cashKrw = toNum(trader.account?.cashKrw) ?? 0
  let investedBasisKrw = 0
  let marketValueKrw = 0
  for (const p of livePositions(trader)) {
    const quantity = toNum(p.quantity) ?? 0
    const avg = toNum(p.avgPriceKrw) ?? 0
    const price = toPrice(quotes?.[p.symbol]?.price) ?? avg
    investedBasisKrw += quantity * avg
    marketValueKrw += quantity * price
  }
  const initialCashKrw = toNum(trader.account?.initialCashKrw) ?? toNum(trader.initialCashKrw) ?? 0
  const equityKrw = cashKrw + marketValueKrw
  const totalReturnPct = initialCashKrw > 0 ? round1(((equityKrw / initialCashKrw) - 1) * 100) : null
  return { cashKrw, investedBasisKrw, equityKrw, initialCashKrw, totalReturnPct }
}

// ───────────────────────────── 메인

export function buildTraderProfile(trader: LedgerTrader, options: BuildProfileOptions = {}): TraderProfile {
  const agent = PERSONA_AGENTS_INFO.find((a) => a.slug === trader.slug)
  if (!agent) throw new Error(`persona agent 없음: ${trader.slug}`)

  // 시간 오름차순(같은 시각이면 입력 순) — FIFO 와 '그날 첫 체결' 의 기준. 시각이 없는 로그는 통계에서 제외한다.
  const timed: Array<{ j: LedgerJudgment; ms: number }> = []
  for (const j of Array.isArray(trader.judgments) ? trader.judgments : []) {
    const ms = msOf(j)
    if (ms !== null) timed.push({ j, ms })
  }
  timed.sort((a, b) => a.ms - b.ms)
  const sorted = timed.map((t) => t.j)
  const firstLog = timed.length > 0 ? timed[0] : null
  const lastLog = timed.length > 0 ? timed[timed.length - 1] : null

  // 시작일·기준일 — 시작일은 account.createdAt 의 KST 날짜(없으면 첫 로그), 기준일은 options.today → 마지막 로그 날짜 → 시작일
  const createdAtMs = parseMs(trader.account?.createdAt)
  const startDateMs = createdAtMs ?? firstLog?.ms ?? null
  const startDate = startDateMs === null ? null : kstDateOfMs(startDateMs)
  const today = normalizeDate(options.today) ?? (lastLog ? kstDateOfMs(lastLog.ms) : null) ?? startDate

  // 시작 시각 — account.createdAt, 없으면 첫 로그
  const startedAt =
    createdAtMs !== null
      ? trader.account?.createdAt ?? null
      : firstLog
        ? firstLog.j.at ?? firstLog.j.loopAt ?? null
        : null

  // 체결 복원(FIFO)
  const { rows, openedAtBySymbol } = reconstructTrades(sorted)
  const trades = rows.map((r) => r.trade)
  const buyTrades = trades.filter((t) => t.side === 'buy')
  const sells = trades.filter((t) => t.side === 'sell')

  // 보유 — 평단·시세·손익. 시세가 없으면 손익은 null(평단 평가는 performance 에서만 한다)
  const quotePrice = (symbol: string): number | null => toPrice(options.quotes?.[symbol]?.price)
  const positions = livePositions(trader)
  const holdings: HoldingView[] = positions.map((p) => {
    const quantity = toNum(p.quantity) ?? 0
    const avg = toNum(p.avgPriceKrw) ?? 0
    const current = quotePrice(p.symbol)
    const openedAt = openedAtBySymbol.get(p.symbol) ?? null
    return {
      symbol: p.symbol,
      name: p.name ?? p.symbol,
      quantity,
      avgPriceKrw: avg,
      currentPriceKrw: current,
      pnlPct: current !== null && avg > 0 ? round1(((current - avg) / avg) * 100) : null,
      pnlKrw: current !== null ? (current - avg) * quantity : null,
      openedAt,
      holdTradingDays: openedAt !== null && today !== null ? weekdayCount(openedAt, today) : null,
    }
  })

  // performance — 모든 보유에 시세가 있으면 'live', 하나라도 없으면 'cost'
  const valuation = valueAccount(trader, options.quotes)
  const valuationNote: 'live' | 'cost' = positions.every((p) => quotePrice(p.symbol) !== null) ? 'live' : 'cost'
  const unrealizedPnlKrw = holdings.length > 0 ? holdings.reduce((sum, h) => sum + (h.pnlKrw ?? 0), 0) : null
  const unrealizedPct =
    unrealizedPnlKrw !== null && valuation.investedBasisKrw > 0
      ? round1((unrealizedPnlKrw / valuation.investedBasisKrw) * 100)
      : null
  const realizedTotalKrw = sells.reduce((sum, t) => sum + (t.realizedPnlKrw ?? 0), 0)

  // record — 매도의 실현손익 부호로 승패(0 은 어느 쪽도 아니다). 짝이 없은 매도는 승패에서 뺀다
  const wins = sells.filter((t) => (t.realizedPnlKrw ?? 0) > 0)
  const losses = sells.filter((t) => (t.realizedPnlKrw ?? 0) < 0)
  const decided = wins.length + losses.length
  const scoredSells = sells.filter((t) => t.realizedPnlKrw !== null)
  const byPnlDesc = (a: Trade, b: Trade): number => (b.realizedPnlKrw ?? 0) - (a.realizedPnlKrw ?? 0)
  const biggestWin = wins.length > 0 ? wins.slice().sort(byPnlDesc)[0] : null
  const biggestLoss = losses.length > 0 ? losses.slice().sort(byPnlDesc)[losses.length - 1] : null

  // reportCard.rules — fact.rule 이 있는 로그를 id 별로 묶는다. forced 는 forced 에 세고 kept 에도 포함,
  // 'sticky'(본전 재물림) 는 fired 에만 들어간다. fired 많은 순, 같으면 먼저 발화한 순.
  type RuleAcc = { id: string; label: string | null; fired: number; kept: number; missed: number; forced: number; first: number }
  const accById = new Map<string, RuleAcc>()
  sorted.forEach((j, idx) => {
    const rule = ruleOf(j)
    if (!rule) return
    let acc = accById.get(rule.id)
    if (!acc) {
      acc = { id: rule.id, label: null, fired: 0, kept: 0, missed: 0, forced: 0, first: idx }
      accById.set(rule.id, acc)
    }
    acc.fired += 1
    if (!acc.label && rule.label) acc.label = rule.label
    if (rule.draw === 'kept') acc.kept += 1
    else if (rule.draw === 'forced') {
      acc.forced += 1
      acc.kept += 1
    } else if (rule.draw === 'wavered') acc.missed += 1
  })
  const rules: RuleStat[] = [...accById.values()]
    .sort((a, b) => b.fired - a.fired || a.first - b.first)
    .map((acc) => ({
      id: acc.id,
      label: acc.label ?? acc.id,
      fired: acc.fired,
      kept: acc.kept,
      missed: acc.missed,
      forced: acc.forced,
      keepPct: acc.fired > 0 ? round1((acc.kept / acc.fired) * 100) : null,
      declaredKeepPct: declaredKeepPctOf(agent, acc.id),
    }))

  // reportCard.breakeven — arrivals(발화 수)·exited(kept 인 매도 체결)·stayed(wavered)
  const breakevenLogs = sorted.filter((j) => ruleOf(j)?.id === 'breakeven')
  const exited = breakevenLogs.filter((j) => ruleOf(j)?.draw === 'kept' && j.decision === 'sell' && isFilled(j)).length
  const stayed = breakevenLogs.filter((j) => ruleOf(j)?.draw === 'wavered').length
  const declaredExit = toNum(agent.ruleParams.breakevenExitPct)

  // reportCard.avgDown — 보유종목 추가매수(persona_buy_existing) 체결 수, 한도 초과(overshoot) 매수 체결 수
  const buyRows = rows.filter((r) => r.trade.side === 'buy')
  const avgDownCount = buyRows.filter((r) => r.reasonCode === 'persona_buy_existing').length
  const overshoots = buyRows.filter((r) => r.ruleId === 'overshoot').length

  // reportCard.deepscan — 서로 다른 (symbol, KST 날짜) 수, 최근 30일, 순간 목록(날짜 내림차순)
  const momentRows: Array<DeepscanMoment & { ms: number }> = []
  const useKeys = new Set<string>()
  for (const { j, ms } of timed) {
    const ds = deepscanOf(j)
    const symbol = j.symbol
    if (!ds || !symbol) continue
    const date = kstDateOfMs(ms)
    useKeys.add(`${date}|${symbol}`)
    momentRows.push({
      at: j.at ?? j.loopAt ?? '',
      date,
      symbol,
      name: j.symbolName ?? symbol,
      heroScore: heroScoreOf(j),
      tier: ds.tier,
      jongsu: ds.jongsu,
      ms,
    })
  }
  momentRows.sort((a, b) => b.date.localeCompare(a.date) || b.ms - a.ms || a.symbol.localeCompare(b.symbol))
  const moments: DeepscanMoment[] = momentRows.map((m) => ({
    at: m.at,
    date: m.date,
    symbol: m.symbol,
    name: m.name,
    heroScore: m.heroScore,
    tier: m.tier,
    jongsu: m.jongsu,
  }))
  // '오늘부터 30일 이내' — run-turn-live.mjs 의 cutoff 관례(today − 30일, 이상)
  const cutoff = today !== null ? shiftDate(today, -30) : null
  const uses30d = cutoff === null ? 0 : [...useKeys].filter((key) => key.slice(0, 10) >= cutoff).length

  // rivals — RIVAL_PAIRS 에서 내 짝을 찾아 시세 없이(평단) 평가. 원장에 없으면 수익률 null
  const rivals: RivalView[] = []
  for (const [a, b] of RIVAL_PAIRS) {
    const other = a === trader.slug ? b : b === trader.slug ? a : null
    if (!other) continue
    const info = PERSONA_AGENTS_INFO.find((x) => x.slug === other)
    const ledger = options.allTraders?.find((t) => t.slug === other)
    rivals.push({
      slug: other,
      name: info?.name ?? other,
      emoji: info?.emoji ?? '',
      type: info?.type ?? '',
      tagline: info?.tagline ?? '',
      totalReturnPct: ledger ? valueAccount(ledger).totalReturnPct : null,
    })
  }

  // 오늘의 한마디 — statusMessage.text 가 있을 때만
  const word = trader.statusMessage?.text ?? null
  const todayWord = word && word.trim() ? { text: word, at: trader.statusMessage?.at ?? null } : null

  return {
    agent,
    startedAt,
    todayWord,
    performance: {
      initialCashKrw: valuation.initialCashKrw,
      cashKrw: valuation.cashKrw,
      investedBasisKrw: valuation.investedBasisKrw,
      equityKrw: valuation.equityKrw,
      totalReturnPct: valuation.totalReturnPct,
      realizedPnlKrw: realizedTotalKrw,
      unrealizedPnlKrw,
      unrealizedPct,
      valuationNote,
      tradingDays: startDate !== null && today !== null ? weekdayCount(startDate, today) : 0,
    },
    record: {
      buys: buyTrades.length,
      sells: sells.length,
      wins: wins.length,
      losses: losses.length,
      winRate: decided > 0 ? round1((wins.length / decided) * 100) : null,
      avgWinPct: meanRounded(wins.map((t) => t.realizedPnlPct)),
      avgLossPct: meanRounded(losses.map((t) => t.realizedPnlPct)),
      avgHoldTradingDays: meanRounded(scoredSells.map((t) => t.holdTradingDays)),
      biggestWin,
      biggestLoss,
      forcedLiquidations: rows.filter((r) => r.trade.side === 'sell' && r.ruleId === 'forcedLiquidation').length,
    },
    reportCard: {
      rules,
      breakeven: {
        arrivals: breakevenLogs.length,
        exited,
        stayed,
        exitPct: exited + stayed > 0 ? round1((exited / (exited + stayed)) * 100) : null,
        declaredExitPct: declaredExit === null ? null : round1(declaredExit * 100),
      },
      avgDown: {
        count: avgDownCount,
        declaredMax: toNum(agent.ruleParams.avgDownMax),
        overshoots,
      },
      deepscan: {
        tier: agent.deepscanTier,
        uses: useKeys.size,
        uses30d,
        moments,
      },
    },
    trades,
    timeline: groupJudgmentsByDay(sorted),
    holdings,
    rivals,
    newsReactions: options.newsReactions ?? [],
  }
}
