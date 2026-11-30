import { NextResponse } from 'next/server'

/**
 * AI 트레이더 원장 뷰 데이터 — 캐릭터별 계좌(paper-trade) + 판단 로그(ai-trader).
 * 3041/3042는 루프백 전용이라 브라우저가 직접 못 부른다. 이 라우트가 서버에서 모아준다.
 * 공개(내부 확인용) — 사용자 결정 2026-11-20. PROTECTED_APP_PATHS 미추가.
 *
 * 원격 스냅샷 대체(2026-12-01): 일일 턴은 실행 환경(pop-os)에서 돌고, 그 원장을 매일 공개 리포의
 * ledger.json으로 동기화한다. 사이드카에 계좌가 하나도 없으면(= 이 컨테이너에서 턴을 안 돌린 상태,
 * prod) 원격 스냅샷으로 대체 표시한다. 사이드카에 계좌가 있으면 로컬 원장을 그대로 쓴다(dev).
 */

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const AITRADER = process.env.AITRADER_URL ?? 'http://localhost:3042'
const PAPERTRADE = process.env.PAPERTRADE_URL ?? 'http://localhost:3041'
const REMOTE_SNAPSHOT_URL =
  process.env.AI_TRADER_LEDGER_SNAPSHOT_URL ?? 'https://raw.githubusercontent.com/pinion05/jaroo-ai-trader-ledger/main/ledger.json'
const REMOTE_SNAPSHOT_TTL_MS = 5 * 60_000

const timeout = (ms: number) => AbortSignal.timeout(ms)

type LedgerTrader = Record<string, unknown> & { accountId?: string | null }
type LedgerSnapshot = { traders: LedgerTrader[]; generatedAt: string; source?: string }

// 프로세스 내 캐시 — 공개 페이지 요청마다 GitHub raw 를 치지 않도록(라우트는 force-dynamic이라 fetch 캐시 미사용).
let remoteSnapshotCache: { at: number; data: LedgerSnapshot } | null = null

async function loadRemoteSnapshot(): Promise<LedgerSnapshot | null> {
  if (remoteSnapshotCache && Date.now() - remoteSnapshotCache.at < REMOTE_SNAPSHOT_TTL_MS) {
    return remoteSnapshotCache.data
  }
  try {
    const res = await fetch(REMOTE_SNAPSHOT_URL, { cache: 'no-store', signal: timeout(8000) })
    if (!res.ok) return null
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: LedgerSnapshot } | null
    const data = body?.ok ? body.data : null
    if (!data || !Array.isArray(data.traders) || !data.traders.some((trader) => trader.accountId)) {
      return null
    }
    remoteSnapshotCache = { at: Date.now(), data }
    return data
  } catch {
    return null
  }
}

async function getJson(url: string, ms = 5000): Promise<unknown> {
  const res = await fetch(url, { cache: 'no-store', signal: timeout(ms) })
  const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: unknown } | null
  if (!res.ok || !body || body.ok === false) {
    throw new Error(`HTTP ${res.status}: ${url}`)
  }
  return body.data
}

export async function GET() {
  let characters: Array<Record<string, unknown>> = []
  try {
    const data = (await getJson(`${AITRADER}/v1/characters`)) as { items?: Array<Record<string, unknown>> }
    characters = data.items ?? []
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: 'ai_trader_unreachable', message: `ai-trader(${AITRADER})에 닿지 않습니다 — 서비스 기동 필요` } },
      { status: 503 },
    )
  }

  const traders = await Promise.all(
    characters.map(async (ch): Promise<LedgerTrader> => {
      const slug = String(ch.slug ?? '')
      const accountId = ch.paperTradeAccountId ? String(ch.paperTradeAccountId) : null
      const [journal, account, positions] = await Promise.all([
        getJson(`${AITRADER}/v1/characters/${slug}/journal?limit=30`).catch(() => null),
        accountId ? getJson(`${PAPERTRADE}/v1/accounts/${accountId}`).catch(() => null) : null,
        accountId ? getJson(`${PAPERTRADE}/v1/accounts/${accountId}/positions`).catch(() => null) : null,
      ])
      return {
        slug,
        displayName: ch.displayName ?? slug,
        temperament: ch.temperament ?? null,
        narrativeGoal: ch.narrativeGoal ?? null,
        principles: ch.principles ?? [],
        initialCashKrw: ch.initialCashKrw ?? null,
        cashGoalKrw: ch.cashGoalKrw ?? null,
        accountId,
        account,
        positions: (positions as { items?: unknown[] } | null)?.items ?? [],
        judgments: (journal as { items?: unknown[] } | null)?.items ?? [],
      }
    }),
  )

  // 사이드카에 계좌가 하나도 없으면(이 컨테이너에서 턴을 안 돌린 상태) 원격 스냅샷으로 대체.
  // 스냅샷도 없으면 로컬(빈 캐릭터 목록)을 그대로 돌려준다 — 기존 동작 유지.
  if (!traders.some((trader) => trader.accountId)) {
    const remote = await loadRemoteSnapshot()
    if (remote) {
      return NextResponse.json({
        ok: true,
        data: { traders: remote.traders, generatedAt: remote.generatedAt, source: 'remote-snapshot' },
      })
    }
  }

  return NextResponse.json({ ok: true, data: { traders, generatedAt: new Date().toISOString() } })
}
