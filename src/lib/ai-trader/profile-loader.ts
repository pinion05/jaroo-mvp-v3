// AI 트레이더 개인 페이지 — 원장·시세 적재(브라우저). 목록 페이지(/ai-trader/ledger)와 같은 소스를 쓴다:
//   /api/ai-trader/ledger  → traders[](계좌·보유·판단 로그·오늘의 한마디)   /api/quotes/current → 현재가
import type { LedgerTrader, QuoteMap } from './profile-types'

export type LedgerResult = { traders: LedgerTrader[]; generatedAt: string }
export type QuoteResult = { quotes: QuoteMap; asOf: string | null }

const QUOTES_FETCH_TIMEOUT_MS = 12000

type CurrentQuote = { code?: string | null; price?: number | null; asOf?: string | null; status?: string | null }

export async function fetchLedgerTraders(signal?: AbortSignal): Promise<LedgerResult> {
  const res = await fetch('/api/ai-trader/ledger', { cache: 'no-store', signal })
  const body = await res.json()
  if (!res.ok || body?.ok === false) {
    throw new Error(body?.error?.message ?? `HTTP ${res.status}`)
  }
  const traders = (body.data?.traders ?? []) as LedgerTrader[]
  if (!Array.isArray(traders)) throw new Error('원장 응답에 traders 배열 없음')
  return { traders, generatedAt: String(body.data?.generatedAt ?? '') }
}

/** 현재가 — status 가 'ok' 인 항목만. 하나도 없으면 throw(목록 페이지와 같은 취급). */
export async function fetchQuoteMap(codes: string[], signal?: AbortSignal): Promise<QuoteResult> {
  const list = [...new Set(codes.filter(Boolean))]
  if (list.length === 0) return { quotes: {}, asOf: null }
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), QUOTES_FETCH_TIMEOUT_MS)
  signal?.addEventListener('abort', () => controller.abort(), { once: true })
  try {
    const res = await fetch(`/api/quotes/current?codes=${list.join(',')}`, { cache: 'no-store', signal: controller.signal })
    const body = await res.json()
    const items = (body?.data?.items ?? []) as CurrentQuote[]
    const ok = items.filter((item) => item.status === 'ok' && typeof item.price === 'number' && item.code)
    if (ok.length === 0) throw new Error('현재가 응답 없음')
    const asOfList = ok.map((item) => item.asOf ?? '').filter(Boolean).sort()
    // 기준 시각은 응답 중 가장 늦은 asOf — 장 마감 후에는 종가 시각이 그대로 보인다
    return { quotes: Object.fromEntries(ok.map((item) => [item.code as string, item])), asOf: asOfList[asOfList.length - 1] ?? null }
  } catch {
    if (signal?.aborted) return { quotes: {}, asOf: null }
    throw new Error('현재가 응답 없음')
  } finally {
    clearTimeout(timer)
  }
}

/** KST 기준 오늘 날짜(YYYY-MM-DD) — 클라이언트에서 데이터가 로드된 뒤에만 부른다(하이드레이션 불일치 방지) */
export function kstDateString(d: Date = new Date()): string {
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })
}
