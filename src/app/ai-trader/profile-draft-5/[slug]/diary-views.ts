// 시안 5 "매매 일기"(일기·로그 중심형) — 서버가 미리 계산해 클라이언트(달력·날짜 선택)로 내려주는 뷰.
// 날짜·시각은 여기서만 문자열로 바꾼다. 클라이언트는 받은 문자열만 그린다(하이드레이션 불일치 방지).
import {
  formatTraderKrw,
  formatTraderQuantity,
  formatTraderSignedKrw,
} from '@/lib/ai-trader/trader-holdings'
import type { DayGroup, LedgerJudgment, TraderProfile } from '@/lib/ai-trader/profile-types'

const KST = 'Asia/Seoul'
const DAY_MS = 86_400_000
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
// getUTCDay() 순서(일요일 = 0) — 달력은 일요일부터 시작한다.
const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'] as const

export type PnlTone = 'profit' | 'loss' | 'flat'
export type DecisionKind = 'buy' | 'sell' | 'hold' | 'other'

export type CalendarCell = {
  /** 'YYYY-MM-DD' — null 이면 기간 밖이라 비워 두는 칸 */
  date: string | null
  day: number | null
  pnlTone: PnlTone
  /** 그날 판단 수(0이면 태그 없음) */
  tags: number
  /** 스크린리더용 — '12월 18일 금요일 · 실현손익 +150,000원 · 판단 6건' */
  label: string
}

export type CalendarView = {
  /** 주 단위 7열(일~토). 첫·마지막 주의 기간 밖 칸은 date: null */
  weeks: CalendarCell[][]
  rangeLabel: string
  tradingDays: number
  /** 가장 늦은 날 = 달력의 '오늘'(굵은 테두리) · 기본 선택 */
  latestDate: string
  weekdays: string[]
}

export type TimelineItemView = {
  id: string
  /** KST 'HH:MM' — 시각을 모르면 빈 문자열 */
  time: string
  decision: DecisionKind
  decisionLabel: string
  badgeCls: string
  dotCls: string
  /** 종목명 — 없으면 '관망'(hold) 또는 '—' */
  name: string
  symbol: string | null
  /** '3주 @ 61,200원' — 수량·가격이 없으면 null */
  quantityText: string | null
  status: { label: string; cls: string; reason: string | null } | null
  rationale: string | null
}

export type DayView = {
  date: string
  /** '12/18' */
  short: string
  /** '금' */
  weekdayShort: string
  /** '금요일' */
  weekdayLong: string
  /** '매수 1 · 매도 2 · 관망 3' — 판단이 없던 날은 '기록 없음' */
  summary: string
  /** 그날 실현손익 합 — 매도 체결이 없던 날은 null */
  pnlKrw: number | null
  pnlTone: PnlTone
  /** '+150,000원' — pnlKrw 가 null 이면 null */
  pnlText: string | null
  items: TimelineItemView[]
  hasJudgments: boolean
}

const pad2 = (n: number) => String(n).padStart(2, '0')

/** 'YYYY-MM-DD'(KST 달력 날짜) → UTC 기준 일수. 시간대 연산 없이 순수하게 날짜 산수를 한다. */
const dayNumber = (date: string): number => {
  const [y, m, d] = date.split('-').map(Number)
  return Math.round(Date.UTC(y, m - 1, d) / DAY_MS)
}
const dateOfDayNumber = (n: number): string => {
  const d = new Date(n * DAY_MS)
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`
}
const weekdayOfDayNumber = (n: number): number => new Date(n * DAY_MS).getUTCDay()
/** '2026-12-18' → '12/18' (단순 문자열 연산 — Date 를 거치지 않는다) */
const shortDate = (date: string): string => date.slice(5).replace('-', '/')

const pnlToneOf = (value: number): PnlTone => (value > 0 ? 'profit' : value < 0 ? 'loss' : 'flat')

const timeMsOf = (j: LedgerJudgment): number => {
  const at = j.at ?? j.loopAt
  if (!at) return Number.POSITIVE_INFINITY
  const t = new Date(at).getTime()
  return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t
}

/** 판단 시각 — at ?? loopAt 을 KST 'HH:MM' 으로. 서버에서 미리 문자열로 만든다. */
const kstTime = (iso: string): string => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit', timeZone: KST, hour12: false })
}

// 매수/매도/관망 태그 — ledger 페이지의 decisionTone 과 같은 색.
const DECISION_TONE: Record<DecisionKind, { label: string; badgeCls: string; dotCls: string }> = {
  buy: { label: '매수', badgeCls: 'bg-[#FDECEC] text-[#C03636]', dotCls: 'bg-[#C03636]' },
  sell: { label: '매도', badgeCls: 'bg-[#E7F0FA] text-[#2563EB]', dotCls: 'bg-[#2563EB]' },
  hold: { label: '관망', badgeCls: 'bg-[#F1F3F5] text-[#5A6473]', dotCls: 'bg-[#9AA5B1]' },
  other: { label: '판단', badgeCls: 'bg-[#F1F3F5] text-[#5A6473]', dotCls: 'bg-[#9AA5B1]' },
}

/** 원장 오류 코드 → 사람이 읽는 이유(ledger 와 같은 매핑). 원문은 노출하지 않는다. */
const ORDER_ERROR_LABELS: Array<[RegExp, string]> = [
  [/unaffordable/i, '주문 금액·잔고로는 1주도 살 수 없었어요'],
  [/insufficient_cash/i, '현금이 부족했어요'],
  [/insufficient_ratio_quantity|insufficient_quantity|not_found/i, '판 수량·보유 수량이 맞지 않았어요'],
  [/invalid_/i, '주문 내용이 규칙에 맞지 않았어요'],
]
const orderErrorLabel = (message: string | null): string =>
  message ? (ORDER_ERROR_LABELS.find(([pattern]) => pattern.test(message))?.[1] ?? '주문이 거절됐어요') : '주문이 거절됐어요'

/** 체결 상태 소형 배지 — 매수·매도에만 의미가 있다(관망은 주문이 없다). */
function statusOf(j: LedgerJudgment): TimelineItemView['status'] {
  if (j.decision === 'hold') return null
  const status = j.orderStatus ?? j.order?.orderStatus ?? null
  if (!status) return null
  if (status === 'placed' || status === 'filled') {
    return { label: '체결', cls: 'bg-[#E8F7EE] text-[#15803D]', reason: null }
  }
  if (status === 'failed') {
    const message = j.errorMessage ?? j.order?.errorMessage ?? null
    return { label: '실패', cls: 'bg-[#FDECEC] text-[#C03636]', reason: orderErrorLabel(message) }
  }
  return { label: '보류', cls: 'bg-[#FAEEDA] text-[#854F0B]', reason: null }
}

function itemView(j: LedgerJudgment, index: number, date: string): TimelineItemView {
  const decision: DecisionKind = j.decision ?? 'other'
  const tone = DECISION_TONE[decision]
  const at = j.at ?? j.loopAt ?? null
  const quantityText =
    j.quantity != null && j.priceKrw != null
      ? `${formatTraderQuantity(j.quantity)} @ ${formatTraderKrw(j.priceKrw)}`
      : null
  return {
    id: j.logId ?? `${date}#${index}`,
    time: at ? kstTime(at) : '',
    decision,
    decisionLabel: tone.label,
    badgeCls: tone.badgeCls,
    dotCls: tone.dotCls,
    name: j.symbolName ?? j.symbol ?? (decision === 'hold' ? '관망' : '—'),
    symbol: j.symbolName && j.symbol ? j.symbol : null,
    quantityText,
    status: statusOf(j),
    rationale: j.rationale?.trim() || null,
  }
}

/** 시각 순(같은 시각이면 원장 순서 유지 — sort 는 안정적이다). */
const itemsOf = (group: DayGroup, date: string): TimelineItemView[] =>
  [...group.items].sort((a, b) => timeMsOf(a) - timeMsOf(b)).map((j, i) => itemView(j, i, date))

export type DiaryViews = { calendar: CalendarView | null; days: DayView[] }

/**
 * timeline 날짜 범위(가장 이른 날 ~ 가장 늦은 날)를 하루 단위로 펼쳐 달력·날짜 뷰를 만든다.
 * timeline 이 비어 있으면 calendar: null — 페이지는 이때 달력 대신 빈 상태를 그린다.
 */
export function buildDiaryViews(profile: TraderProfile): DiaryViews {
  const dates = profile.timeline.map((g) => g.date).filter((d) => DATE_RE.test(d))
  if (dates.length === 0) return { calendar: null, days: [] }
  const min = dates.reduce((a, b) => (a < b ? a : b))
  const max = dates.reduce((a, b) => (a > b ? a : b))
  const first = dayNumber(min)
  const last = dayNumber(max)

  const groupByDate = new Map<string, DayGroup>()
  for (const g of profile.timeline) if (!groupByDate.has(g.date)) groupByDate.set(g.date, g)

  // 날짜별 실현손익 합 — realizedPnlKrw 가 있는 체결만 더한다(매수는 null).
  const pnlByDate = new Map<string, number>()
  for (const t of profile.trades) {
    if (t.realizedPnlKrw == null) continue
    pnlByDate.set(t.date, (pnlByDate.get(t.date) ?? 0) + t.realizedPnlKrw)
  }

  const days: DayView[] = []
  let tradingDays = 0
  for (let n = first; n <= last; n += 1) {
    const date = dateOfDayNumber(n)
    const wd = weekdayOfDayNumber(n)
    if (wd >= 1 && wd <= 5) tradingDays += 1
    const weekdayShort = WEEKDAYS[wd]
    const group = groupByDate.get(date) ?? null
    const pnlKrw = pnlByDate.get(date) ?? null
    days.push({
      date,
      short: shortDate(date),
      weekdayShort,
      weekdayLong: `${weekdayShort}요일`,
      summary: group?.summary ?? '기록 없음',
      pnlKrw,
      pnlTone: pnlKrw == null ? 'flat' : pnlToneOf(pnlKrw),
      pnlText: pnlKrw == null ? null : formatTraderSignedKrw(pnlKrw),
      items: group ? itemsOf(group, date) : [],
      hasJudgments: (group?.items.length ?? 0) > 0,
    })
  }

  // 주 단위 격자 — 일요일 시작. 기간 밖 칸은 비워 둔다.
  const weeks: CalendarCell[][] = []
  let week: CalendarCell[] = []
  for (let n = first - weekdayOfDayNumber(first); n <= last + (6 - weekdayOfDayNumber(last)); n += 1) {
    const inRange = n >= first && n <= last
    const date = inRange ? dateOfDayNumber(n) : null
    const wd = WEEKDAYS[weekdayOfDayNumber(n)]
    const pnlKrw = date ? (pnlByDate.get(date) ?? null) : null
    const tags = date ? (groupByDate.get(date)?.items.length ?? 0) : 0
    const pnlText = pnlKrw == null ? null : formatTraderSignedKrw(pnlKrw)
    week.push({
      date,
      day: date ? Number(date.slice(8)) : null,
      pnlTone: pnlKrw == null ? 'flat' : pnlToneOf(pnlKrw),
      tags,
      label:
        date == null || !inRange
          ? ''
          : `${Number(date.slice(5, 7))}월 ${Number(date.slice(8))}일 ${wd}요일 · 실현손익 ${pnlText ?? '없음'} · 판단 ${tags}건`,
    })
    if (week.length === 7) {
      weeks.push(week)
      week = []
    }
  }

  return {
    calendar: {
      weeks,
      rangeLabel: `${shortDate(min)} ~ ${shortDate(max)}`,
      tradingDays,
      latestDate: max,
      weekdays: [...WEEKDAYS],
    },
    days,
  }
}
