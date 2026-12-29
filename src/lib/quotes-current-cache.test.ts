import test from 'node:test'
import assert from 'node:assert/strict'

import {
  QuotesCurrentCache,
  buildQuotesCurrentCacheKey,
  type QuotesCurrentCacheEntry,
  type QuotesCurrentCacheLoad,
} from './quotes-current-cache'

function entry(body: string, fetchedAt: number): QuotesCurrentCacheEntry {
  return { body, contentType: 'application/json; charset=utf-8', fetchedAt }
}

function entryLoader(value: QuotesCurrentCacheEntry, calls: { count: number }) {
  return async (): Promise<QuotesCurrentCacheLoad<null>> => {
    calls.count += 1
    return { kind: 'entry', entry: value }
  }
}

const key = (query: string) => buildQuotesCurrentCacheKey(new URLSearchParams(query))

test('buildQuotesCurrentCacheKey — codes/tickers 는 순서·중복을 지우고 나머지 파라미터는 정렬한다', () => {
  assert.equal(key('codes=005930,000660'), key('codes=000660,005930'))
  assert.equal(key('codes=005930,005930'), key('codes=005930'))
  assert.equal(key('tickers=aapl,msft'), key('tickers=MSFT,AAPL'))
  assert.equal(key('codes=005930&includeContext=true'), key('includeContext=true&codes=005930'))
  assert.notEqual(key('codes=005930'), key('codes=000660'))
  assert.notEqual(key('codes=005930&includeContext=true'), key('codes=005930'))
})

test('QuotesCurrentCache — 장중 ttl 안에서는 fresh, 지나면 expired', () => {
  let now = 1_000_000
  const cache = new QuotesCurrentCache({ now: () => now, openTtlMs: 10_000, closedTtlMs: 60_000, isMarketOpen: () => true })

  cache.set('k', entry('a', now))
  now += 9_999
  assert.equal(cache.lookup('k').state, 'fresh')

  now += 2
  const expired = cache.lookup('k')
  assert.equal(expired.state, 'expired')
  assert.equal(expired.age, 10_001)
  assert.equal(cache.lookup('other').state, 'miss')
})

test('QuotesCurrentCache — ttl 은 장중/장 밖을 가린다', () => {
  const open = new QuotesCurrentCache({ openTtlMs: 10_000, closedTtlMs: 60_000, isMarketOpen: () => true })
  const closed = new QuotesCurrentCache({ openTtlMs: 10_000, closedTtlMs: 60_000, isMarketOpen: () => false })
  assert.equal(open.ttlMs(), 10_000)
  assert.equal(closed.ttlMs(), 60_000)

  // 기본 생성자도 실제 장시간 헬퍼를 쓴다 — 장중 금 10:00(KST) 프록시
  const real = new QuotesCurrentCache()
  assert.equal(real.ttlMs(new Date('2026-10-30T01:00:00.000Z').getTime()), 10_000)
  assert.equal(real.ttlMs(new Date('2026-10-30T14:00:00.000Z').getTime()), 60_000)
})

test('QuotesCurrentCache.load — 동시 miss 는 upstream 하나를 공유하고 entry 만 남긴다', async () => {
  const cache = new QuotesCurrentCache()
  const calls = { count: 0 }
  let release: (value: QuotesCurrentCacheLoad<null>) => void = () => undefined
  const loader = () =>
    new Promise<QuotesCurrentCacheLoad<null>>((resolve) => {
      calls.count += 1
      release = resolve
    })

  const first = cache.load('k', loader)
  const second = cache.load('k', loader)
  const third = cache.load('k', loader)
  assert.equal(calls.count, 1)

  release({ kind: 'entry', entry: entry('{"ok":true}', Date.now()) })
  const [a, b, c] = await Promise.all([first, second, third])
  assert.equal(a.kind, 'entry')
  assert.equal(b.kind, 'entry')
  assert.equal(c.kind, 'entry')
  assert.equal(cache.size, 1)
  assert.equal(cache.lookup('k').state, 'fresh')

  // 완료된 뒤의 호출은 새 로더를 돌린다
  const again = await cache.load('k', entryLoader(entry('b', Date.now()), calls))
  assert.equal(again.kind, 'entry')
  assert.equal(calls.count, 2)
})

test('QuotesCurrentCache.load — passthrough(오류) 결과는 캐시하지 않는다', async () => {
  const cache = new QuotesCurrentCache()
  const result = await cache.load('k', async () => ({ kind: 'passthrough', result: 'upstream-error' }))
  assert.deepEqual(result, { kind: 'passthrough', result: 'upstream-error' })
  assert.equal(cache.size, 0)
  assert.equal(cache.lookup('k').state, 'miss')
})

test('QuotesCurrentCache — 항목 상한을 넘으면 가장 오래된 항목부터 내보낸다(LRU)', () => {
  let now = 0
  const cache = new QuotesCurrentCache({ maxEntries: 2, now: () => now })
  cache.set('a', entry('a', now))
  now += 1
  cache.set('b', entry('b', now))
  // a 를 건드리면 b 가 가장 오래된 항목이 된다
  assert.equal(cache.lookup('a').state, 'fresh')
  now += 1
  cache.set('c', entry('c', now))

  assert.equal(cache.size, 2)
  assert.equal(cache.lookup('b').state, 'miss')
  assert.equal(cache.lookup('a').state, 'fresh')
  assert.equal(cache.lookup('c').state, 'fresh')
})

test('QuotesCurrentCache.revalidate — 기다리지 않고 백그라운드로 갱신한다', async () => {
  let now = 0
  const cache = new QuotesCurrentCache({ now: () => now, openTtlMs: 10, isMarketOpen: () => true })
  cache.set('k', entry('old', now))
  now = 11
  assert.equal(cache.lookup('k').state, 'expired')

  const calls = { count: 0 }
  cache.revalidate('k', entryLoader(entry('new', now), calls))
  await new Promise((resolve) => setTimeout(resolve, 0))

  assert.equal(calls.count, 1)
  const hit = cache.lookup('k')
  assert.equal(hit.state, 'fresh')
  assert.equal(hit.entry.body, 'new')
})
