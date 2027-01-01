import { NextRequest, NextResponse } from 'next/server'

import { buildCrawlerUrl, getCrawlerBaseUrl } from '@/lib/crawler-api'
import { recordDeepScanQuickQuotePerf } from '@/lib/deepscan-runtime/perf-trace'
import {
  QuotesCurrentCache,
  buildQuotesCurrentCacheKey,
  type QuotesCurrentCacheEntry,
  type QuotesCurrentCacheLoad,
} from '@/lib/quotes-current-cache'

export const QUOTES_CURRENT_PROXY_TIMEOUT_MS = 30_000

export class QuotesCurrentProxyTimeoutError extends Error {
  constructor(message = 'quotes current upstream timed out') {
    super(message)
    this.name = 'QuotesCurrentProxyTimeoutError'
  }
}

export function buildQuotesCurrentUpstreamUrl(baseUrl: string, searchParams: URLSearchParams) {
  const query = searchParams.toString()
  return buildCrawlerUrl(baseUrl, `/api/source/krx-polygon-fmp/market/quotes/current${query ? `?${query}` : ''}`)
}

export function getQuotesCurrentProxyTimeoutMs() {
  const configuredTimeoutMs = Number(process.env.QUOTES_CURRENT_PROXY_TIMEOUT_MS)
  return Number.isFinite(configuredTimeoutMs) && configuredTimeoutMs > 0
    ? configuredTimeoutMs
    : QUOTES_CURRENT_PROXY_TIMEOUT_MS
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}

export async function fetchQuotesCurrentUpstream(
  upstreamUrl: string,
  fetcher: typeof fetch = fetch,
  timeoutMs = getQuotesCurrentProxyTimeoutMs(),
  externalSignal?: AbortSignal,
) {
  const abortController = new AbortController()
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined

  if (externalSignal?.aborted) {
    abortController.abort()
  }

  const handleExternalAbort = () => abortController.abort()
  externalSignal?.addEventListener('abort', handleExternalAbort, { once: true })

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => {
        timedOut = true
        abortController.abort()
        reject(new QuotesCurrentProxyTimeoutError())
      }, timeoutMs)
    })

    return await Promise.race([
      fetcher(upstreamUrl, { cache: 'no-store', signal: abortController.signal }),
      timeoutPromise,
    ])
  } catch (error) {
    if (timedOut && isAbortError(error)) {
      throw new QuotesCurrentProxyTimeoutError()
    }

    throw error
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
    externalSignal?.removeEventListener('abort', handleExternalAbort)
  }
}

/** SWR 힌트(?stale=1) — 만료한 캐시 항목을 즉시 주고 백그라운드로 갱신한다. 첫 화면 전용. upstream 에는 넘기지 않는다 */
const STALE_PARAM = 'stale'

export function splitQuotesCurrentSearchParams(searchParams: URLSearchParams) {
  const upstream = new URLSearchParams(searchParams)
  const rawStale = upstream.get(STALE_PARAM)
  upstream.delete(STALE_PARAM)
  return { upstream, allowStale: rawStale === '1' || rawStale === 'true' }
}

export function isQuotesCurrentCacheDisabled(): boolean {
  const flag = process.env.QUOTES_CURRENT_CACHE_DISABLED
  return flag === '1' || flag === 'true'
}

// 프로세스 전역 캐시 — 라우트 핸들러는 요청마다 같은 모듈 인스턴스를 쓴다(원장 라우트의 스냅샷 캐시와 같은 관례).
// QUOTES_CURRENT_CACHE_DISABLED=1 로 끌 수 있다.
let globalQuotesCurrentCache: QuotesCurrentCache | null | undefined
export function getGlobalQuotesCurrentCache(): QuotesCurrentCache | null {
  if (globalQuotesCurrentCache === undefined) {
    globalQuotesCurrentCache = isQuotesCurrentCacheDisabled() ? null : new QuotesCurrentCache()
  }
  return globalQuotesCurrentCache
}

type QuotesCurrentRequestOptions = {
  fetcher?: typeof fetch
  timeoutMs?: number
  /** 생략하면 프로세스 전역 캐시. 테스트는 인스턴스를 주입하거나 null 로 끈다 */
  cache?: QuotesCurrentCache | null
}

const RESPONSE_HEADERS_BASE = { 'cache-control': 'no-store' } as const

type QuotesCacheLabel = 'hit' | 'stale' | 'miss' | 'bypass'

/** 캐시 항목 → 응답. x-quotes-cache 로 어디서 왔는지 드러낸다(prod curl 검증용) */
function cachedQuotesResponse(entry: QuotesCurrentCacheEntry, label: QuotesCacheLabel) {
  return withCacheLabel(
    new NextResponse(entry.body, {
      status: 200,
      headers: {
        ...RESPONSE_HEADERS_BASE,
        'content-type': entry.contentType,
      },
    }),
    label,
  )
}

function passthroughQuotesResponse(status: number, contentType: string | null, body: string) {
  return new NextResponse(body, {
    status,
    headers: {
      ...RESPONSE_HEADERS_BASE,
      'content-type': contentType ?? 'application/json; charset=utf-8',
    },
  })
}

function withCacheLabel(response: NextResponse, label: QuotesCacheLabel): NextResponse {
  response.headers.set('x-quotes-cache', label)
  return response
}

function proxyErrorResponse(signal: AbortSignal, error: unknown) {
  if (signal.aborted) {
    return NextResponse.json(
      {
        ok: false,
        data: null,
        count: 0,
        error: {
          code: 'client-abort',
          message: 'request aborted',
        },
      },
      { status: 499, headers: RESPONSE_HEADERS_BASE },
    )
  }

  return NextResponse.json(
    {
      ok: false,
      data: null,
      count: 0,
      error: {
        code: error instanceof QuotesCurrentProxyTimeoutError ? 'upstream-timeout' : 'upstream-error',
        message: error instanceof Error ? error.message : 'crawler proxy failed',
      },
    },
    { status: error instanceof QuotesCurrentProxyTimeoutError ? 504 : 502, headers: RESPONSE_HEADERS_BASE },
  )
}

export async function handleQuotesCurrentRequest(request: NextRequest, options: QuotesCurrentRequestOptions = {}) {
  const { upstream: upstreamSearchParams, allowStale } = splitQuotesCurrentSearchParams(request.nextUrl.searchParams)
  const upstreamUrl = buildQuotesCurrentUpstreamUrl(getCrawlerBaseUrl(), upstreamSearchParams)
  const cache = options.cache === undefined ? getGlobalQuotesCurrentCache() : options.cache

  // upstream 1회 호출. cacheable 이고 200 이면 캐시 항목으로, 아니면(오류·중단) 그대로 통과시킨다.
  const fetchUpstream = async (
    signal: AbortSignal | undefined,
    cacheable: boolean,
  ): Promise<QuotesCurrentCacheLoad<NextResponse>> => {
    const startedAt = new Date()
    try {
      const response = await fetchQuotesCurrentUpstream(
        upstreamUrl,
        options.fetcher ?? fetch,
        options.timeoutMs ?? getQuotesCurrentProxyTimeoutMs(),
        signal,
      )
      const body = await response.text()
      const parsedBody = parseQuotesCurrentBody(body)

      if (parsedBody) {
        void recordDeepScanQuickQuotePerf(parsedBody, { route: 'api/quotes/current', startedAt }).catch(() => undefined)
      }

      const contentType = response.headers.get('content-type') ?? 'application/json; charset=utf-8'
      if (cacheable && response.status === 200) {
        return { kind: 'entry', entry: { body, contentType, fetchedAt: cache?.now() ?? Date.now() } }
      }
      return { kind: 'passthrough', result: passthroughQuotesResponse(response.status, contentType, body) }
    } catch (error) {
      return { kind: 'passthrough', result: proxyErrorResponse(request.signal, error) }
    }
  }

  if (!cache) {
    const outcome = await fetchUpstream(request.signal, false)
    const response = outcome.kind === 'entry' ? cachedQuotesResponse(outcome.entry, 'bypass') : outcome.result
    return withCacheLabel(response, 'bypass')
  }

  const key = buildQuotesCurrentCacheKey(upstreamSearchParams)
  const hit = cache.lookup(key)
  if (hit.state === 'fresh') {
    return cachedQuotesResponse(hit.entry, 'hit')
  }
  if (hit.state === 'expired' && allowStale && hit.age < cache.staleMaxMs) {
    // 백그라운드 갱신은 어느 요청 신호에도 묶이지 않는다 — 요청이 끝나도 캐시가 채워진다
    cache.revalidate(key, () => fetchUpstream(undefined, true))
    return cachedQuotesResponse(hit.entry, 'stale')
  }

  // miss 또는 만료(옛 값 허용 안 함) — 같은 키의 동시 요청은 이 upstream 하나를 공유한다
  const shared = await cache.load(key, () => fetchUpstream(request.signal, true))
  if (shared.kind === 'entry') {
    return cachedQuotesResponse(shared.entry, 'miss')
  }
  // 공유 호출이 다른 요청의 중단(499)으로 끝났고 내 요청은 살아 있으면 내 호출로 다시 한다
  if (shared.result.status === 499 && !request.signal.aborted) {
    const own = await fetchUpstream(request.signal, true)
    return own.kind === 'entry' ? cachedQuotesResponse(own.entry, 'miss') : own.result
  }
  return shared.result
}

function parseQuotesCurrentBody(body: string) {
  try {
    const parsed = JSON.parse(body) as unknown
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

export async function GET(request: NextRequest) {
  return handleQuotesCurrentRequest(request)
}
