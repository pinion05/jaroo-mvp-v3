import { NextRequest, NextResponse } from 'next/server'

import type { LoadingBriefingDailyRow, LoadingBriefingRecoveryForecast, LoadingBriefingSnapshot } from '@/lib/deepscan-briefing-snapshot'
import { buildCrawlerUrl, getCrawlerBaseUrl } from '@/lib/crawler-api'
import { fetchKrDailyPriceHistory } from '@/lib/kr-daily-price-history'
import { KR_DAILY_RECOVERY_FORECAST_OPTIONS, shapeRecoveryForecastBlock } from '@/lib/deepscan-runtime/build-payload'
import { buildRecoveryForecastFromPriceSeries } from '../../../../../packages/deepscan-runtime-core/src/recovery-forecast.js'

const NAVER_STOCK_API_BASE = 'https://m.stock.naver.com/api'
const BRIEFING_SNAPSHOT_TIMEOUT_MS = 15_000
const BRIEFING_SNAPSHOT_CACHE_TTL_MS = 15_000
// 2026-12-22 보안 정리(#402): 라우트가 공개(딥스캔 로딩은 로그인 게이트 안이지만 ETF 화면 등 게스트 경로에서도
// 호출될 수 있음)라 상류(네이버·크롤러)를 때리는 무인증 릴레이가 되지 않도록 IP별 슬라이딩 윈도를 건다.
// etf/profile(30/5분)과 같은 방어. 15초 결과 캐시가 있어 정상 사용은 캐시로 흡수된다.
export const BRIEFING_SNAPSHOT_RATE_LIMIT_MAX = 30
export const BRIEFING_SNAPSHOT_RATE_LIMIT_WINDOW_MS = 5 * 60_000
const briefingSnapshotRateBuckets = new Map<string, number[]>()

export function isBriefingSnapshotRateLimited(key: string, now = Date.now()): boolean {
  const windowStart = now - BRIEFING_SNAPSHOT_RATE_LIMIT_WINDOW_MS
  const stamps = (briefingSnapshotRateBuckets.get(key) ?? []).filter((stamp) => stamp > windowStart)
  if (stamps.length >= BRIEFING_SNAPSHOT_RATE_LIMIT_MAX) {
    briefingSnapshotRateBuckets.set(key, stamps)
    return true
  }
  stamps.push(now)
  briefingSnapshotRateBuckets.set(key, stamps)
  return false
}

export function resolveBriefingSnapshotClientKey(request: NextRequest): string {
  const forwardedFor = request.headers.get('x-forwarded-for')
  return forwardedFor?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || 'unknown'
}
const DAILY_PRICE_PAGE_SIZE = 60

type NaverPriceRow = {
  localTradedAt?: string
  closePrice?: string | number
  fluctuationsRatio?: string | number
  openPrice?: string | number
  highPrice?: string | number
  lowPrice?: string | number
  accumulatedTradingVolume?: string | number
}

type NaverBasicPayload = {
  closePrice?: string | number
  localTradedAt?: string
  marketStatus?: string
  stockExchangeName?: string
  stockExchangeType?: {
    name?: string
    nameKor?: string
  }
}

type UsOhlcRow = {
  date?: string | null
  open?: number | string | null
  high?: number | string | null
  low?: number | string | null
  close?: number | string | null
  volume?: number | string | null
  changePercent?: number | string | null
}

type UsOhlcPayload = {
  ok?: boolean
  data?: {
    ticker?: string | null
    provider?: string | null
    source?: string | null
    series?: UsOhlcRow[]
    meta?: {
      status?: string | null
      count?: number | null
      primarySource?: string | null
    }
  }
}

type BriefingIndexSnapshot = {
  value: number | null
  changePct: number | null
  asOf: string | null
}

type BriefingSnapshotSuccessBody = {
  ok: true
  data: LoadingBriefingSnapshot
}

type BriefingSnapshotRequestOptions = {
  fetcher?: typeof fetch
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
  /** 보유 평단가(원금회수 예측용) — 손실 구간일 때만 예측을 계산한다 */
  averagePrice?: number | null
}

type FetchJsonOptions = {
  fetcher: typeof fetch
  requestSignal?: AbortSignal
  timeoutMs: number
}

type SettledSourceStatus = 'ok' | 'error'

const briefingSnapshotCache = new Map<string, { expiresAt: number; body: BriefingSnapshotSuccessBody }>()
const briefingSnapshotInflight = new Map<string, Promise<BriefingSnapshotSuccessBody>>()

export class BriefingSnapshotTimeoutError extends Error {
  constructor(message = 'briefing snapshot upstream timed out') {
    super(message)
    this.name = 'BriefingSnapshotTimeoutError'
  }
}

export function clearBriefingSnapshotCache() {
  briefingSnapshotCache.clear()
  briefingSnapshotInflight.clear()
}

function parseNaverNumber(value: unknown) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null
  }

  if (typeof value !== 'string') {
    return null
  }

  const parsed = Number(value.replace(/,/g, '').trim())
  return Number.isFinite(parsed) ? parsed : null
}

function normalizeKrCode(value: string | null) {
  const normalized = value?.trim() ?? ''
  const match = normalized.match(/^\d{6}$/u)
  return match ? match[0] : null
}

function normalizeUsTicker(value: string | null) {
  const normalized = value?.trim().toUpperCase() ?? ''
  return /^[A-Z][A-Z0-9.-]{0,9}$/u.test(normalized) ? normalized : null
}

function isUsMarket(value: string | null) {
  const normalized = value?.trim().toUpperCase() ?? ''
  return normalized === 'US' || normalized === 'NASDAQ' || normalized === 'NYSE' || normalized === 'AMEX'
}

function isAbortError(error: unknown) {
  return error instanceof Error && error.name === 'AbortError'
}

function getBriefingSnapshotTimeoutMs(options: BriefingSnapshotRequestOptions) {
  const configured = options.timeoutMs ?? Number(process.env.BRIEFING_SNAPSHOT_TIMEOUT_MS)
  return Number.isFinite(configured) && configured > 0 ? configured : BRIEFING_SNAPSHOT_TIMEOUT_MS
}

function getBriefingSnapshotCacheTtlMs(options: BriefingSnapshotRequestOptions) {
  const configured = options.cacheTtlMs ?? Number(process.env.BRIEFING_SNAPSHOT_CACHE_TTL_MS)
  return Number.isFinite(configured) && configured >= 0 ? configured : BRIEFING_SNAPSHOT_CACHE_TTL_MS
}

async function fetchJsonWithTimeout<T>(url: string, options: FetchJsonOptions): Promise<T> {
  const controller = new AbortController()
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let timedOut = false

  if (options.requestSignal?.aborted) {
    controller.abort()
  }

  const abortFromRequest = () => controller.abort()
  options.requestSignal?.addEventListener('abort', abortFromRequest, { once: true })

  try {
    timeoutId = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, options.timeoutMs)
    const response = await options.fetcher(url, {
      cache: 'no-store',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0',
      },
      signal: controller.signal,
    })

    if (!response.ok) {
      throw new Error(`naver-finance returned HTTP ${response.status}`)
    }

    return (await response.json()) as T
  } catch (error) {
    if (timedOut && isAbortError(error)) {
      throw new BriefingSnapshotTimeoutError()
    }
    throw error
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId)
    }
    options.requestSignal?.removeEventListener('abort', abortFromRequest)
  }
}

function normalizePriceRow(row: NaverPriceRow): LoadingBriefingDailyRow | null {
  const date = typeof row.localTradedAt === 'string' ? row.localTradedAt.slice(0, 10) : ''
  const close = parseNaverNumber(row.closePrice)
  if (!date || close === null) {
    return null
  }

  return {
    date,
    open: parseNaverNumber(row.openPrice),
    high: parseNaverNumber(row.highPrice),
    low: parseNaverNumber(row.lowPrice),
    close,
    volume: parseNaverNumber(row.accumulatedTradingVolume),
    changePct: parseNaverNumber(row.fluctuationsRatio),
  }
}

function normalizeUsOhlcRow(row: UsOhlcRow): LoadingBriefingDailyRow | null {
  const date = typeof row.date === 'string' ? row.date.slice(0, 10) : ''
  const close = parseNaverNumber(row.close)
  if (!date || close === null) {
    return null
  }

  return {
    date,
    open: parseNaverNumber(row.open),
    high: parseNaverNumber(row.high),
    low: parseNaverNumber(row.low),
    close,
    volume: parseNaverNumber(row.volume),
    changePct: parseNaverNumber(row.changePercent),
  }
}

async function fetchDailyRows(code: string, options: FetchJsonOptions) {
  const rows = await fetchJsonWithTimeout<NaverPriceRow[]>(
    `${NAVER_STOCK_API_BASE}/stock/${encodeURIComponent(code)}/price?page=1&pageSize=${DAILY_PRICE_PAGE_SIZE}`,
    options,
  )

  return Array.isArray(rows)
    ? rows.map(normalizePriceRow).filter((row): row is LoadingBriefingDailyRow => Boolean(row)).reverse()
    : []
}

async function fetchStockBasic(code: string, options: FetchJsonOptions) {
  return fetchJsonWithTimeout<NaverBasicPayload>(
    `${NAVER_STOCK_API_BASE}/stock/${encodeURIComponent(code)}/basic`,
    options,
  )
}

async function fetchIndexSnapshot(indexCode: 'KOSPI' | 'KOSDAQ', options: FetchJsonOptions): Promise<BriefingIndexSnapshot> {
  const payload = await fetchJsonWithTimeout<NaverPriceRow & NaverBasicPayload>(
    `${NAVER_STOCK_API_BASE}/index/${indexCode}/basic`,
    options,
  )

  return {
    value: parseNaverNumber(payload.closePrice),
    changePct: parseNaverNumber(payload.fluctuationsRatio),
    asOf: typeof payload.localTradedAt === 'string' ? payload.localTradedAt : null,
  }
}

export function buildUsOhlcBriefingUpstreamUrl(baseUrl: string, ticker: string, limit = DAILY_PRICE_PAGE_SIZE) {
  return buildCrawlerUrl(
    baseUrl,
    `/api/source/polygon/us/stocks/${encodeURIComponent(ticker)}/ohlc?limit=${encodeURIComponent(String(limit))}`,
  )
}

/** 미국 시장 지표(S&P 500·나스닥) — 시장 브리핑 행용. 실패 관용: 못 받으면 market {} 폴백. */
export function buildUsMarketIndicatorsUpstreamUrl(baseUrl: string) {
  return buildCrawlerUrl(baseUrl, '/api/source/polygon-yahoo/us/market/indicators')
}

type UsMarketIndicatorsPayload = {
  data?: {
    sp500?: { close?: number | null; changePct?: number | null } | null
    nasdaq?: { close?: number | null; changePct?: number | null } | null
  } | null
}

function toUsMarketIndex(row: { close?: number | null; changePct?: number | null } | null | undefined) {
  const value = typeof row?.close === 'number' && Number.isFinite(row.close) ? row.close : null
  const changePct = typeof row?.changePct === 'number' && Number.isFinite(row.changePct) ? row.changePct : null
  if (value == null && changePct == null) return null
  return { value, changePct }
}

async function fetchUsMarketIndices(fetchOptions: FetchJsonOptions): Promise<{
  market: LoadingBriefingSnapshot['market']
  ok: boolean
}> {
  const payload = await fetchJsonWithTimeout<UsMarketIndicatorsPayload>(
    buildUsMarketIndicatorsUpstreamUrl(getCrawlerBaseUrl()),
    fetchOptions,
  ).catch(() => null)
  const sp500 = toUsMarketIndex(payload?.data?.sp500)
  const nasdaq = toUsMarketIndex(payload?.data?.nasdaq)
  if (!sp500 && !nasdaq) {
    return { market: {}, ok: false }
  }
  return { market: { sp500, nasdaq }, ok: true }
}

function normalizeUsOhlcDailyRows(payload: UsOhlcPayload) {
  const rows = Array.isArray(payload.data?.series)
    ? payload.data.series.map(normalizeUsOhlcRow).filter((row): row is LoadingBriefingDailyRow => Boolean(row))
    : []

  return rows.sort((left, right) => left.date.localeCompare(right.date))
}

function getLatestRow(daily: LoadingBriefingDailyRow[]) {
  return daily.length > 0 ? daily[daily.length - 1] : null
}

function getPreviousRow(daily: LoadingBriefingDailyRow[]) {
  return daily.length > 1 ? daily[daily.length - 2] : null
}

function resultValue<T>(result: PromiseSettledResult<T>) {
  return result.status === 'fulfilled' ? result.value : null
}

function sourceStatus(result: PromiseSettledResult<unknown>): SettledSourceStatus {
  return result.status === 'fulfilled' ? 'ok' : 'error'
}

function hasTimeoutFailure(results: Array<PromiseSettledResult<unknown>>) {
  return results.some((result) => result.status === 'rejected' && result.reason instanceof BriefingSnapshotTimeoutError)
}

function resolveChangePct(currentPrice: number | null, latest: LoadingBriefingDailyRow | null, previous: LoadingBriefingDailyRow | null) {
  if (typeof latest?.changePct === 'number' && Number.isFinite(latest.changePct)) {
    return latest.changePct
  }

  return currentPrice !== null && previous?.close ? ((currentPrice / previous.close) - 1) * 100 : null
}

// 로딩 브리핑용 원금회수 예측 요약 — 손실 구간(현재가 < 평단)일 때만 계산한다.
// 모델·문구 성형은 딥스캔 결과 카드와 같은 엔진(core 모델 + shapeRecoveryForecastBlock)을
// 쓴다. 일봉 계열 확보나 계산에 실패하면 null(섹션 미표시)로 관용 처리한다.
async function buildRecoveryForecastSummary(args: {
  code: string
  averagePrice: number
  currentPrice: number | null
  fetcher: typeof fetch
}): Promise<LoadingBriefingRecoveryForecast | null> {
  const { code, averagePrice, currentPrice, fetcher } = args
  if (!(averagePrice > 0) || currentPrice === null || !(currentPrice > 0) || currentPrice >= averagePrice) {
    return null
  }

  try {
    const series = await fetchKrDailyPriceHistory(code, { fetcher })
    if (series.length < 3) {
      return null
    }

    const forecast = buildRecoveryForecastFromPriceSeries(
      {
        currentPrice,
        targetPrice: averagePrice,
        primarySeries: series,
      },
      {
        ...KR_DAILY_RECOVERY_FORECAST_OPTIONS,
        simulation: {
          ...KR_DAILY_RECOVERY_FORECAST_OPTIONS.simulation,
          seed: `briefing-recovery:${code}:${currentPrice}:${averagePrice}`,
        },
      },
    )
    const block = shapeRecoveryForecastBlock({
      forecast,
      currentPrice,
      targetPrice: averagePrice,
      currency: 'KRW',
      recoverySourceRefs: [],
      primarySeries: series,
    })
    if (block.blockState !== 'ok' || !block.modelRows || block.modelRows.length === 0) {
      return null
    }

    return {
      statusText: block.statusText,
      summaryText: block.summaryText,
      expectedRecoveryDaysText: block.expectedRecoveryDaysText,
      recoveryProbabilityText: block.recoveryProbabilityText,
      confidenceText: block.confidenceText,
      expectedRecoveryDays: block.expectedRecoveryDays ?? null,
      recoveryProbabilityPct: block.recoveryProbabilityPct ?? null,
      targetPrice: block.targetPrice ?? null,
      priceHistory: block.priceHistory,
      similarPatternSamples: block.similarPatternSamples,
      modelRows: block.modelRows.map((row) => row.sampleText
        ? { label: row.label, recoveryDaysText: row.recoveryDaysText, probabilityText: row.probabilityText, sampleText: row.sampleText }
        : { label: row.label, recoveryDaysText: row.recoveryDaysText, probabilityText: row.probabilityText }),
    }
  } catch {
    return null
  }
}

export async function buildBriefingSnapshotData(
  code: string,
  options: Required<Pick<BriefingSnapshotRequestOptions, 'fetcher' | 'timeoutMs'>> & Pick<BriefingSnapshotRequestOptions, 'cacheTtlMs' | 'now' | 'averagePrice'>,
  requestSignal?: AbortSignal,
): Promise<LoadingBriefingSnapshot> {
  const fetchOptions: FetchJsonOptions = {
    fetcher: options.fetcher,
    requestSignal,
    timeoutMs: options.timeoutMs,
  }

  const results = await Promise.allSettled([
    fetchDailyRows(code, fetchOptions),
    fetchStockBasic(code, fetchOptions),
    fetchIndexSnapshot('KOSPI', fetchOptions),
    fetchIndexSnapshot('KOSDAQ', fetchOptions),
  ] as const)

  const [dailyResult, stockBasicResult, kospiResult, kosdaqResult] = results
  const daily = resultValue(dailyResult) ?? []
  const stockBasic = resultValue(stockBasicResult)
  const kospi = resultValue(kospiResult)
  const kosdaq = resultValue(kosdaqResult)
  const latest = getLatestRow(daily)
  const previous = getPreviousRow(daily)
  const basicPrice = stockBasic ? parseNaverNumber(stockBasic.closePrice) : null
  const currentPrice = latest?.close ?? basicPrice

  if (currentPrice === null && !latest && !stockBasic) {
    if (hasTimeoutFailure(results)) {
      throw new BriefingSnapshotTimeoutError()
    }
    throw new Error('stock briefing snapshot unavailable')
  }

  const recoveryForecast = options.averagePrice != null && options.averagePrice > 0
    ? await buildRecoveryForecastSummary({
      code,
      averagePrice: options.averagePrice,
      currentPrice,
      fetcher: options.fetcher,
    })
    : null

  return {
    code,
    asOf: stockBasic?.localTradedAt ?? latest?.date ?? null,
    quote: {
      currentPrice,
      openPrice: latest?.open ?? null,
      highPrice: latest?.high ?? null,
      lowPrice: latest?.low ?? null,
      volume: latest?.volume ?? null,
      previousClose: previous?.close ?? null,
      previousVolume: previous?.volume ?? null,
      changePct: resolveChangePct(currentPrice, latest, previous),
      currency: 'KRW',
      asOf: stockBasic?.localTradedAt ?? latest?.date ?? null,
      marketStatus: stockBasic?.marketStatus ?? null,
      exchange: stockBasic?.stockExchangeName ?? stockBasic?.stockExchangeType?.name ?? null,
      source: 'naver-finance',
    },
    daily,
    market: {
      kospi,
      kosdaq,
    },
    recoveryForecast,
    sourceStatus: {
      daily: sourceStatus(dailyResult),
      stockBasic: sourceStatus(stockBasicResult),
      kospi: sourceStatus(kospiResult),
      kosdaq: sourceStatus(kosdaqResult),
    },
    sources: ['naver-finance'],
  }
}

export async function buildUsBriefingSnapshotData(
  ticker: string,
  options: Required<Pick<BriefingSnapshotRequestOptions, 'fetcher' | 'timeoutMs'>> & Pick<BriefingSnapshotRequestOptions, 'cacheTtlMs' | 'now'>,
  requestSignal?: AbortSignal,
): Promise<LoadingBriefingSnapshot> {
  const normalizedTicker = normalizeUsTicker(ticker)
  if (!normalizedTicker) {
    throw new Error('us ticker is required')
  }

  const fetchOptions: FetchJsonOptions = {
    fetcher: options.fetcher,
    requestSignal,
    timeoutMs: options.timeoutMs,
  }
  const upstreamUrl = buildUsOhlcBriefingUpstreamUrl(getCrawlerBaseUrl(), normalizedTicker)
  const [payload, usIndices] = await Promise.all([
    fetchJsonWithTimeout<UsOhlcPayload>(upstreamUrl, fetchOptions),
    fetchUsMarketIndices(fetchOptions),
  ])
  const daily = normalizeUsOhlcDailyRows(payload)
  const latest = getLatestRow(daily)
  const previous = getPreviousRow(daily)
  const source = payload.data?.source ?? payload.data?.provider ?? payload.data?.meta?.primarySource ?? 'polygon'

  if (!latest) {
    throw new Error('us ohlc briefing snapshot unavailable')
  }

  return {
    ticker: normalizedTicker,
    asOf: latest.date,
    quote: {
      currentPrice: latest.close,
      openPrice: latest.open ?? null,
      highPrice: latest.high ?? null,
      lowPrice: latest.low ?? null,
      volume: latest.volume ?? null,
      previousClose: previous?.close ?? null,
      previousVolume: previous?.volume ?? null,
      changePct: resolveChangePct(latest.close, latest, previous),
      currency: 'USD',
      asOf: latest.date,
      marketStatus: null,
      exchange: 'US',
      source,
    },
    daily,
    // 미국 시장 지수(S&P 500·나스닥) — 카드가 sp500/nasdaq 키를 만나면
    // '오늘 시장 속에서는?' 행을 나스닥·S&P로 자동 전환한다.
    market: usIndices.market,
    sourceStatus: {
      daily: 'ok',
      stockBasic: 'ok',
      kospi: 'error',
      kosdaq: 'error',
    },
    sources: usIndices.ok ? [source, 'us-market-indicators'] : [source],
  }
}

function jsonError(status: number, code: string, message: string) {
  return NextResponse.json(
    {
      ok: false,
      error: { code, message },
    },
    { status },
  )
}

function jsonSuccess(body: BriefingSnapshotSuccessBody, cacheTtlMs: number) {
  return NextResponse.json(body, {
    headers: cacheTtlMs > 0
      ? { 'Cache-Control': `public, s-maxage=${Math.ceil(cacheTtlMs / 1000)}, stale-while-revalidate=30` }
      : undefined,
  })
}

export async function handleBriefingSnapshotRequest(request: NextRequest, options: BriefingSnapshotRequestOptions = {}) {
  // 가드는 캐시 조회·상류 호출보다 먼저 — 과다 요청은 캐시로도 못 받는다.
  if (isBriefingSnapshotRateLimited(resolveBriefingSnapshotClientKey(request), options.now?.() ?? Date.now())) {
    return jsonError(429, 'rate-limited', 'too many requests')
  }

  const code = normalizeKrCode(request.nextUrl.searchParams.get('code'))
  const ticker = normalizeUsTicker(request.nextUrl.searchParams.get('ticker'))
  const market = request.nextUrl.searchParams.get('market')
  const useUsTicker = !code && Boolean(ticker) && isUsMarket(market)
  if (!code && !useUsTicker) {
    return jsonError(400, 'invalid-target', 'code must be a 6 digit KR stock code or ticker+market=US must be provided')
  }

  const fetcher = options.fetcher ?? fetch
  const timeoutMs = getBriefingSnapshotTimeoutMs(options)
  const cacheTtlMs = getBriefingSnapshotCacheTtlMs(options)
  const now = options.now?.() ?? Date.now()
  const averagePriceParam = Number(request.nextUrl.searchParams.get('averagePrice'))
  const averagePrice = Number.isFinite(averagePriceParam) && averagePriceParam > 0 ? averagePriceParam : null
  const cacheKey = code ? `KR:${code}:${averagePrice ?? '-'}` : `US:${ticker}`

  const cached = cacheTtlMs > 0 ? briefingSnapshotCache.get(cacheKey) : undefined
  if (cached && cached.expiresAt > now) {
    return jsonSuccess(cached.body, cacheTtlMs)
  }

  try {
    let inflight = briefingSnapshotInflight.get(cacheKey)
    if (!inflight) {
      inflight = (code
        ? buildBriefingSnapshotData(code, { fetcher, timeoutMs, cacheTtlMs, now: options.now, averagePrice })
        : buildUsBriefingSnapshotData(ticker!, { fetcher, timeoutMs, cacheTtlMs, now: options.now })
      )
        .then((data) => ({ ok: true as const, data }))
        .finally(() => {
          briefingSnapshotInflight.delete(cacheKey)
        })
      briefingSnapshotInflight.set(cacheKey, inflight)
    }

    const body = await inflight
    if (request.signal.aborted) {
      return jsonError(499, 'client-abort', 'request aborted')
    }

    if (cacheTtlMs > 0) {
      briefingSnapshotCache.set(cacheKey, { expiresAt: now + cacheTtlMs, body })
    }

    return jsonSuccess(body, cacheTtlMs)
  } catch (error) {
    if (request.signal.aborted) {
      return jsonError(499, 'client-abort', 'request aborted')
    }

    if (error instanceof BriefingSnapshotTimeoutError) {
      return jsonError(504, 'upstream-timeout', 'briefing snapshot upstream timed out')
    }

    return jsonError(502, 'upstream-error', 'briefing snapshot failed')
  }
}

export async function GET(request: NextRequest) {
  return handleBriefingSnapshotRequest(request)
}
