'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { BookOpen, ChevronDown, CircleDollarSign, MessageCircle, RefreshCw } from 'lucide-react'

import { JarooShell } from '@/components/jaroo-shell'
import { PersonaRoster } from '@/components/ai-trader-persona-roster'
import { isPersonaSlug, traderProfilePath } from '@/lib/ai-trader/trader-profile-path'
import {
  collectLedgerQuoteSymbols,
  isSameSymbolSet,
  readCachedLedgerQuoteSymbols,
  writeCachedLedgerQuoteSymbols,
} from '@/lib/ai-trader/ledger-quote-symbols'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

/**
 * AI 트레이더 — 트레이더별 계좌(paper-trade)와 거래 판단 기록(ai-trader journal).
 * 공개 데모(2026-11-20 사용자 결정). 데이터는 /api/ai-trader/ledger가 서버에서 모은다.
 *
 * 가독성(2026-12-01): 앱 전체가 390px 폰 프레임 안에 렌더되므로(layout.tsx sm:max-w-[390px])
 * 뷰포트 중단점(md:) 대신 프레임 폭 전용 단일 레이아웃을 쓴다 — 다른 모든 페이지와 같은 관례.
 * 보조 텍스트 12px+, 본문 14px. 판단 기록은 처음 8건 + '더 보기'(내부 스크롤 없이 페이지 흐름대로).
 */

type Judgment = {
  logId?: string
  at?: string
  loopAt?: string
  decision?: 'buy' | 'sell' | 'hold'
  symbol?: string | null
  /** 종목명 — 원격 스냅샷(pop-os 동기화)이 채워준다. 없으면 코드만 표시 */
  symbolName?: string | null
  quantity?: number | null
  priceKrw?: number | null
  reasonCode?: string
  rationale?: string
  fact?: Record<string, unknown>
  /** 저널은 평면 필드로 반환 — 구버전 중첩 형태도 흡수 */
  orderId?: string | null
  orderStatus?: string | null
  errorMessage?: string | null
  order?: { orderId?: string | null; orderStatus?: string | null; errorMessage?: string | null }
}

type Position = {
  symbol: string
  name?: string | null
  quantity: number
  avgPriceKrw: number
  basisKrw?: number
}

type Account = {
  cashKrw: number
  initialCashKrw?: number
  positionCount?: number
  investedBasisKrw?: number
  realizedPnlTotalKrw?: number
  feeTotalKrw?: number
}

type Trader = {
  slug: string
  displayName: string
  temperament?: string | null
  narrativeGoal?: string | null
  principles?: string[]
  /** 초기 자금 — 총수익률 분모 */
  initialCashKrw?: number | null
  accountId?: string | null
  account?: Account | null
  positions?: Position[]
  judgments?: Judgment[]
  /** 캐릭터 상태 메시지 — 실행 환경이 하루 1회 생성해 원장 스냅샷에 실린다(유저별 LLM 호출 없음) */
  statusMessage?: { text?: string | null; at?: string | null; fallback?: boolean | null } | null
}

type LedgerPayload = { traders: Trader[]; generatedAt: string }

/** 접힌 상태로 보여주는 하루(일기 단락) 수 — 나머지는 '이전 기록 더 보기' */
const JUDGMENT_PREVIEW = 8

/** 판단 로그를 KST 날짜별로 묶는다 — 일기 단락. 키는 '2026-11-30' 형태(내림차순 정렬). */
const kstDateOf = (j: Judgment): string =>
  (j.at ?? j.loopAt ?? '')
    ? new Date((j.at ?? j.loopAt) as string).toLocaleDateString('en-CA', { timeZone: 'Asia/Seoul' })
    : ''

type DayGroup = {
  date: string
  weekday: string
  items: Array<{ judgment: Judgment; index: number }>
  filledBuys: number
  filledSells: number
  holds: number
  failed: number
}

function groupJudgmentsByDay(judgments: Judgment[]): DayGroup[] {
  const byDate = new Map<string, DayGroup>()
  for (const [index, judgment] of judgments.entries()) {
    const date = kstDateOf(judgment)
    if (!date) continue
    let group = byDate.get(date)
    if (!group) {
      const weekday = new Date(`${date}T12:00:00+09:00`).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul', weekday: 'long' })
      group = { date, weekday, items: [], filledBuys: 0, filledSells: 0, holds: 0, failed: 0 }
      byDate.set(date, group)
    }
    group.items.push({ judgment, index })
    const ord = orderOf(judgment)
    if (judgment.decision === 'hold') group.holds += 1
    else if (ord.orderStatus === 'filled') {
      if (judgment.decision === 'buy') group.filledBuys += 1
      else group.filledSells += 1
    } else group.failed += 1
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? 1 : -1))
}

/** 하루 요약줄 — 펼쳤을 때 보이는 매매 건수 (접힌 헤더에는 나오지 않는다) */
function daySummaryLine(group: DayGroup): string {
  const parts: string[] = []
  if (group.filledBuys > 0) parts.push(`매수 ${group.filledBuys}`)
  if (group.filledSells > 0) parts.push(`매도 ${group.filledSells}`)
  if (group.holds > 0) parts.push(`관망 ${group.holds}`)
  if (group.failed > 0) parts.push(`미체결 ${group.failed}`)
  return parts.length > 0 ? parts.join(' · ') : '기록 없음'
}

/** 하루 대표 서사(접힌 일기 문장) — 체결 건 우선, 없으면 첫 판단 서사 */
function dayHeadlineRationale(group: DayGroup): string | null {
  const filled = group.items.find(({ judgment }) => orderOf(judgment).orderStatus === 'filled' && judgment.rationale)
  const first = group.items.find(({ judgment }) => judgment.rationale)
  return (filled ?? first)?.judgment.rationale ?? null
}

// ---------------------------------------------------------------- 현재가 기반 평가손익
// 시세는 홈 화면과 같은 프록시(/api/quotes/current → crawler → 네이버 금융)를 쓴다.
// 장중(평일 09:00~15:30 KST)엔 15초마다 자동 갱신, 장 밖에는 종가를 1회만 조회한다.
// 원장 스냅샷은 하루 1회 동기화되지만 평가손익은 보유 수량×평단(스냅샷) × 현재가(실시간)라서 프론트에서 바로 계산된다.
//
// 수익률 첫 로드(2026-12-29): 보유 108종목 시세가 prod 에서 7.5초 걸렸고 그 전에 원장(1MB)까지 순차로
// 기다렸다. (1) 종목 목록은 지난 방문 것을 localStorage 에서 먼저 꺼내 원장과 병렬로 시세를 시작하고,
// (2) 첫 요청은 ?stale=1 로 서버 캐시의 옛 값(≤5분)을 즉시 받아 뒤에서 갱신한다 — 폴링·새로고침은 옛 값을 쓰지 않는다.

type CurrentQuote = { code?: string | null; price?: number | null; asOf?: string | null; status?: string | null }
type QuoteMap = Record<string, CurrentQuote>

const QUOTES_POLL_MS = 15_000
const QUOTES_FETCH_TIMEOUT_MS = 12_000
/** 장중인데 시세가 이보다 오래됐으면 '지연'으로 표시한다 (휴장·소스 장애) */
const QUOTE_STALE_MS = 5 * 60_000

const kstParts = (date: Date) =>
  Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Seoul',
      weekday: 'short',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
      .formatToParts(date)
      .map((part) => [part.type, part.value]),
  )

function isKrxMarketOpen(now = new Date()): boolean {
  const parts = kstParts(now)
  if (parts.weekday === 'Sat' || parts.weekday === 'Sun') return false
  const hour = Number(parts.hour) % 24
  const minutes = hour * 60 + Number(parts.minute)
  return minutes >= 9 * 60 && minutes <= 15 * 60 + 30
}

const clockKst = (iso: string, withSeconds = true) => {
  const parts = kstParts(new Date(iso))
  const time = `${parts.hour}:${parts.minute}${withSeconds ? `:${parts.second}` : ''}`
  return withSeconds ? time : `${parts.month}. ${parts.day}. ${time}`
}

/** 평가액·평가손익 — 시세가 없는 종목은 평단가로 대체하고 그 수를 알린다(손익 0으로 계산). */
function evaluatePositions(positions: Position[], quotes: QuoteMap) {
  const acc = { valueKrw: 0, basisKrw: 0, missingQuotes: 0 }
  for (const p of positions) {
    const price = quotes[p.symbol]?.price
    const current = typeof price === 'number' && price > 0 ? price : null
    if (current === null) acc.missingQuotes += 1
    acc.valueKrw += p.quantity * (current ?? p.avgPriceKrw)
    acc.basisKrw += p.quantity * p.avgPriceKrw
  }
  return { ...acc, unrealizedKrw: acc.valueKrw - acc.basisKrw }
}

const signedWon = (n: number) => `${n >= 0 ? '+' : '-'}${won(Math.abs(n))}`
const signedPct = (ratio: number | null) => (ratio == null ? '' : `${ratio >= 0 ? '+' : '-'}${(Math.abs(ratio) * 100).toFixed(2)}%`)
const pnlTone = (n: number) =>
  n > 0 ? 'text-[color:var(--jaroo-profit)]' : n < 0 ? 'text-[color:var(--jaroo-loss)]' : 'text-[#0F1419]'

/** 계좌 블록 머리의 시세 상태 — 실시간 / 종가 / 지연 / 불가 */
function QuoteStatus({ asOf, loadedAt, failed, hasPositions }: { asOf: string | null; loadedAt: number | null; failed: boolean; hasPositions: boolean }) {
  if (!hasPositions) return null
  if (failed) {
    return <span className="text-[12px] font-semibold text-[#854F0B]">시세 불가</span>
  }
  if (!asOf || loadedAt === null) {
    return <span className="text-[12px] text-[#6E7D91]">현재가 불러오는 중…</span>
  }
  const stale = loadedAt - new Date(asOf).getTime() > QUOTE_STALE_MS
  const live = isKrxMarketOpen(new Date(loadedAt)) && !stale
  return (
    <span className="flex items-center gap-1.5 text-[12px] font-semibold text-[#6E7D91]">
      <span className={cn('size-1.5 rounded-full', live ? 'bg-[#15803D]' : 'bg-[#B4BCC8]')} />
      {live ? (
        <>실시간 · <span className="tabular-nums">{clockKst(asOf)}</span></>
      ) : stale ? (
        <>시세 지연 · <span className="tabular-nums">{clockKst(asOf, false)}</span></>
      ) : (
        <>
          종가 · <span className="tabular-nums">{clockKst(asOf, false)}</span>
        </>
      )}
    </span>
  )
}

const won = (n?: number | null) =>
  n == null ? '–' : `${Math.round(n).toLocaleString('ko-KR')}원`
const atKst = (j?: { at?: string; loopAt?: string }) =>
  j?.at || j?.loopAt
    ? new Date((j?.at ?? j?.loopAt) as string).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
    : ''
const orderOf = (j: Judgment) => ({
  orderId: j.orderId ?? j.order?.orderId ?? null,
  orderStatus: j.orderStatus ?? j.order?.orderStatus ?? null,
  errorMessage: j.errorMessage ?? j.order?.errorMessage ?? null,
})

const decisionTone: Record<string, { label: string; cls: string }> = {
  buy: { label: '매수', cls: 'bg-[#FDECEC] text-[#C03636]' },
  sell: { label: '매도', cls: 'bg-[#E7F0FA] text-[#2563EB]' },
  hold: { label: '관망', cls: 'bg-[#F1F3F5] text-[#5A6473]' },
}

function DecisionBadge({ decision }: { decision?: string }) {
  const tone = decisionTone[decision ?? ''] ?? { label: decision ?? '?', cls: 'bg-[#F1F3F5] text-[#5A6473]' }
  return <span className={cn('rounded-[6px] px-2 py-0.5 text-[12px] font-bold', tone.cls)}>{tone.label}</span>
}

/** 원장 오류 코드 → 사람이 읽는 이유. 원문은 title 로만 남긴다(공개 페이지에 URL·JSON 노출 방지). */
const ORDER_ERROR_LABELS: Array<[RegExp, string]> = [
  [/unaffordable/i, '주문 금액·잔고로는 1주도 살 수 없었어요'],
  [/insufficient_cash/i, '현금이 부족했어요'],
  [/insufficient_ratio_quantity|insufficient_quantity|not_found/i, '판 수량·보유 수량이 맞지 않았어요'],
  [/invalid_/i, '주문 내용이 규칙에 맞지 않았어요'],
]
const orderErrorLabel = (message: string): string =>
  (ORDER_ERROR_LABELS.find(([pattern]) => pattern.test(message))?.[1]) ?? '주문이 거절됐어요'

/** 체결 상태 — 매수·매도에만 의미가 있다(관망은 주문이 없으므로 'skipped'여도 표시하지 않는다) */
function OrderStatus({ decision, orderStatus, errorMessage }: { decision?: string; orderStatus: string | null; errorMessage: string | null }) {
  if (!orderStatus || decision === 'hold') return null
  const filled = orderStatus === 'placed' || orderStatus === 'filled'
  const failed = orderStatus === 'failed'
  const label = filled ? '체결 완료' : failed ? '체결 실패' : '미체결'
  const cls = filled ? 'bg-[#E8F7EE] text-[#15803D]' : failed ? 'bg-[#FDECEC] text-[#C03636]' : 'bg-[#FAEEDA] text-[#854F0B]'
  return (
    <span className={cn('rounded-[5px] px-1.5 py-0.5 text-[12px] font-semibold', cls)} title={errorMessage ?? undefined}>
      {label}
    </span>
  )
}

export default function AiTraderLedgerPage() {
  const router = useRouter()
  const [data, setData] = useState<LedgerPayload | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // 홈 보유 종목 배지의 딥링크(?trader=<slug>) — 그 트레이더의 거래 일지를 펼치고 섹션으로 스크롤한다.
  const focusedTraderRef = useRef<string | null>(null)
  // 인격 에이전트(11인)는 이 목록에 섹션이 없다 — 원장 로드와 무관하게 첫 마운트에서 개인 페이지로 보낸다(#408).
  // 데모 캐릭터(chart-cok 등)는 아래 effect 가 목록 안 섹션으로 처리한다.
  useEffect(() => {
    const slug = new URLSearchParams(window.location.search).get('trader')
    if (!slug || !isPersonaSlug(slug)) return
    router.replace(traderProfilePath(slug))
  }, [router])
  useEffect(() => {
    if (!data || focusedTraderRef.current) return
    const slug = new URLSearchParams(window.location.search).get('trader')
    if (!slug) return
    // 인격 에이전트는 위 effect 가 개인 페이지로 보낸다 — 이 목록에는 펼칠 섹션이 없다
    if (isPersonaSlug(slug)) return
    if (!data.traders.some((t) => t.slug === slug)) return
    focusedTraderRef.current = slug
    setExpanded((prev) => ({ ...prev, [slug]: true }))
    document.getElementById(`trader-${slug}`)?.scrollIntoView({ block: 'start' })
  }, [data])
  // 날짜별 일기 단락 — 데이터가 로드될 때마다 한 번 묶는다(렌더마다 재계산하지 않게 useMemo)
  const dayGroupsBySlug = useMemo(() => {
    const map: Record<string, DayGroup[]> = {}
    for (const trader of data?.traders ?? []) {
      map[trader.slug] = groupJudgmentsByDay(trader.judgments ?? [])
    }
    return map
  }, [data])

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch('/api/ai-trader/ledger', { cache: 'no-store' })
      const body = await res.json()
      if (!res.ok || body?.ok === false) {
        setError(body?.error?.message ?? `HTTP ${res.status}`)
        setData(null)
      } else {
        setData(body.data)
      }
    } catch (e) {
      setError(String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // ---------------------------------------------------------------- 현재가 조회 (평가손익용)
  const [quotes, setQuotes] = useState<QuoteMap>({})
  const [quotesAsOf, setQuotesAsOf] = useState<string | null>(null)
  const [quotesLoadedAt, setQuotesLoadedAt] = useState<number | null>(null)
  const [quotesFailed, setQuotesFailed] = useState(false)

  // 원장 기준 실제 종목 집합(정렬) — 원장이 도착한 뒤에만 채운다
  const ledgerQuoteSymbols = useMemo(() => collectLedgerQuoteSymbols(data?.traders ?? []), [data])
  // 시세 요청 대상 — 마운트에서는 지난 방문 목록, 원장 도착 뒤에는 실제 집합
  const [quoteSymbols, setQuoteSymbols] = useState<string[]>([])
  useEffect(() => {
    const cached = readCachedLedgerQuoteSymbols()
    if (cached.length > 0) setQuoteSymbols(cached)
  }, [])
  useEffect(() => {
    if (!data) return
    writeCachedLedgerQuoteSymbols(ledgerQuoteSymbols)
    // 같은 집합이면 진행 중인 요청을 끊지 않는다(effect 의존성 바뀜 방지)
    setQuoteSymbols((prev) => (isSameSymbolSet(prev, ledgerQuoteSymbols) ? prev : ledgerQuoteSymbols))
  }, [data, ledgerQuoteSymbols])

  const loadQuotes = useCallback(
    async (signal?: AbortSignal, allowStale = false) => {
      if (quoteSymbols.length === 0) return
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), QUOTES_FETCH_TIMEOUT_MS)
      signal?.addEventListener('abort', () => controller.abort(), { once: true })
      try {
        const res = await fetch(`/api/quotes/current?codes=${quoteSymbols.join(',')}${allowStale ? '&stale=1' : ''}`, {
          cache: 'no-store',
          signal: controller.signal,
        })
        const body = await res.json()
        const items = (body?.data?.items ?? []) as CurrentQuote[]
        const ok = items.filter((item) => item.status === 'ok' && typeof item.price === 'number' && item.code)
        if (ok.length === 0) throw new Error('현재가 응답 없음')
        setQuotes(Object.fromEntries(ok.map((item) => [item.code as string, item])))
        // 기준 시각은 응답 중 가장 늦은 asOf — 장 마감 후에는 종가 시각이 그대로 보인다
        const asOfList = ok.map((item) => item.asOf ?? '').filter(Boolean).sort()
        setQuotesAsOf(asOfList[asOfList.length - 1] ?? null)
        setQuotesLoadedAt(Date.now())
        setQuotesFailed(false)
      } catch {
        if (!signal?.aborted) setQuotesFailed(true)
      } finally {
        clearTimeout(timer)
      }
    },
    [quoteSymbols],
  )

  useEffect(() => {
    if (quoteSymbols.length === 0) return
    const controller = new AbortController()
    void loadQuotes(controller.signal, true) // 첫 요청 — 서버 캐시의 옛 값을 즉시 받아도 된다
    if (!isKrxMarketOpen()) return () => controller.abort() // 장 밖: 종가 1회만
    const timer = setInterval(() => {
      if (!isKrxMarketOpen()) {
        clearInterval(timer) // 15:30 장 마감 — 마지막 종가를 한 번 더 받고 멈춘다
        void loadQuotes(controller.signal)
        return
      }
      if (document.visibilityState === 'visible') void loadQuotes(controller.signal)
    }, QUOTES_POLL_MS)
    return () => {
      controller.abort()
      clearInterval(timer)
    }
  }, [quoteSymbols, loadQuotes])

  const quotesReady = quotesLoadedAt !== null
  const hasPositions = quoteSymbols.length > 0

  const basisLabel = data ? atKst({ at: data.generatedAt }) : ''

  return (
    <JarooShell
      title={
        <span className='flex items-center gap-1.5'>
          <CircleDollarSign className='size-4' /> AI 트레이더
        </span>
      }
      // 셸 부제목은 한 줄 truncate 라 길면 짤린다 — 기준 시각만 싣고 설명은 본문 캡션으로.
      subtitle={basisLabel ? `모의투자 원장 · ${basisLabel} 기준` : '모의투자 원장'}
      backHref='/home'
      action={
        <button
          type='button'
          onClick={() => {
            void load()
            void loadQuotes()
          }}
          className='flex items-center gap-1.5 rounded-full border border-[#D5D8DD] bg-white px-3.5 py-1.5 text-[13px] font-semibold text-[#0F1419] transition-colors hover:bg-[#F0F1F3]'
        >
          <RefreshCw className={cn('size-3.5', loading && 'animate-spin')} /> 새로고침
        </button>
      }
    >
      <div className='mx-auto max-w-5xl'>
        <p className='mb-4 text-[12.5px] leading-5 text-[#6E7D91]'>
          판단은 캐릭터(LLM), 숫자는 원장이 진실입니다. 가상 자금으로 하는 모의투자 기록이에요 — 11인은 각각 1,000만원 계좌로 시작해요.
          <br />
          평가손익은 보유 종목의 현재가 기준이에요 — 장중에는 실시간, 장 마감 후에는 종가로 계산합니다.
        </p>

        {error ? (
          <div className="rounded-[14px] border border-[#E8EAEE] bg-white p-6 text-[14px] leading-6 text-[#5A6473]">
            <p className="font-bold text-[#0F1419]">원장 서비스에 닿지 않습니다</p>
            <p className="mt-1 [overflow-wrap:anywhere]">{error}</p>
            <p className="mt-2 text-[13px] text-[#6E7D91]">
              ai-trader(:3042)·paper-trade(:3041) 기동 후 새로고침하세요. 턴이 한 번도 돌지 않았다면 계좌만 있고 기록은 비어 있습니다.
            </p>
          </div>
        ) : null}

        {data && data.traders.length === 0 ? (
          <div className="rounded-[14px] border border-[#E8EAEE] bg-white p-6 text-[14px] text-[#5A6473]">
            등록된 트레이더가 없습니다 (ai-trader 레지스트리 비어 있음).
          </div>
        ) : null}

        {data ? <PersonaRoster traders={data.traders} quotes={quotes} valued={quotesReady || quotesFailed} /> : null}

        {/* 데모 캐릭터(소스 1개 = 캐릭터 1개) 목록 — 인격 에이전트는 위 요약 카드에서 개인 페이지로(#408) */}
        <div className="space-y-5">
          {(data?.traders ?? []).filter((t) => !isPersonaSlug(t.slug)).map((t) => {
            const a = t.account
            const judgments = t.judgments ?? []
            const isExpanded = Boolean(expanded[t.slug])
            const dayGroups = dayGroupsBySlug[t.slug] ?? []
            const visibleDayCount = isExpanded ? dayGroups.length : Math.min(dayGroups.length, JUDGMENT_PREVIEW)
            const visibleJudgments = isExpanded
              ? judgments.length
              : dayGroups.slice(0, visibleDayCount).reduce((sum, g) => sum + g.items.length, 0)
            const hiddenCount = judgments.length - visibleJudgments
            // 현재가 기반 평가 — 시세가 아직 없으면 평단가로 계산(로딩 중엔 '…')
            const valuation = evaluatePositions(t.positions ?? [], quotes)
            const equityKrw = a ? a.cashKrw + valuation.valueKrw : null
            const totalReturn = equityKrw != null && t.initialCashKrw ? equityKrw / t.initialCashKrw - 1 : null
            const unrealizedPct = valuation.basisKrw > 0 ? valuation.unrealizedKrw / valuation.basisKrw : null
            return (
              <section key={t.slug} id={`trader-${t.slug}`} className="overflow-hidden rounded-[16px] border border-[#E8EAEE] bg-white">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-4">
                  <h2 className="text-[17px] font-bold text-[#0F1419]">{t.displayName}</h2>
                  {t.temperament ? <Badge variant="secondary">{t.temperament}</Badge> : null}
                  <span className="ml-auto font-mono text-[12px] text-[#6E7D91]">{t.slug}</span>
                  {t.narrativeGoal ? (
                    <span className="w-full text-[12.5px] leading-5 text-[#6E7D91]">목표: {t.narrativeGoal}</span>
                  ) : null}
                </div>

                {t.statusMessage?.text ? (
                  <div className="flex items-start gap-2 border-b border-[#EFF1F4] bg-[#F7F9FC] px-4 py-3">
                    <MessageCircle className="mt-0.5 size-4 shrink-0 text-[#185FA5]" />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13.5px] leading-[1.6] text-[#0F1419]">{t.statusMessage.text}</p>
                      <p className="mt-1 text-[12px] text-[#6E7D91]">
                        {t.statusMessage.at ? `${atKst({ at: t.statusMessage.at })} · ` : ''}최근 거래·실적 기준
                      </p>
                    </div>
                  </div>
                ) : null}

                <div className="space-y-5 px-4 py-4">
                  <div>
                    <div className="mb-2 flex items-baseline justify-between gap-2">
                      <p className="text-[12px] font-bold tracking-wide text-[#6E7D91]">계좌 (모의투자)</p>
                      <QuoteStatus asOf={quotesAsOf} loadedAt={quotesLoadedAt} failed={quotesFailed} hasPositions={hasPositions} />
                    </div>
                    {a ? (
                      <div className="space-y-1.5 text-[14px]">
                        <Row
                          label="총자산"
                          value={
                            <span className="text-[15px]">
                              {quotesReady || quotesFailed ? won(equityKrw) : '…'}
                              {totalReturn != null ? (
                                <span className={cn('ml-1.5 text-[12.5px]', pnlTone(totalReturn))}>{signedPct(totalReturn)}</span>
                              ) : null}
                            </span>
                          }
                        />
                        <Row
                          label="평가손익"
                          value={
                            quotesReady || quotesFailed ? (
                              <span className={pnlTone(valuation.unrealizedKrw)}>
                                {signedWon(valuation.unrealizedKrw)}
                                {unrealizedPct != null ? <span className="ml-1.5 text-[12.5px]">{signedPct(unrealizedPct)}</span> : null}
                              </span>
                            ) : (
                              '…'
                            )
                          }
                        />
                        <Row
                          label="실현 손익"
                          value={<span className={pnlTone(a.realizedPnlTotalKrw ?? 0)}>{won(a.realizedPnlTotalKrw ?? 0)}</span>}
                        />
                        <Row label="현금" value={won(a.cashKrw)} />
                        <Row label="투자 원금" value={won(a.investedBasisKrw ?? 0)} />
                        <Row label="수수료 누적" value={won(a.feeTotalKrw ?? 0)} />
                      </div>
                    ) : (
                      <p className="text-[13px] text-[#6E7D91]">계좌 없음 — 첫 턴을 돌면 만들어집니다.</p>
                    )}
                    {(t.positions ?? []).length > 0 ? (
                      <div className="mt-4 space-y-1.5">
                        <p className="text-[12px] font-bold tracking-wide text-[#6E7D91]">보유 종목</p>
                        {(t.positions ?? []).map((p) => {
                          const price = quotes[p.symbol]?.price
                          const current = typeof price === 'number' && price > 0 ? price : null
                          const pnl = current != null ? (current - p.avgPriceKrw) * p.quantity : null
                          const pct = current != null && p.avgPriceKrw > 0 ? current / p.avgPriceKrw - 1 : null
                          return (
                            <div
                              key={p.symbol}
                              className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-[8px] bg-[#F7F8FA] px-2.5 py-2 text-[13.5px]"
                            >
                              <span className="min-w-0 font-bold text-[#0F1419]">
                                {p.name ?? p.symbol}
                                <span className="ml-1.5 font-mono text-[12px] font-normal text-[#6E7D91]">{p.symbol}</span>
                              </span>
                              <span className="ml-auto whitespace-nowrap tabular-nums text-[#374151]">
                                {p.quantity}주 · 평단 {won(p.avgPriceKrw)}
                              </span>
                              {pnl != null ? (
                                <span className={cn('flex w-full flex-wrap items-baseline gap-x-1.5 text-[12.5px] tabular-nums', pnlTone(pnl))}>
                                  <span className="text-[#6E7D91]">현재 {won(current)}</span>
                                  <span>{signedPct(pct)}</span>
                                  <span className="text-[#374151]">({signedWon(pnl)})</span>
                                </span>
                              ) : quotesFailed ? (
                                <span className="w-full text-[12px] text-[#6E7D91]">현재가 확인 불가 · 평단 기준</span>
                              ) : null}
                            </div>
                          )
                        })}
                        {quotesReady && valuation.missingQuotes > 0 ? (
                          <p className="px-0.5 text-[12px] text-[#854F0B]">
                            {valuation.missingQuotes}종목 시세 지연 — 평단가로 계산했어요
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                  </div>

                  <div>
                    <p className="mb-2 flex flex-wrap items-center gap-x-1.5 text-[12px] font-bold tracking-wide text-[#6E7D91]">
                      <BookOpen className="size-3.5" /> 거래 일지 <span className="font-normal">(최근 {judgments.length}건)</span>
                    </p>
                    {judgments.length === 0 ? (
                      <p className="text-[13px] text-[#6E7D91]">아직 판단 기록이 없습니다 — 첫 턴을 돌리면 채워집니다.</p>
                    ) : (
                      <div className="space-y-3">
                        {dayGroups.slice(0, visibleDayCount).map((group) => {
                          const dayKey = `${t.slug}:${group.date}`
                          const dayOpen = Boolean(expanded[dayKey])
                          return (
                            <div key={group.date} className="overflow-hidden rounded-[12px] border border-[#EFF1F4]">
                              <button
                                type='button'
                                onClick={() => setExpanded((prev) => ({ ...prev, [dayKey]: !prev[dayKey] }))}
                                aria-expanded={dayOpen}
                                className='w-full bg-[#F7F9FC] px-3.5 py-3 text-left'
                              >
                                <span className="flex items-center gap-x-2">
                                  <span className="text-[14px] font-bold tabular-nums text-[#0F1419]">{group.date.slice(5).replace('-', '. ')}</span>
                                  <span className="text-[12.5px] text-[#6E7D91]">{group.weekday}</span>
                                  <span className="ml-auto flex items-center gap-1 text-[12.5px] font-semibold text-[#185FA5]">
                                    {dayOpen ? '접기' : '자세히 보기'}
                                    <ChevronDown className={cn('size-4 transition-transform', dayOpen && 'rotate-180')} />
                                  </span>
                                </span>
                                {/* 간단 일기 — 하루 대표 서사 한 줄. 매매 건수는 펼쳤을 때만 나온다. */}
                                {dayHeadlineRationale(group) ? (
                                  <span className="mt-1.5 block text-[13px] leading-[1.55] text-[#374151] line-clamp-2">
                                    {dayHeadlineRationale(group)}
                                  </span>
                                ) : null}
                              </button>
                              {dayOpen ? (
                                <div className="space-y-2 px-3 py-3">
                                  <p className="px-0.5 text-[12.5px] font-semibold tabular-nums text-[#6E7D91]">
                                    {daySummaryLine(group)}
                                  </p>
                                  {group.items.map(({ judgment: j }) => {
                                    const ord = orderOf(j)
                                    const quantityText =
                                      j.quantity != null && j.priceKrw != null ? `${j.quantity}주 @ ${won(j.priceKrw)}` : null
                                    return (
                                      <div key={j.logId} className="rounded-[10px] border border-[#EFF1F4] px-3.5 py-3">
                                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                          <DecisionBadge decision={j.decision} />
                                          <span className="min-w-0 text-[14.5px] font-bold text-[#0F1419]">
                                            {j.symbolName ? (
                                              <>
                                                <span className="break-keep">{j.symbolName}</span>
                                                <span className="ml-1.5 font-mono text-[12px] font-normal text-[#6E7D91]">{j.symbol}</span>
                                              </>
                                            ) : (
                                              j.symbol ?? '–'
                                            )}
                                          </span>
                                          <span className="ml-auto whitespace-nowrap text-[12px] tabular-nums text-[#6E7D91]">{atKst(j)}</span>
                                        </div>
                                        {j.rationale ? (
                                          <p className="mt-1.5 text-[14px] leading-[1.65] text-[#374151] [overflow-wrap:anywhere]">{j.rationale}</p>
                                        ) : null}
                                        <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                          {quantityText ? (
                                            <span className="whitespace-nowrap tabular-nums text-[12.5px] text-[#5A6473]">{quantityText}</span>
                                          ) : null}
                                          <OrderStatus decision={j.decision} orderStatus={ord.orderStatus} errorMessage={ord.errorMessage} />
                                          {j.reasonCode ? (
                                            <span className="rounded-[5px] bg-[#F7F8FA] px-1.5 py-0.5 font-mono text-[12px] text-[#5A6473]">
                                              {j.reasonCode}
                                            </span>
                                          ) : null}
                                          {ord.errorMessage ? (
                                            <span className="w-full text-[12.5px] leading-5 text-[#854F0B]">{orderErrorLabel(ord.errorMessage)}</span>
                                          ) : null}
                                        </div>
                                      </div>
                                    )
                                  })}
                                </div>
                              ) : null}
                            </div>
                          )
                        })}
                        {hiddenCount > 0 ? (
                          <button
                            type='button'
                            onClick={() => setExpanded((prev) => ({ ...prev, [t.slug]: !prev[t.slug] }))}
                            aria-expanded={isExpanded}
                            className='flex w-full items-center justify-center gap-1 rounded-[10px] border border-[#D5D8DD] bg-white px-3 py-2.5 text-[13px] font-semibold text-[#0F1419]'
                          >
                            <ChevronDown className={cn('size-3.5 transition-transform', isExpanded && 'rotate-180')} />
                            {isExpanded ? '접기' : `이전 기록 더 보기 · ${hiddenCount}건`}
                          </button>
                        ) : null}
                      </div>
                    )}
                  </div>
                </div>

                {t.principles && t.principles.length > 0 ? (
                  <details className="border-t border-[#EFF1F4] px-4 py-3">
                    <summary className="cursor-pointer text-[13px] font-semibold text-[#5A6473]">
                      {t.displayName}의 자기 원칙 {t.principles.length}개
                    </summary>
                    <ul className="mt-2 space-y-1 pb-1">
                      {t.principles.map((p, i) => (
                        <li key={i} className="text-[13.5px] leading-6 text-[#374151]">
                          · {p}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>
            )
          })}
        </div>
      </div>
    </JarooShell>
  )
}

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className="text-[#5A6473]">{label}</span>
      <span className="whitespace-nowrap tabular-nums font-semibold text-[#0F1419]">{value}</span>
    </div>
  )
}
