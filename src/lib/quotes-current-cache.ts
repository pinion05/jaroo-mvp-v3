import { isKrRegularMarketWindow } from '@/lib/kr-market-hours'

/**
 * /api/quotes/current 서버 캐시 — 네이버 현재가(코드당 1 요청)를 사용자·폴맅 요청마다 다시 치지 않는다.
 *
 * 왜: AI 트레이더 원장 페이지의 11인 미리보기 카드 수익률은 현재가 응답 뒤에야 그려지는데, 그 응답은
 * 보유 108종목을 코드당 1 요청으로 받아 prod 에서 7.5초 걸렸다(2026-12-29 실측). 크롤러 동시성을 올리는
 * 것(왕복 라운드 절감)과 함께 서버에서 짧게 캐시하면 (1) 같은 종목 묶음의 동시 요청이 upstream 한 번으로
 * 합쳐지고 (2) 장중 15초 폴링·여러 사용자·재방문이 캐시 안에서는 즉시 응답한다.
 *
 * 정책:
 *  - 키 = 정규화한 쿼리(codes/tickers 는 정렬·중복 제거, 나머지 파라미터는 정렬) — 순서만 다른 요청이 같은 항목.
 *  - 신선(age < ttl): 캐시 응답. ttl 은 장중 10초(폴링 15초보다 짧아 갱신 주기가 보존된다) / 장 밖 60초(종가).
 *  - 만료: 기본은 upstream 을 기다린다 — 새로고침·폴링이 옛 값을 받지 않게. `stale=1` 로 옵트인한 요청만
 *    staleMax 안에서 옛 값을 즉시 받고 백그라운드로 갱신한다(SWR) — 첫 화면 전용.
 *  - 같은 키가 동시에 miss 면 upstream 호출 하나를 공유한다(in-flight dedup).
 *  - 200 응답만 캐시한다. 오류(502/504/499)는 캐시하지 않고 그대로 통과.
 *  - 항목 수 상한(LRU)으로 메모리를 묶는다.
 */

export type QuotesCurrentCacheEntry = {
  body: string
  contentType: string
  fetchedAt: number
}

export type QuotesCurrentCacheLookup =
  | { state: 'fresh'; entry: QuotesCurrentCacheEntry; age: number }
  | { state: 'expired'; entry: QuotesCurrentCacheEntry; age: number }
  | { state: 'miss' }

/** upstream 호출 결과 — 캐시할 항목이면 entry, 아니면(오류·중단) 그대로 돌려줄 response */
export type QuotesCurrentCacheLoad<T> =
  | { kind: 'entry'; entry: QuotesCurrentCacheEntry }
  | { kind: 'passthrough'; result: T }

export type QuotesCurrentCacheOptions = {
  openTtlMs?: number
  closedTtlMs?: number
  staleMaxMs?: number
  maxEntries?: number
  now?: () => number
  isMarketOpen?: (now: Date) => boolean
}

export const QUOTES_CURRENT_CACHE_OPEN_TTL_MS = 10_000
export const QUOTES_CURRENT_CACHE_CLOSED_TTL_MS = 60_000
export const QUOTES_CURRENT_CACHE_STALE_MAX_MS = 5 * 60_000
export const QUOTES_CURRENT_CACHE_MAX_ENTRIES = 64

function normalizeList(value: string, transform: (item: string) => string = (item) => item): string[] {
  const seen = new Set<string>()
  for (const rawItem of value.split(',')) {
    const item = transform(rawItem.trim())
    if (item) seen.add(item)
  }
  return [...seen].sort()
}

/** 요청 파라미터를 캐시 키로 정규화한다. codes/tickers 는 CSV 목록이라 순서·중복을 지운다. */
export function buildQuotesCurrentCacheKey(searchParams: URLSearchParams): string {
  const keys = [...new Set(searchParams.keys())].sort()
  return keys
    .map((key) => {
      const joined = searchParams.getAll(key).join(',')
      const values = key === 'tickers'
        ? normalizeList(joined, (item) => item.toUpperCase())
        : key === 'codes'
          ? normalizeList(joined)
          : joined.split(',').map((item) => item.trim()).filter(Boolean).sort()
      return `${key}=${values.join(',')}`
    })
    .join('&')
}

export class QuotesCurrentCache {
  readonly openTtlMs: number
  readonly closedTtlMs: number
  readonly staleMaxMs: number
  private readonly maxEntries: number
  private readonly clock: () => number
  private readonly isMarketOpen: (now: Date) => boolean
  private readonly entries = new Map<string, QuotesCurrentCacheEntry>()
  private readonly inflight = new Map<string, Promise<QuotesCurrentCacheLoad<unknown>>>()

  constructor(options: QuotesCurrentCacheOptions = {}) {
    this.openTtlMs = options.openTtlMs ?? QUOTES_CURRENT_CACHE_OPEN_TTL_MS
    this.closedTtlMs = options.closedTtlMs ?? QUOTES_CURRENT_CACHE_CLOSED_TTL_MS
    this.staleMaxMs = options.staleMaxMs ?? QUOTES_CURRENT_CACHE_STALE_MAX_MS
    this.maxEntries = options.maxEntries ?? QUOTES_CURRENT_CACHE_MAX_ENTRIES
    this.clock = options.now ?? (() => Date.now())
    this.isMarketOpen = options.isMarketOpen ?? ((now) => isKrRegularMarketWindow(now))
  }

  get size(): number {
    return this.entries.size
  }

  /** 캐시 시계 — 항목의 fetchedAt 도 이 시계로 찍어야 나이 계산이 어긋나지 않는다 */
  now(): number {
    return this.clock()
  }

  /** 지금 시각의 캐시 수명 — 장중은 짧게(실시간), 장 밖은 종가가 고정이니 길게 */
  ttlMs(now = this.now()): number {
    return this.isMarketOpen(new Date(now)) ? this.openTtlMs : this.closedTtlMs
  }

  lookup(key: string): QuotesCurrentCacheLookup {
    const entry = this.entries.get(key)
    if (!entry) return { state: 'miss' }
    // 접근한 항목을 뒤로 보낸다 — Map 은 삽입 순서라 앞쪽이 가장 오래된 것이다
    this.entries.delete(key)
    this.entries.set(key, entry)
    const age = this.now() - entry.fetchedAt
    return age < this.ttlMs() ? { state: 'fresh', entry, age } : { state: 'expired', entry, age }
  }

  set(key: string, entry: QuotesCurrentCacheEntry): void {
    this.entries.delete(key)
    this.entries.set(key, entry)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value
      if (oldest === undefined) break
      this.entries.delete(oldest)
    }
  }

  /**
   * 키에 대해 로더를 한 번만 돌린다 — 동시 호출은 같은 프로미스를 받는다. entry 결과만 캐시에 남긴다.
   * 첫 호출의 upstream 은 그 호출의 시그널에 묶이므로, 중단(499 passthrough)은 참여자가 각자 판단한다.
   */
  load<T>(key: string, loader: () => Promise<QuotesCurrentCacheLoad<T>>): Promise<QuotesCurrentCacheLoad<T>> {
    const existing = this.inflight.get(key)
    if (existing) return existing as Promise<QuotesCurrentCacheLoad<T>>

    const created = (async () => {
      try {
        const result = await loader()
        if (result.kind === 'entry') this.set(key, result.entry)
        return result
      } finally {
        this.inflight.delete(key)
      }
    })()
    this.inflight.set(key, created as Promise<QuotesCurrentCacheLoad<unknown>>)
    return created
  }

  /** 백그라운드 갱신(SWR) — 어느 요청에도 기다려지지 않는다. 실패는 기존 항목을 그대로 둔다 */
  revalidate<T>(key: string, loader: () => Promise<QuotesCurrentCacheLoad<T>>): void {
    void this.load(key, loader).catch(() => undefined)
  }
}
