/**
 * AI 트레이더 포지션 로더 — 홈(보유 배지)과 딥스캔(보유 현황 카드)이 같은 응답을 나눠 쓴다.
 *
 * /api/ai-trader/ledger?view=positions 는 요청마다 트레이더 수만큼 사이드카를 부르는 라우트다.
 * 홈에서 딥스캔으로 넘어올 때 같은 것을 두 번 기다리지 않도록, 받은 응답을 잠시 들고 있다가 쓴다
 * (원장은 장후 턴 하루 1회만 바뀐다). 홈이 이미 받은 원장이 있으면 딥스캔은 readCachedTraderPositions
 * 으로 그 값을 먼저 그리고, loadTraderPositions 로 다듬는다 — 결과가 준비되는 순간(캐시 열람은
 * 1~2초) 카드가 늦게 튀어들지 않게 한다.
 *
 * 실패해도 거절하지 않는다: 이전 응답이 있으면 그것을, 없으면 null 을 돌려준다.
 * 두 화면 모두 원장을 못 받으면 조용히 표시를 생략한다.
 */

import { toTraderPositions, type TraderPositions } from './trader-holdings'

export const AI_TRADER_POSITIONS_PATH = '/api/ai-trader/ledger?view=positions'
/** 이 시간 안에 받은 응답은 다시 요청하지 않는다. */
export const TRADER_POSITIONS_FRESH_MS = 60_000
const REQUEST_TIMEOUT_MS = 10_000

type TraderPositionsCache = { at: number; traders: TraderPositions[] }

let cache: TraderPositionsCache | null = null
let inflight: Promise<TraderPositions[] | null> | null = null

type LoadTraderPositionsOptions = {
  fetchImpl?: typeof fetch
  now?: () => number
}

/** 이미 받은 응답(오래됐어도) — 먼저 그려 두는 용도다. 없으면 null. */
export function readCachedTraderPositions(): TraderPositions[] | null {
  return cache?.traders ?? null
}

/**
 * 트레이더별 보유 포지션. 신선한 응답이 있으면 그것을, 아니면 한 번만 요청해 받는다
 * (동시 호출은 같은 요청을 공유한다).
 */
export async function loadTraderPositions(options: LoadTraderPositionsOptions = {}): Promise<TraderPositions[] | null> {
  const now = options.now ?? Date.now
  if (cache && now() - cache.at < TRADER_POSITIONS_FRESH_MS) {
    return cache.traders
  }
  if (inflight) {
    return inflight
  }

  inflight = requestTraderPositions(options.fetchImpl ?? fetch, now)
  try {
    return await inflight
  } finally {
    inflight = null
  }
}

async function requestTraderPositions(fetchImpl: typeof fetch, now: () => number): Promise<TraderPositions[] | null> {
  try {
    const res = await fetchImpl(AI_TRADER_POSITIONS_PATH, { cache: 'no-store', signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    const body = (await res.json().catch(() => null)) as { ok?: boolean; data?: { traders?: unknown } } | null
    const traders = body?.data?.traders
    if (!res.ok || body?.ok === false || !Array.isArray(traders)) {
      return cache?.traders ?? null
    }

    const next = toTraderPositions(traders as Array<Record<string, unknown>>)
    cache = { at: now(), traders: next }
    return next
  } catch {
    return cache?.traders ?? null
  }
}

export function resetTraderPositionsCacheForTests(): void {
  cache = null
  inflight = null
}
