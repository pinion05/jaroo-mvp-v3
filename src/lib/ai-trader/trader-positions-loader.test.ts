import test from 'node:test'
import assert from 'node:assert/strict'

import {
  AI_TRADER_POSITIONS_PATH,
  TRADER_POSITIONS_FRESH_MS,
  loadTraderPositions,
  readCachedTraderPositions,
  resetTraderPositionsCacheForTests,
} from './trader-positions-loader'

function ledgerBody(traders: Array<Record<string, unknown>> = [
  { slug: 'chart-cok', displayName: '차트콕', positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 4, avgPriceKrw: 1000, basisKrw: 4000 }] },
]) {
  return { ok: true, data: { generatedAt: '2026-12-14T07:57:33.000Z', traders } }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function createFetch(responses: Array<Response | Error>) {
  const calls: Array<{ url: string; init: RequestInit | undefined }> = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), init })
    const next = responses.shift()
    if (!next) throw new Error('요청 초과 — 응답이 더 없습니다')
    if (next instanceof Error) throw next
    return next
  }) as typeof fetch
  return { fetchImpl, calls }
}

test('loadTraderPositions — 포지션 뷰 경로를 no-store 로 요청해 정규화한다', async () => {
  resetTraderPositionsCacheForTests()
  const { fetchImpl, calls } = createFetch([jsonResponse(ledgerBody())])

  const traders = await loadTraderPositions({ fetchImpl })

  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, AI_TRADER_POSITIONS_PATH)
  assert.equal(calls[0].init?.cache, 'no-store')
  assert.ok(calls[0].init?.signal, '요청에는 시간 제한 신호가 붙는다')
  assert.deepEqual(traders, [{
    slug: 'chart-cok',
    displayName: '차트콕',
    positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 4, averagePriceKrw: 1000, basisKrw: 4000 }],
  }])
  assert.equal(readCachedTraderPositions(), traders)
})

test('loadTraderPositions — 신선한 동안은 다시 요청하지 않고, 오래되면 다시 받는다', async () => {
  resetTraderPositionsCacheForTests()
  let now = 1_000_000
  const { fetchImpl, calls } = createFetch([jsonResponse(ledgerBody()), jsonResponse(ledgerBody())])

  const first = await loadTraderPositions({ fetchImpl, now: () => now })
  now += TRADER_POSITIONS_FRESH_MS - 1
  const cached = await loadTraderPositions({ fetchImpl, now: () => now })
  assert.equal(cached, first)
  assert.equal(calls.length, 1)

  now += 1
  const refreshed = await loadTraderPositions({ fetchImpl, now: () => now })
  assert.equal(calls.length, 2)
  assert.notEqual(refreshed, first) // 새 응답 객체
  assert.equal(readCachedTraderPositions(), refreshed)
})

test('loadTraderPositions — 동시 호출은 한 요청을 공유한다', async () => {
  resetTraderPositionsCacheForTests()
  let openGate: () => void = () => {}
  const gate = new Promise<void>((resolve) => { openGate = resolve })
  const { fetchImpl, calls } = createFetch([jsonResponse(ledgerBody())])
  const gatedFetch = (async (...args: Parameters<typeof fetch>) => {
    await gate
    return fetchImpl(...args)
  }) as typeof fetch

  const pending = Promise.all([
    loadTraderPositions({ fetchImpl: gatedFetch }),
    loadTraderPositions({ fetchImpl: gatedFetch }),
    loadTraderPositions({ fetchImpl: gatedFetch }),
  ])
  openGate()
  const [a, b, c] = await pending

  assert.equal(calls.length, 1)
  assert.equal(a, b)
  assert.equal(b, c)
})

test('loadTraderPositions — 실패(거절·HTTP 오류·ok:false·깨진 본문)은 이전 응답으로, 없으면 null', async () => {
  resetTraderPositionsCacheForTests()
  assert.equal(readCachedTraderPositions(), null)

  const networkError = createFetch([new Error('fetch failed')])
  assert.equal(await loadTraderPositions({ fetchImpl: networkError.fetchImpl }), null)

  const httpError = createFetch([jsonResponse({ ok: false, error: { code: 'ai_trader_unreachable' } }, 503)])
  assert.equal(await loadTraderPositions({ fetchImpl: httpError.fetchImpl }), null)

  const okFalse = createFetch([jsonResponse({ ok: false })])
  assert.equal(await loadTraderPositions({ fetchImpl: okFalse.fetchImpl }), null)

  const malformed = createFetch([new Response('not json', { status: 200 })])
  assert.equal(await loadTraderPositions({ fetchImpl: malformed.fetchImpl }), null)

  const wrongShape = createFetch([jsonResponse({ ok: true, data: { traders: 'nope' } })])
  assert.equal(await loadTraderPositions({ fetchImpl: wrongShape.fetchImpl }), null)

  // 정상 응답 뒤에 실패하면 이전 정상 응답을 돌려준다
  let now = 5_000_000
  const good = createFetch([jsonResponse(ledgerBody())])
  const lastGood = await loadTraderPositions({ fetchImpl: good.fetchImpl, now: () => now })
  assert.ok(lastGood)
  now += TRADER_POSITIONS_FRESH_MS * 2
  const bad = createFetch([new Error('fetch failed')])
  assert.equal(await loadTraderPositions({ fetchImpl: bad.fetchImpl, now: () => now }), lastGood)
  assert.equal(readCachedTraderPositions(), lastGood)
  // 실패는 캐시를 젊어지게 하지 않는다 — 다음 호출은 다시 시도한다
  const retry = createFetch([jsonResponse(ledgerBody())])
  await loadTraderPositions({ fetchImpl: retry.fetchImpl, now: () => now })
  assert.equal(retry.calls.length, 1)
})
