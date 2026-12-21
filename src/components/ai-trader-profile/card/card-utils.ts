// 시안 2 '명함'(트레이더 카드) — 순수 계산·포맷. 서버(page.tsx)가 호출해 클라이언트 컴포넌트에는
// 문자열·숫자만 내린다. 숫자·문구는 TraderProfile·PERSONA_AGENTS_INFO 에서만 나오고 null 가능 수치는 '—'.
import type { Trade, TraderProfile } from '@/lib/ai-trader/profile-types'
import {
  formatTraderAveragePrice,
  formatTraderQuantity,
  formatTraderSignedKrw,
  formatTraderSignedPercent,
} from '@/lib/ai-trader/trader-holdings'

export const DASH = '—'

// ───────────────────────────── 톤(색)

export type Tone = 'profit' | 'loss' | 'flat'

/** 부호 → 톤. null·0 은 flat(기본 잉크색) */
export function toneOf(value: number | null | undefined): Tone {
  if (value === null || value === undefined || value === 0) return 'flat'
  return value > 0 ? 'profit' : 'loss'
}

export const toneText: Record<Tone, string> = {
  profit: 'text-[color:var(--jaroo-profit)]',
  loss: 'text-[color:var(--jaroo-loss)]',
  flat: 'text-[#0F1419]',
}

export const toneVar: Record<Tone, string> = {
  profit: 'var(--jaroo-profit)',
  loss: 'var(--jaroo-loss)',
  flat: '#0F1419',
}

// ───────────────────────────── 날짜(KST) — 로캘 포맷 문자열에 기대지 않고 조각을 조립한다

const KST = 'Asia/Seoul'
const DAY_MS = 86_400_000
const kstDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 'YYYY-MM-DD' 또는 파싱 가능한 시각 문자열 → KST 날짜(YYYY-MM-DD). 아니면 null */
export function kstDateOf(value: string | null | undefined): string | null {
  if (!value) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value
  const ms = Date.parse(value)
  if (Number.isNaN(ms)) return null
  const parts = kstDateParts.formatToParts(new Date(ms))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

function dayNumber(date: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return NaN
  return Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS)
}

/** 날짜 → ±일 이동(기준일−30일 컷오프). 못 쓰는 날짜면 null */
export function shiftDate(date: string, deltaDays: number): string | null {
  const n = dayNumber(date)
  if (Number.isNaN(n)) return null
  return kstDateOf(new Date((n + deltaDays) * DAY_MS).toISOString())
}

/** 'MM.DD' — 행 날짜는 연도를 뺀다 */
export function fmtShortDate(date: string | null | undefined): string {
  const d = kstDateOf(date)
  return d ? d.slice(5).replace('-', '.') : DASH
}

/** 'YYYY.MM.DD' */
export function fmtFullDate(date: string | null | undefined): string {
  const d = kstDateOf(date)
  return d ? d.replace(/-/g, '.') : DASH
}

function round1(x: number): number {
  const r = Math.round(x * 10) / 10
  return r === 0 ? 0 : r
}

// ───────────────────────────── 텍스트 포맷(서버에서만 호출)

export function signedKrwText(value: number | null | undefined): string {
  return value === null || value === undefined ? DASH : formatTraderSignedKrw(value)
}

/** 퍼센트 숫자(12.3) → '+12.3%' — profile 의 *Pct 필드는 이미 퍼센트다 */
export function signedPctText(value: number | null | undefined): string {
  return value === null || value === undefined ? DASH : formatTraderSignedPercent(value)
}

export function daysText(value: number | null | undefined): string {
  return value === null || value === undefined ? DASH : `${value}일`
}

export function priceText(value: number | null | undefined): string {
  return value === null || value === undefined ? DASH : formatTraderAveragePrice(value)
}

export function quantityText(value: number): string {
  return formatTraderQuantity(value)
}

// ───────────────────────────── 기간(30일 · 전체)

export type PeriodKey = '30d' | 'all'
export type CurvePoint = { date: string; cumKrw: number }

/** 클라이언트(PeriodPanel)에 넘기는 화면용 기간 데이터 — 텍스트는 서버에서 포맷한다 */
export type PeriodView = {
  key: PeriodKey
  label: string
  tone: Tone
  realizedText: string
  /** 곡선 끝점 라벨·색 — 선 자체의 끝 누적값(라벨이 선과 어긋나지 않게) */
  curveEndText: string
  curveTone: Tone
  wins: number
  losses: number
  sells: number
  avgHoldText: string
  /** 날짜 오름차순·하루 끝 누적 실현손익. 짝이 맞은 매도가 없으면 빈 배열 */
  points: CurvePoint[]
  /** 'MM.DD ~ MM.DD' — 곡선 기간. 점이 없으면 '—' */
  rangeText: string
  /** 세그먼트 아래 한 줄('기준 12.18 · 30일 이내 매도') */
  noteText: string
}

type ScoredSell = { date: string; at: string; pnl: number; hold: number | null }

/** 실현손익이 있는 매도만 — 날짜·시각 오름차순 */
function scoredSells(trades: Trade[]): ScoredSell[] {
  return trades
    .filter((t) => t.side === 'sell' && t.realizedPnlKrw !== null)
    .map((t) => ({ date: t.date, at: t.at, pnl: t.realizedPnlKrw ?? 0, hold: t.holdTradingDays }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.at.localeCompare(b.at))
}

/** 같은 날 매도는 하루 끝 누적으로 한 점 */
function cumulativeByDate(sells: ScoredSell[]): CurvePoint[] {
  const points: CurvePoint[] = []
  let cum = 0
  for (const s of sells) {
    cum += s.pnl
    const last = points[points.length - 1]
    if (last && last.date === s.date) last.cumKrw = cum
    else points.push({ date: s.date, cumKrw: cum })
  }
  return points
}

function rangeText(points: CurvePoint[]): string {
  if (points.length === 0) return DASH
  const first = fmtShortDate(points[0].date)
  const last = fmtShortDate(points[points.length - 1].date)
  return first === last ? first : `${first} ~ ${last}`
}

export function buildPeriodViews(profile: TraderProfile): PeriodView[] {
  const sells = scoredSells(profile.trades)
  const allPoints = cumulativeByDate(sells)
  const { record } = profile

  // 전체 — record 값을 그대로 쓴다
  const all: PeriodView = {
    key: 'all',
    label: '전체',
    tone: toneOf(profile.performance.realizedPnlKrw),
    realizedText: signedKrwText(profile.performance.realizedPnlKrw),
    curveEndText: signedKrwText(allPoints[allPoints.length - 1]?.cumKrw),
    curveTone: toneOf(allPoints[allPoints.length - 1]?.cumKrw),
    wins: record.wins,
    losses: record.losses,
    sells: record.sells,
    avgHoldText: daysText(record.avgHoldTradingDays),
    points: allPoints,
    rangeText: rangeText(allPoints),
    noteText: `매도 ${record.sells}건 · 누적`,
  }

  // 30일 — 기준일(오늘의 한마디 날짜, 없으면 마지막 체결일)로부터 30일 이내 매도
  const lastTradeDate = profile.trades.reduce((max, t) => (t.date > max ? t.date : max), '')
  const basis = kstDateOf(profile.todayWord?.at) ?? (lastTradeDate || null)
  const cutoff = basis ? shiftDate(basis, -30) : null
  const recent = cutoff ? sells.filter((s) => s.date >= cutoff) : []
  const holds = recent.map((s) => s.hold).filter((h): h is number => h !== null)
  const recentPnl = recent.reduce((sum, s) => sum + s.pnl, 0)
  const recentPoints = cumulativeByDate(recent)
  const month: PeriodView = {
    key: '30d',
    label: '30일',
    tone: toneOf(recentPnl),
    realizedText: signedKrwText(recentPnl),
    curveEndText: signedKrwText(recentPoints[recentPoints.length - 1]?.cumKrw),
    curveTone: toneOf(recentPoints[recentPoints.length - 1]?.cumKrw),
    wins: recent.filter((s) => s.pnl > 0).length,
    losses: recent.filter((s) => s.pnl < 0).length,
    sells: recent.length,
    avgHoldText: daysText(holds.length > 0 ? round1(holds.reduce((a, b) => a + b, 0) / holds.length) : null),
    points: recentPoints,
    rangeText: rangeText(recentPoints),
    noteText: basis ? `기준 ${fmtShortDate(basis)} · 30일 이내 매도` : '기준일 없음 · 30일 이내 매도',
  }
  return [month, all]
}

// ───────────────────────────── 보유 종목(아코디언 행)

export type HoldingRow = {
  symbol: string
  name: string
  /** '10주 · 평단 2,746.62원' */
  metaText: string
  pnlPct: number | null
  pnlPctText: string
  pnlKrwText: string
  /** '3일 보유' */
  holdText: string
  buyDateText: string
  /** 종목의 가장 최근 매수 이유 */
  buyReason: string | null
}

export function buildHoldingRows(profile: TraderProfile): HoldingRow[] {
  // 종목별 가장 최근 매수(at 기준) — 행을 펼쳤을 때 '산 이유'로 보인다
  const latestBuy = new Map<string, Trade>()
  for (const t of profile.trades) {
    if (t.side !== 'buy') continue
    const prev = latestBuy.get(t.symbol)
    if (!prev || t.at > prev.at) latestBuy.set(t.symbol, t)
  }
  return profile.holdings.map((h) => {
    const buy = latestBuy.get(h.symbol) ?? null
    return {
      symbol: h.symbol,
      name: h.name,
      metaText: `${quantityText(h.quantity)} · 평단 ${priceText(h.avgPriceKrw)}`,
      pnlPct: h.pnlPct,
      pnlPctText: signedPctText(h.pnlPct),
      pnlKrwText: signedKrwText(h.pnlKrw),
      holdText: h.holdTradingDays === null ? DASH : `${h.holdTradingDays}일 보유`,
      buyDateText: fmtShortDate(buy?.date ?? null),
      buyReason: buy ? buy.entryReason || buy.reason || null : null,
    }
  })
}
