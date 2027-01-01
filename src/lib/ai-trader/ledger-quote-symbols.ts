/**
 * 원장 페이지의 시세 대상 종목 목록 — 지난 방문 것을 기억해 원장(1MB)과 병렬로 시세를 받게 한다.
 *
 * 왜: 미리보기 카드 수익률은 현재가 응답 뒤에야 그려지는데, 종목 목록은 원장 응답에서 나오니 두 요청이
 * 순차로 이어졌다(원장 ~1s + 시세 수 초). 보유 종목은 하루 1회 턴으로만 바뀌므로 지난 목록은 거의 항상
 * 맞다 — 마운트에서 바로 시세를 시작하고, 원장이 도착하면 실제 목록으로 맞춘다(다를 때만 다시 받는다).
 * 어긋난 목록의 최악 결과는 안 보유 종목의 시세를 몇 개 더 받는 것뿐이다(서버 캐시가 흡수).
 */

const STORAGE_KEY = 'jaroo.aiTraderLedger.quoteSymbols.v1'
/** 방어 상한 — 저장소가 오염됐을 때 수백 개 요청을 막는다 */
const MAX_SYMBOLS = 300
const SYMBOL_PATTERN = /^[0-9A-Za-z.\-]{1,16}$/

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>

type TraderWithPositions = { positions?: Array<{ symbol: string }> | null }

/** 트레이더 전체 보유 종목의 합집합 — 정렬된 중복 없는 목록(집합 비교·캐시 키 안정화) */
export function collectLedgerQuoteSymbols(traders: readonly TraderWithPositions[]): string[] {
  const symbols = new Set<string>()
  for (const trader of traders) {
    for (const position of trader.positions ?? []) {
      const symbol = String(position?.symbol ?? '').trim()
      if (symbol) symbols.add(symbol)
    }
  }
  return [...symbols].sort()
}

export function isSameSymbolSet(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  const set = new Set(a)
  for (const symbol of b) if (!set.has(symbol)) return false
  return true
}

function defaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage
  } catch {
    return null // 접근 자체가 막힌 브라우저(사생활 보호 모드 등)
  }
}

export function readCachedLedgerQuoteSymbols(storage: StorageLike | null = defaultStorage()): string[] {
  if (!storage) return []
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && SYMBOL_PATTERN.test(item)).slice(0, MAX_SYMBOLS)
  } catch {
    return []
  }
}

export function writeCachedLedgerQuoteSymbols(symbols: readonly string[], storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(symbols.slice(0, MAX_SYMBOLS)))
  } catch {
    // 할당량 초과·사생활 보호 모드 — 캐시는 최적화일 뿐이라 조용히 넘어간다
  }
}
