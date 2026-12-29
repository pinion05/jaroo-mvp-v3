import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { NextRequest } from 'next/server'

import { QuotesCurrentCache } from '@/lib/quotes-current-cache'

import {
  QUOTES_CURRENT_PROXY_TIMEOUT_MS,
  QuotesCurrentProxyTimeoutError,
  buildQuotesCurrentUpstreamUrl,
  fetchQuotesCurrentUpstream,
  getGlobalQuotesCurrentCache,
  handleQuotesCurrentRequest,
  isQuotesCurrentCacheDisabled,
  splitQuotesCurrentSearchParams,
} from './route'

test('quotes current proxy는 crawler endpoint url을 그대로 조합한다', () => {
  const url = buildQuotesCurrentUpstreamUrl('http://127.0.0.1:3040', new URL('http://localhost/api/quotes/current?codes=005930&tickers=AAPL').searchParams)

  assert.equal(url, 'http://127.0.0.1:3040/api/source/krx-polygon-fmp/market/quotes/current?codes=005930&tickers=AAPL')
  assert.equal(QUOTES_CURRENT_PROXY_TIMEOUT_MS, 30_000)
})

test('quotes current proxy fetch normalizes signal-aware upstream timeout aborts', async () => {
  const signalAwareFetcher = async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('This operation was aborted', 'AbortError'))
      }, { once: true })
    })

  await assert.rejects(
    () => fetchQuotesCurrentUpstream('http://127.0.0.1:3040/slow', signalAwareFetcher, 5),
    QuotesCurrentProxyTimeoutError,
  )
})

test('quotes current route returns 504 JSON when crawler proxy times out', async () => {
  const signalAwareFetcher = async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('This operation was aborted', 'AbortError'))
      }, { once: true })
    })

  const response = await handleQuotesCurrentRequest(
    new NextRequest('http://localhost/api/quotes/current?codes=005930'),
    { fetcher: signalAwareFetcher, timeoutMs: 5 },
  )
  const body = await response.json()

  assert.equal(response.status, 504)
  assert.equal(body.ok, false)
  assert.equal(body.error.code, 'upstream-timeout')
})

test('quotes current route forwards request aborts to the upstream fetch signal', async () => {
  const requestAbortController = new AbortController()
  const upstream = { signal: null as AbortSignal | null }

  const signalAwareFetcher = async (_input: RequestInfo | URL, init?: RequestInit) =>
    new Promise<Response>((_resolve, reject) => {
      upstream.signal = init?.signal ?? null
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('client disconnected', 'AbortError'))
      }, { once: true })
    })

  const responsePromise = handleQuotesCurrentRequest(
    new NextRequest('http://localhost/api/quotes/current?codes=005930', { signal: requestAbortController.signal }),
    { fetcher: signalAwareFetcher, timeoutMs: 50 },
  )
  requestAbortController.abort()

  const response = await responsePromise
  const body = await response.json()

  assert.equal(upstream.signal?.aborted, true)
  assert.equal(response.status, 499)
  assert.equal(body.error.code, 'client-abort')
})

// ---------------------------------------------------------------- 서버 캐시(2026-12-29 — 11인 원장 수익률 7.5초 대기 완화)
// 200 응답은 perf-trace 가 로그를 남기므로 임시 디렉터리로 돌린다.
function withPerfLogDir(run: () => Promise<void>) {
  const originalDir = process.env.JAROO_DEEPSCAN_PERF_LOG_DIR
  const dir = mkdtempSync(join(tmpdir(), 'quotes-current-route-'))
  process.env.JAROO_DEEPSCAN_PERF_LOG_DIR = dir
  return (async () => {
    try {
      await run()
    } finally {
      if (originalDir === undefined) {
        delete process.env.JAROO_DEEPSCAN_PERF_LOG_DIR
      } else {
        process.env.JAROO_DEEPSCAN_PERF_LOG_DIR = originalDir
      }
      rmSync(dir, { recursive: true, force: true })
    }
  })()
}

function okFetcher(calls: { count: number; bodies: string[] }, body: string | (() => string) = '{"ok":true,"data":{"items":[]}}') {
  return async () => {
    calls.count += 1
    const current = typeof body === 'function' ? body() : body
    calls.bodies.push(current)
    return new Response(current, { status: 200, headers: { 'content-type': 'application/json; charset=utf-8' } })
  }
}

function controlledCache() {
  const clock = { now: 1_000_000 }
  const cache = new QuotesCurrentCache({ now: () => clock.now, isMarketOpen: () => true, openTtlMs: 1_000, closedTtlMs: 1_000, staleMaxMs: 60_000 })
  return { cache, clock }
}

test('quotes current route — 같은 종목 묶음의 두 번째 요청은 upstream 을 치지 않고 캐시에서 응답한다', async () =>
  withPerfLogDir(async () => {
    const { cache } = controlledCache()
    const calls = { count: 0, bodies: [] as string[] }
    const options = { fetcher: okFetcher(calls), cache }

    const first = await handleQuotesCurrentRequest(new NextRequest('http://localhost/api/quotes/current?codes=005930,000660'), options)
    const second = await handleQuotesCurrentRequest(new NextRequest('http://localhost/api/quotes/current?codes=000660,005930'), options)

    assert.equal(first.headers.get('x-quotes-cache'), 'miss')
    assert.equal(second.headers.get('x-quotes-cache'), 'hit')
    assert.equal(second.status, 200)
    assert.equal(await second.text(), '{"ok":true,"data":{"items":[]}}')
    assert.equal(second.headers.get('cache-control'), 'no-store')
    assert.equal(calls.count, 1) // 순서만 다른 요청이 같은 캐시 항목
  }))

test('quotes current route — 장중 ttl 이 지나면 upstream 을 다시 친다(stale 없이는 옛 값을 주지 않는다)', async () =>
  withPerfLogDir(async () => {
    const { cache, clock } = controlledCache()
    const calls = { count: 0, bodies: [] as string[] }
    const options = { fetcher: okFetcher(calls), cache }
    const url = 'http://localhost/api/quotes/current?codes=005930'

    await handleQuotesCurrentRequest(new NextRequest(url), options)
    clock.now += 1_001
    const expired = await handleQuotesCurrentRequest(new NextRequest(url), options)

    assert.equal(expired.headers.get('x-quotes-cache'), 'miss')
    assert.equal(calls.count, 2)
  }))

test('quotes current route — ?stale=1 은 만료 항목을 즉시 주고 백그라운드로 갱신한다(upstream URL 에서는 빠진다)', async () =>
  withPerfLogDir(async () => {
    const { cache, clock } = controlledCache()
    const calls = { count: 0, bodies: [] as string[] }
    let nextBody = '{"ok":true,"data":{"items":[{"code":"005930","price":1}]}}'
    const options = { cache, fetcher: okFetcher(calls, () => nextBody) }
    const url = 'http://localhost/api/quotes/current?codes=005930'

    await handleQuotesCurrentRequest(new NextRequest(url), options)
    clock.now += 1_001
    nextBody = '{"ok":true,"data":{"items":[{"code":"005930","price":2}]}}'
    const stale = await handleQuotesCurrentRequest(new NextRequest(`${url}&stale=1`), options)

    // 응답은 옛 값, 갱신은 뒤에서
    assert.equal(stale.headers.get('x-quotes-cache'), 'stale')
    assert.equal(await stale.text(), '{"ok":true,"data":{"items":[{"code":"005930","price":1}]}}')
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.count, 2)

    const refreshed = await handleQuotesCurrentRequest(new NextRequest(url), options)
    assert.equal(refreshed.headers.get('x-quotes-cache'), 'hit')
    assert.equal(await refreshed.text(), nextBody)
  }))

test('quotes current route — 같은 키의 동시 요청은 upstream 한 번으로 합쳐진다', async () =>
  withPerfLogDir(async () => {
    const { cache } = controlledCache()
    const calls = { count: 0, bodies: [] as string[] }
    let release: (response: Response) => void = () => undefined
    const options = {
      cache,
      fetcher: async () => {
        calls.count += 1
        return new Promise<Response>((resolve) => {
          release = resolve
        })
      },
    }
    const url = 'http://localhost/api/quotes/current?codes=005930'

    const pending = Array.from({ length: 4 }, () => handleQuotesCurrentRequest(new NextRequest(url), options))
    await new Promise((resolve) => setTimeout(resolve, 0))
    assert.equal(calls.count, 1)
    release(new Response('{"ok":true}', { status: 200, headers: { 'content-type': 'application/json' } }))

    const responses = await Promise.all(pending)
    assert.deepEqual(responses.map((response) => response.headers.get('x-quotes-cache')), ['miss', 'miss', 'miss', 'miss'])
    assert.equal(calls.count, 1)
  }))

test('quotes current route — upstream 오류는 캐시하지 않고 그대로 통과한다', async () => {
  const { cache } = controlledCache()
  const calls = { count: 0, bodies: [] as string[] }
  const options = {
    cache,
    fetcher: async () => {
      calls.count += 1
      return new Response('{"ok":false}', { status: 502, headers: { 'content-type': 'application/json' } })
    },
  }
  const url = 'http://localhost/api/quotes/current?codes=005930'

  const first = await handleQuotesCurrentRequest(new NextRequest(url), options)
  const second = await handleQuotesCurrentRequest(new NextRequest(url), options)

  assert.equal(first.status, 502)
  assert.equal(second.status, 502)
  assert.equal(first.headers.get('x-quotes-cache'), null)
  assert.equal(calls.count, 2)
})

test('quotes current route — cache: null 이면 캐시 없이 매번 upstream 을 친다', async () =>
  withPerfLogDir(async () => {
    const calls = { count: 0, bodies: [] as string[] }
    const options = { fetcher: okFetcher(calls), cache: null }
    const url = 'http://localhost/api/quotes/current?codes=005930'

    await handleQuotesCurrentRequest(new NextRequest(url), options)
    const second = await handleQuotesCurrentRequest(new NextRequest(url), options)

    assert.equal(second.headers.get('x-quotes-cache'), 'bypass')
    assert.equal(calls.count, 2)
  }))

test('quotes current route — stale 힌트는 캐시 키와 upstream URL 어디에도 남지 않는다', async () =>
  withPerfLogDir(async () => {
    const { upstream, allowStale } = splitQuotesCurrentSearchParams(new URLSearchParams('codes=005930&stale=1&includeContext=true'))
    assert.equal(allowStale, true)
    assert.equal(upstream.toString(), 'codes=005930&includeContext=true')

    const { cache } = controlledCache()
    const calls = { count: 0, bodies: [] as string[] }
    const options = { fetcher: okFetcher(calls), cache }

    await handleQuotesCurrentRequest(new NextRequest('http://localhost/api/quotes/current?codes=005930'), options)
    const withHint = await handleQuotesCurrentRequest(new NextRequest('http://localhost/api/quotes/current?codes=005930&stale=1'), options)
    assert.equal(withHint.headers.get('x-quotes-cache'), 'hit') // fresh 면 힌트와 무관하게 같은 항목
    assert.equal(calls.count, 1)
  }))

test('quotes current route — 전역 캐시는 기본으로 켜지고 QUOTES_CURRENT_CACHE_DISABLED=1 을 읽는다', () => {
  const original = process.env.QUOTES_CURRENT_CACHE_DISABLED
  try {
    // 전역 인스턴스는 첫 사용 때 한 번 만들어진다(프로세스 기동 시각의 env 기준) — 테스트에선 이미 켜져 있다
    assert.ok(getGlobalQuotesCurrentCache())
    assert.equal(isQuotesCurrentCacheDisabled(), false)
    process.env.QUOTES_CURRENT_CACHE_DISABLED = '1'
    assert.equal(isQuotesCurrentCacheDisabled(), true)
  } finally {
    if (original === undefined) {
      delete process.env.QUOTES_CURRENT_CACHE_DISABLED
    } else {
      process.env.QUOTES_CURRENT_CACHE_DISABLED = original
    }
  }
})
