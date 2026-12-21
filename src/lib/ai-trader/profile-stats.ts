// AI 트레이더 프로필 통계 — 원장(판단 로그·보유·계좌) → TraderProfile. 순수 함수(네트워크·시계 의존 없음).
// 계약은 profile-types.ts(이 파일의 export 이름·시그니처는 바뀌지 않는다).
// 입력 모양은 /api/ai-trader/ledger 의 traders[] 항목과 같고(src/app/ai-trader/ledger/page.tsx 와 같은 타입),
// 판단 로그의 fact 스키마는 scripts/ai-trader/run-turn-live.mjs 의 `const fact = {` 조립과 discipline.mjs 의
// rule 결과({ id, label, keep, draw, action })를 근거로 한다. 구형 로그에는 fact 가 없다 — 모든 접근은 null 허용.
// 체결 재구성은 trader.orders(paper-trade 체결 원본, 라이브)가 있으면 그것을 쓰고(basis 'orders'), 없으면(운영 스냅샷)
// 판단 로그로 종목별 이동평균을 추적한다(basis 'journal' — 로그 창 밖 진입은 null + truncated 로 표시한다).
import { isKrTradingDay } from './kr-holidays.generated'
import { PERSONA_AGENTS_INFO, RIVAL_PAIRS } from './persona-agents.generated'
import type { PersonaAgentInfo, PersonaRuleParams } from './persona-agents.generated'
import type {
  DayGroup,
  DeepscanMoment,
  HoldingView,
  LedgerJudgment,
  LedgerOrder,
  LedgerPosition,
  LedgerTrader,
  NewsReaction,
  QuoteMap,
  RivalView,
  RuleStat,
  Trade,
  TraderProfile,
} from './profile-types'

export type BuildProfileOptions = {
  quotes?: QuoteMap
  allTraders?: LedgerTrader[]
  today?: string
  newsReactions?: NewsReaction[]
}

// ───────────────────────────── 숫자·날짜 유틸

const KST = 'Asia/Seoul'
const DAY_MS = 86_400_000

/** 소수 첫째 자리 반올림. -0 은 0 으로(엄격 비교에서 -0 과 0 은 다르다). */
function round1(x: number): number {
  const r = Math.round(x * 10) / 10
  return r === 0 ? 0 : r
}

/** 유한한 숫자면 그대로, 아니면 null */
function toNum(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** 시세로 쓸 수 있는 양수 가격 — 0·음수·NaN 은 '시세 없음'으로 본다(ledger 페이지와 같은 기준). */
function toPrice(v: unknown): number | null {
  const n = toNum(v)
  return n !== null && n > 0 ? n : null
}

/** null 을 빼고 평균 → 소수 첫째 자리. 값이 없으면 null */
function meanRounded(values: Array<number | null>): number | null {
  const nums = values.filter((v): v is number => v !== null)
  return nums.length > 0 ? round1(nums.reduce((a, b) => a + b, 0) / nums.length) : null
}

function parseMs(s: string | null | undefined): number | null {
  if (!s) return null
  const ms = Date.parse(s)
  return Number.isNaN(ms) ? null : ms
}

const kstDateParts = new Intl.DateTimeFormat('en-CA', { timeZone: KST, year: 'numeric', month: '2-digit', day: '2-digit' })

/** 시각(ms) → KST 날짜(YYYY-MM-DD). 로캘 포맷 문자열에 기대지 않고 조각을 직접 조립한다. */
function kstDateOfMs(ms: number): string {
  const parts = kstDateParts.formatToParts(new Date(ms))
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  return `${get('year')}-${get('month')}-${get('day')}`
}

const kstWeekday = new Intl.DateTimeFormat('ko-KR', { timeZone: KST, weekday: 'long' })

/** 날짜(YYYY-MM-DD) → KST 요일명('월요일') */
function kstWeekdayOf(date: string): string {
  return kstWeekday.format(new Date(`${date}T12:00:00+09:00`))
}

/** 날짜(YYYY-MM-DD) → epoch 일수(UTC 자정 기준). 바르지 않은 날짜면 null */
function dayNumber(date: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  if (!m) return null
  const n = Math.floor(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS)
  // 2026-02-30 처럼 넘쳐서 정규화되는 날짜는 거른다
  return kstDateOfMs(n * DAY_MS) === date ? n : null
}

function shiftDate(date: string, deltaDays: number): string | null {
  const n = dayNumber(date)
  return n === null ? null : kstDateOfMs((n + deltaDays) * DAY_MS)
}

/** 'YYYY-MM-DD' 또는 파싱 가능한 시각 문자열 → KST 날짜. 아니면 null */
function normalizeDate(s: string | null | undefined): string | null {
  if (!s) return null
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return dayNumber(s) === null ? null : s
  const ms = parseMs(s)
  return ms === null ? null : kstDateOfMs(ms)
}

/**
 * from(제외) ~ to(포함) 사이의 거래일 수 — 토·일과 한국 공휴일(isKrTradingDay)을 뺀다.
 * 매수일→매도일이 같은 날이면 0. discipline.mjs 의 거래일 수 세기와 같은 관례다.
 */
function tradingDayCount(fromDate: string, toDate: string): number {
  const a = dayNumber(fromDate)
  const b = dayNumber(toDate)
  if (a === null || b === null || b <= a) return 0
  let n = 0
  for (let d = a + 1; d <= b; d += 1) {
    if (isKrTradingDay(new Date(d * DAY_MS).toISOString().slice(0, 10))) n += 1
  }
  return n
}

// ───────────────────────────── 판단 로그 fact 접근

type RuleFact = { id: string; label: string | null; draw: string | null }
type DeepscanTier = 'often' | 'sometimes' | 'rare'
type DeepscanFact = {
  tier: DeepscanTier | null
  jongsu: { targetPrice: number | null; deadlineDate: string | null } | null
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/** 판단 로그의 시각 문자열 — at ?? loopAt ?? createdAt(라이브 저널은 loopAt·createdAt 만 싣는다). 없으면 '' */
function atOf(j: LedgerJudgment): string {
  const createdAt = (j as { createdAt?: unknown }).createdAt
  return j.at ?? j.loopAt ?? (typeof createdAt === 'string' ? createdAt : null) ?? ''
}

/** 판단 로그의 시각(ms). 없거나 파싱 불가면 null */
function msOf(j: LedgerJudgment): number | null {
  return parseMs(atOf(j) || null)
}

/** 판단 로그가 가리키는 체결 id — orderId ?? order.orderId. 없으면 null */
function orderIdOf(j: LedgerJudgment): string | null {
  const id = j.orderId ?? j.order?.orderId
  return typeof id === 'string' && id ? id : null
}

function orderStatusOf(j: LedgerJudgment): string | null {
  return j.orderStatus ?? j.order?.orderStatus ?? null
}

/** 체결 여부 — orderStatus(또는 order.orderStatus)가 'filled' */
function isFilled(j: LedgerJudgment): boolean {
  return orderStatusOf(j) === 'filled'
}

/** fact.rule — 발화한 규칙. id 가 없으면 null */
function ruleOf(j: LedgerJudgment): RuleFact | null {
  const fact = j.fact
  if (!isRecord(fact)) return null
  const rule = fact.rule
  if (!isRecord(rule) || typeof rule.id !== 'string' || !rule.id) return null
  const label = typeof rule.label === 'string' && rule.label ? rule.label : null
  const draw = typeof rule.draw === 'string' && rule.draw ? rule.draw : null
  return { id: rule.id, label, draw }
}

/** fact.deepscan — used 가 true 인 로그만 */
function deepscanOf(j: LedgerJudgment): DeepscanFact | null {
  const fact = j.fact
  if (!isRecord(fact)) return null
  const ds = fact.deepscan
  if (!isRecord(ds) || ds.used !== true) return null
  const tier: DeepscanTier | null =
    ds.tier === 'often' || ds.tier === 'sometimes' || ds.tier === 'rare' ? ds.tier : null
  const raw = ds.jongsu
  const jongsu = isRecord(raw)
    ? { targetPrice: toNum(raw.targetPrice), deadlineDate: typeof raw.deadlineDate === 'string' ? raw.deadlineDate : null }
    : null
  return { tier, jongsu }
}

/** fact.heroScore — 숫자|null */
function heroScoreOf(j: LedgerJudgment): number | null {
  return isRecord(j.fact) ? toNum(j.fact.heroScore) : null
}

// ───────────────────────────── 체결 재구성(종목별 이동평균)

/** 저널 모드 매도 실현손익에서 빼는 비용 — 수수료 0.015% + 매도세 0.15% 의 근사(매도 금액 기준) */
const JOURNAL_SELL_COST_RATE = 0.00165

/** 물타기로 세는 규칙 id */
const AVG_DOWN_RULES = new Set(['avgDown', 'overshoot'])

type Timed = { j: LedgerJudgment; ms: number }

/** 재구성한 체결 한 행과, Trade 타입에 없는 집계용 부가 정보 */
type TradeRow = {
  trade: Trade
  ruleId: string | null
  /** 보유 수량>0 상태의 추가 매수 */
  addOn: boolean
  /** 물타기 — rule id(avgDown·overshoot) 우선, 규칙 정보가 없는 로그는 직전 평단보다 싼 매수 */
  avgDown: boolean
}

/** 체결 이벤트 — orders 모드는 주문 원본, 저널 모드는 filled 판단 로그에서 만든다 */
type Fill = {
  at: string
  ms: number
  symbol: string
  name: string
  side: 'buy' | 'sell'
  quantity: number
  priceKrw: number
  /** 체결 id(orders 모드) — 진입 매수와 판단 로그를 잇는 열쇠 */
  orderId: string | null
  /** 연결된 판단 로그(저널 모드는 그 로그 자체, orders 모드는 orderId 가 같은 로그) — 없으면 null */
  judgment: LedgerJudgment | null
  /** 엔진이 낸 실현손익(orders 모드, 수수료·세 차감 후). null 이면 이동평균으로 계산(저널 모드) */
  realizedKrw: number | null
  /** 체결 직후 평단·수량 원본(orders 모드 positionAfter). 없으면 계산 */
  avgAfterKrw: number | null
  quantityAfter: number | null
}

/** 종목별 포지션 상태 — paper-trade 엔진(engine.ts)과 같은 이동평균 원본 */
type PositionState = {
  /** 창 안에서 추적한 보유 수량 */
  quantity: number
  /** 직전 평단(수량 0 이면 0) */
  avgKrw: number
  /** 현재 포지션의 첫 매수 체결 — 진입이 창 안에 없으면 null */
  openedAt: string | null
  entryReason: string | null
  /** 창 안 첫 로그가 매수(결정)가 아니다 — 관망·매도가 먼저 있으면 창 이전부터 들고 있었는지 알 수 없다.
   *  reasonCode(*_new/_existing) 는 LLM 이 쓰는 값이라 근거로 쓰지 않는다. 이 종목의 openedAt 은 끝까지 null */
  openedUnknown: boolean
  /** 기점을 모른다 — 창 안 매수를 넘는 매도(초과)가 있었다. 이 뒤 이 종목의 매도는 실현손익을 내지 않고(null) openedAt 도 없다 */
  uncertain: boolean
}

type Reconstructed = {
  rows: TradeRow[]
  /** 종목 → 현재 포지션의 첫 매수 체결일. 진입이 창 밖이거나 불확실하면 비어 있다(null) */
  openedAtBySymbol: Map<string, string>
  /** 창 밖으로 진입이 밀려 어떤 수치가 null 이 됐는가(orders 모드는 항상 false) */
  truncated: boolean
}

/** 종목 → 이름(보유 스냅샷. 수량 0 잔재 행도 이름 원본으로는 쓴다) */
function positionNames(trader: LedgerTrader): Map<string, string> {
  const names = new Map<string, string>()
  for (const p of Array.isArray(trader?.positions) ? trader.positions : []) {
    if (p && typeof p.symbol === 'string' && p.symbol && typeof p.name === 'string' && p.name) names.set(p.symbol, p.name)
  }
  return names
}

/** 판단 로그의 종목명 — symbolName(스냅샷만 부착) → 보유 스냅샷 name → 코드 */
function nameOf(j: LedgerJudgment, names: Map<string, string>): string {
  const symbol = j.symbol ?? ''
  return j.symbolName ?? names.get(symbol) ?? symbol
}

/** orderId → 판단 로그. 같은 orderId 가 여러 번이면(재시도) filled 를, 그것도 같으면 먼저 찬 로그를 우선한다 */
function judgmentsByOrderId(timed: Timed[]): Map<string, LedgerJudgment> {
  const byId = new Map<string, LedgerJudgment>()
  for (const { j } of timed) {
    const id = orderIdOf(j)
    if (!id) continue
    const prev = byId.get(id)
    if (!prev || (!isFilled(prev) && isFilled(j))) byId.set(id, j)
  }
  return byId
}

/** 주문 원본(계좌의 전체 주문, 시간 오름차순) → 체결 이벤트. 종목·수량·시각이 없는 행은 제외한다 */
function ordersToFills(orders: LedgerOrder[], timed: Timed[], names: Map<string, string>): Fill[] {
  const byId = judgmentsByOrderId(timed)
  const rows: Array<{ order: LedgerOrder; ms: number; idx: number }> = []
  orders.forEach((order, idx) => {
    const ms = parseMs(order.at)
    if (ms !== null) rows.push({ order, ms, idx })
  })
  rows.sort((a, b) => a.ms - b.ms || a.idx - b.idx)

  const fills: Fill[] = []
  for (const { order, ms } of rows) {
    const symbol = typeof order.symbol === 'string' && order.symbol ? order.symbol : null
    const quantity = toNum(order.quantity)
    if (!symbol || quantity === null || quantity <= 0 || (order.side !== 'buy' && order.side !== 'sell')) continue
    const judgment = order.orderId ? byId.get(order.orderId) ?? null : null
    const priceKrw = toNum(order.executedPriceKrw) ?? 0
    const centi = toNum(order.positionAfter?.avgPriceCenti)
    fills.push({
      at: order.at,
      ms,
      symbol,
      name: order.name || (judgment ? nameOf(judgment, names) : names.get(symbol)) || symbol,
      side: order.side,
      quantity,
      priceKrw,
      orderId: order.orderId || null,
      judgment,
      realizedKrw: toNum(order.realizedPnlKrw),
      avgAfterKrw: centi !== null && centi > 0 ? centi / 100 : null,
      quantityAfter: toNum(order.positionAfter?.quantity),
    })
  }
  return fills
}

/**
 * 판단 로그(filled) → 체결 이벤트 + '진입을 모르는' 종목.
 * 그 종목의 창 안 첫 로그가 매수 결정이 아니면(관망·매도가 먼저) 창 이전부터 들고 있었는지 알 수 없다 —
 * 스냅샷엔 보유 종목 신호(fact.signals)가 남지 않고 reasonCode 의 *_new/_existing 은 LLM 이 쓰는 값이라 구별 근거가 없다.
 * 매수 결정이 첫 로그면(실패·스킵 포함 — 포지션을 만들 수 없다) 뒤의 매수 체결이 진입이다.
 */
function judgmentsToFills(timed: Timed[], names: Map<string, string>): { fills: Fill[]; openedUnknown: Set<string> } {
  const openedUnknown = new Set<string>()
  const seen = new Set<string>()
  for (const { j } of timed) {
    const symbol = j.symbol
    if (!symbol || seen.has(symbol)) continue
    seen.add(symbol)
    if (j.decision !== 'buy') openedUnknown.add(symbol)
  }
  const fills: Fill[] = []
  for (const { j, ms } of timed) {
    if (!isFilled(j) || (j.decision !== 'buy' && j.decision !== 'sell')) continue
    const symbol = j.symbol
    const quantity = toNum(j.quantity)
    if (!symbol || quantity === null || quantity <= 0) continue
    fills.push({
      at: atOf(j),
      ms,
      symbol,
      name: nameOf(j, names),
      side: j.decision,
      quantity,
      priceKrw: toNum(j.priceKrw) ?? 0,
      orderId: orderIdOf(j),
      judgment: j,
      realizedKrw: null,
      avgAfterKrw: null,
      quantityAfter: null,
    })
  }
  return { fills, openedUnknown }
}

/**
 * 체결 이벤트를 시간 순으로 훑어 종목별 포지션(수량·이동평균)을 추적하고 Trade 행을 만든다.
 * - 매수: 직전 수량>0 이면 추가 매수(addOn). rule id 가 avgDown·overshoot 이거나, 규칙 정보가 없고 직전 평단보다 싸면 물타기.
 * - 매도: 실현손익은 엔진 값(orders)을 그대로 쓰고, 없으면 (매도가 − 직전 평단) × 수량 − 매도 금액의 0.165%(수수료+세 근사).
 *   기점을 모르는 종목이거나(uncertain) 창 안 매수 수량을 넘는 매도면 null 두고 truncated 로 표시한다 —
 *   부분 로트 기준의 '틀린 숫자'보다 null 이 맞다(리뷰 P0).
 * - holdTradingDays·entryReason 은 현재 포지션을 연 매수(가장 이른 매수 체결) 기준. 창 안 첫 로그가 매수가 아닌 종목은
 *   진입이 창 밖일 수 있어 openedAt 을 내지 않는다(저널 모드만 — orders 는 전체 이력이다).
 */
function walkFills(fills: Fill[], openedUnknown: Set<string>, windowFull: boolean): Reconstructed {
  const rows: TradeRow[] = []
  const states = new Map<string, PositionState>()
  const stateOf = (symbol: string): PositionState => {
    let st = states.get(symbol)
    if (!st) {
      st = { quantity: 0, avgKrw: 0, openedAt: null, entryReason: null, openedUnknown: openedUnknown.has(symbol), uncertain: false }
      states.set(symbol, st)
    }
    return st
  }
  let truncated = windowFull

  for (const f of fills) {
    const st = stateOf(f.symbol)
    const rule = f.judgment ? ruleOf(f.judgment) : null
    const rationale = f.judgment?.rationale?.trim() ? f.judgment.rationale : null
    const date = kstDateOfMs(f.ms)
    const base = {
      logId: f.judgment?.logId ?? '',
      at: f.at,
      date,
      symbol: f.symbol,
      name: f.name,
      quantity: f.quantity,
      priceKrw: f.priceKrw,
      amountKrw: f.quantity * f.priceKrw,
      reason: rationale ?? '',
      forcedBy: rule ? (rule.draw ? `${rule.id}:${rule.draw}` : rule.id) : null,
    }
    const ruleId = rule?.id ?? null
    const prevQty = st.quantity
    const prevAvg = st.avgKrw
    const nextQty = f.quantityAfter ?? (f.side === 'buy' ? prevQty + f.quantity : prevQty - f.quantity)

    if (f.side === 'buy') {
      const addOn = prevQty > 0
      const avgDown = rule ? AVG_DOWN_RULES.has(rule.id) : addOn && f.priceKrw < prevAvg
      if (prevQty <= 0 && !st.uncertain && !st.openedUnknown) {
        // 새 포지션 — 이 매수가 진입(entryReason·holdTradingDays 의 기준)
        st.openedAt = date
        st.entryReason = rationale
      }
      const computed = prevQty + f.quantity > 0 ? (prevAvg * prevQty + f.priceKrw * f.quantity) / (prevQty + f.quantity) : 0
      st.quantity = Math.max(nextQty, 0)
      st.avgKrw = st.quantity > 0 ? f.avgAfterKrw ?? computed : 0
      rows.push({
        trade: { ...base, side: 'buy', realizedPnlKrw: null, realizedPnlPct: null, holdTradingDays: null, entryReason: rationale },
        ruleId,
        addOn,
        avgDown,
      })
      continue
    }

    // 매도 — 종목별 이동평균 기준
    const matched = !st.uncertain && f.quantity <= prevQty + 1e-9
    let realizedPnlKrw: number | null = null
    if (f.realizedKrw !== null) realizedPnlKrw = f.realizedKrw
    else if (matched) realizedPnlKrw = Math.round((f.priceKrw - prevAvg) * f.quantity - JOURNAL_SELL_COST_RATE * f.priceKrw * f.quantity)
    else truncated = true
    if (!matched) st.uncertain = true
    rows.push({
      trade: {
        ...base,
        side: 'sell',
        realizedPnlKrw,
        realizedPnlPct: realizedPnlKrw !== null && prevAvg > 0 ? round1((realizedPnlKrw / (prevAvg * f.quantity)) * 100) : null,
        holdTradingDays: st.openedAt !== null ? tradingDayCount(st.openedAt, date) : null,
        entryReason: st.entryReason,
      },
      ruleId,
      addOn: false,
      avgDown: false,
    })
    st.quantity = Math.max(nextQty, 0)
    if (st.quantity <= 0) {
      // 전량 매도 — 다음 매수가 새 'openedAt'이 된다(기점·진입을 모르는 종목은 끝까지 모른다)
      st.quantity = 0
      st.avgKrw = 0
      if (!st.uncertain) {
        st.openedAt = null
        st.entryReason = null
      }
    }
  }

  const openedAtBySymbol = new Map<string, string>()
  for (const [symbol, st] of states) {
    if (st.quantity > 0 && st.openedAt !== null) openedAtBySymbol.set(symbol, st.openedAt)
  }
  return { rows, openedAtBySymbol, truncated }
}

/**
 * 체결 재구성 — trader.orders(paper-trade 체결 원본)가 비어 있지 않으면 orders 모드(전체 이력이라 truncated 없음),
 * 없으면 판단 로그로 재구성한다(저널 모드). 저널 모드에서는 로그 수가 journalLimit 에 닿으면(= 창 밖 기록 확정)
 * truncated, 현재 보유 종목의 진입 매수를 창 안에서 못 찾으면(첫 로그가 매수가 아니다) openedAt 을 null 로 두고 truncated.
 */
function reconstructTrades(trader: LedgerTrader, timed: Timed[]): Reconstructed {
  const names = positionNames(trader)
  const orders = Array.isArray(trader.orders) ? trader.orders : null
  if (orders && orders.length > 0) return walkFills(ordersToFills(orders, timed, names), new Set(), false)

  const { fills, openedUnknown } = judgmentsToFills(timed, names)
  const windowFull = trader.journalLimit !== null && trader.journalLimit !== undefined && timed.length >= trader.journalLimit
  const result = walkFills(fills, openedUnknown, windowFull)
  if (!result.truncated && livePositions(trader).some((p) => !result.openedAtBySymbol.has(p.symbol))) result.truncated = true
  return result
}

// ───────────────────────────── 날짜 묶기(타임라인)

const HEADLINE_MAX = 80

/** 그날 첫 체결(rationale 있는) 또는 첫 판단의 rationale 앞 80자 */
function dayHeadline(items: LedgerJudgment[]): string | null {
  const pick = items.find((j) => isFilled(j) && j.rationale) ?? items.find((j) => j.rationale)
  const text = pick?.rationale
  return text ? text.slice(0, HEADLINE_MAX) : null
}

/** "매수 N · 매도 N · 관망 N"(실패가 있으면 " · 실패 N") — 0 인 항목은 뺀다 */
function daySummary(filledBuys: number, filledSells: number, holds: number, failed: number): string {
  const parts: string[] = []
  if (filledBuys > 0) parts.push(`매수 ${filledBuys}`)
  if (filledSells > 0) parts.push(`매도 ${filledSells}`)
  if (holds > 0) parts.push(`관망 ${holds}`)
  if (failed > 0) parts.push(`실패 ${failed}`)
  return parts.length > 0 ? parts.join(' · ') : '기록 없음'
}

/**
 * 판단 로그를 KST 날짜별로 묶는다 — ledger 페이지의 groupJudgmentsByDay 와 같은 규칙.
 * 날짜 내림차순, 요일, 체결/관망/실패 카운트. 시각이 없는 로그는 제외하고, 날짜 안의 순서는 입력 순서를 지킨다.
 * ledger API 는 최신순으로 주므로 '그날 첫' 을 오래된 순으로 세려면 시간 오름차순으로 정리해 넘겨야 한다
 * (buildTraderProfile 이 그렇게 한다).
 */
export function groupJudgmentsByDay(judgments: LedgerJudgment[]): DayGroup[] {
  const byDate = new Map<string, LedgerJudgment[]>()
  for (const j of judgments) {
    const ms = msOf(j)
    if (ms === null) continue
    const date = kstDateOfMs(ms)
    const items = byDate.get(date)
    if (items) items.push(j)
    else byDate.set(date, [j])
  }

  const groups: DayGroup[] = []
  for (const [date, items] of byDate) {
    let filledBuys = 0
    let filledSells = 0
    let holds = 0
    let failed = 0
    for (const j of items) {
      if (j.decision === 'hold') holds += 1
      else if (isFilled(j)) {
        if (j.decision === 'buy') filledBuys += 1
        else filledSells += 1
      } else failed += 1
    }
    groups.push({
      date,
      weekday: kstWeekdayOf(date),
      items,
      filledBuys,
      filledSells,
      holds,
      failed,
      headline: dayHeadline(items),
      summary: daySummary(filledBuys, filledSells, holds, failed),
    })
  }
  groups.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  return groups
}

// ───────────────────────────── 선언값(캐릭터 카드)

/** ruleParams 키 → 카드에 선언된 확률. 대응 키가 없는 규칙(overshoot)은 null */
const DECLARED_KEEP_KEY: Record<string, keyof PersonaRuleParams | null> = {
  stop: 'stopKeepPct',
  takeProfit: 'takeProfitKeepPct',
  timeStop: 'timeStopKeepPct',
  thesisBroken: 'thesisBrokenKeepPct',
  breakeven: 'breakevenExitPct',
  avgDown: 'avgDownKeepPct',
  overshoot: null,
}

/** 예외 없이 지키는 규칙(personas.mjs keep 1.0, draw 는 'forced') — 선언 확률 100 */
const ALWAYS_KEPT_RULES = new Set(['forcedLiquidation', 'badDisclosure', 'dividendCut', 'jongsuDeadline'])

function declaredKeepPctOf(agent: PersonaAgentInfo, id: string): number | null {
  if (ALWAYS_KEPT_RULES.has(id)) return 100
  const key = DECLARED_KEEP_KEY[id]
  if (!key) return null
  const v = toNum(agent.ruleParams[key])
  return v === null ? null : round1(v * 100)
}

// ───────────────────────────── 평가

type Valuation = {
  cashKrw: number
  investedBasisKrw: number
  equityKrw: number
  initialCashKrw: number
  totalReturnPct: number | null
}

/** 보유 종목 — 수량이 0 이하인 행(전량 매도 잔재)이나 코드가 문자가 아닌 행은 보유로 치지 않는다 */
function livePositions(trader: LedgerTrader): LedgerPosition[] {
  const positions = trader?.positions
  if (!Array.isArray(positions)) return []
  return positions.filter((p) => p && typeof p.symbol === 'string' && p.symbol && (toNum(p.quantity) ?? 0) > 0)
}

/** 보유를 시세(없으면 평단)로 평가한 계좌 요약. initialCashKrw 는 account → trader 순. 분모 0 이면 수익률 null */
function valueAccount(trader: LedgerTrader, quotes?: QuoteMap): Valuation {
  const cashKrw = toNum(trader.account?.cashKrw) ?? 0
  let investedBasisKrw = 0
  let marketValueKrw = 0
  for (const p of livePositions(trader)) {
    const quantity = toNum(p.quantity) ?? 0
    const avg = toNum(p.avgPriceKrw) ?? 0
    const price = toPrice(quotes?.[p.symbol]?.price) ?? avg
    investedBasisKrw += quantity * avg
    marketValueKrw += quantity * price
  }
  const initialCashKrw = toNum(trader.account?.initialCashKrw) ?? toNum(trader.initialCashKrw) ?? 0
  const equityKrw = cashKrw + marketValueKrw
  const totalReturnPct = initialCashKrw > 0 ? round1(((equityKrw / initialCashKrw) - 1) * 100) : null
  return { cashKrw, investedBasisKrw, equityKrw, initialCashKrw, totalReturnPct }
}

// ───────────────────────────── 메인

export function buildTraderProfile(trader: LedgerTrader, options: BuildProfileOptions = {}): TraderProfile {
  const agent = PERSONA_AGENTS_INFO.find((a) => a.slug === trader.slug)
  if (!agent) throw new Error(`persona agent 없음: ${trader.slug}`)

  // 시간 오름차순(같은 시각이면 입력 순) — FIFO 와 '그날 첫 체결' 의 기준. 시각이 없는 로그는 통계에서 제외한다.
  const timed: Array<{ j: LedgerJudgment; ms: number }> = []
  for (const j of Array.isArray(trader.judgments) ? trader.judgments : []) {
    const ms = msOf(j)
    if (ms !== null) timed.push({ j, ms })
  }
  timed.sort((a, b) => a.ms - b.ms)
  const sorted = timed.map((t) => t.j)
  const firstLog = timed.length > 0 ? timed[0] : null
  const lastLog = timed.length > 0 ? timed[timed.length - 1] : null

  // 시작일·기준일 — 시작일은 account.createdAt 의 KST 날짜(없으면 첫 로그), 기준일은 options.today → 마지막 로그 날짜 → 시작일
  const createdAtMs = parseMs(trader.account?.createdAt)
  const startDateMs = createdAtMs ?? firstLog?.ms ?? null
  const startDate = startDateMs === null ? null : kstDateOfMs(startDateMs)
  const today = normalizeDate(options.today) ?? (lastLog ? kstDateOfMs(lastLog.ms) : null) ?? startDate

  // 시작 시각 — account.createdAt, 없으면 첫 로그
  const startedAt =
    createdAtMs !== null
      ? trader.account?.createdAt ?? null
      : firstLog
        ? atOf(firstLog.j) || null
        : null

  // 체결 재구성 — 체결 원본(orders) 우선, 없으면 판단 로그(창 잘림 가능 → truncated)
  const { rows, openedAtBySymbol, truncated } = reconstructTrades(trader, timed)
  const basis = Array.isArray(trader.orders) && trader.orders.length > 0 ? 'orders' : 'journal'
  const names = positionNames(trader)
  const trades = rows.map((r) => r.trade)
  const buyTrades = trades.filter((t) => t.side === 'buy')
  const sells = trades.filter((t) => t.side === 'sell')

  // 보유 — 평단·시세·손익. 시세가 없으면 손익은 null(평단 평가는 performance 에서만 한다)
  const quotePrice = (symbol: string): number | null => toPrice(options.quotes?.[symbol]?.price)
  const positions = livePositions(trader)
  const holdings: HoldingView[] = positions.map((p) => {
    const quantity = toNum(p.quantity) ?? 0
    const avg = toNum(p.avgPriceKrw) ?? 0
    const current = quotePrice(p.symbol)
    const openedAt = openedAtBySymbol.get(p.symbol) ?? null
    return {
      symbol: p.symbol,
      name: p.name ?? p.symbol,
      quantity,
      avgPriceKrw: avg,
      currentPriceKrw: current,
      pnlPct: current !== null && avg > 0 ? round1(((current - avg) / avg) * 100) : null,
      pnlKrw: current !== null ? (current - avg) * quantity : null,
      openedAt,
      holdTradingDays: openedAt !== null && today !== null ? tradingDayCount(openedAt, today) : null,
    }
  })

  // performance — 모든 보유에 시세가 있으면 'live', 하나라도 없으면 'cost'
  const valuation = valueAccount(trader, options.quotes)
  const valuationNote: 'live' | 'cost' = positions.every((p) => quotePrice(p.symbol) !== null) ? 'live' : 'cost'
  const unrealizedPnlKrw = holdings.length > 0 ? holdings.reduce((sum, h) => sum + (h.pnlKrw ?? 0), 0) : null
  const unrealizedPct =
    unrealizedPnlKrw !== null && valuation.investedBasisKrw > 0
      ? round1((unrealizedPnlKrw / valuation.investedBasisKrw) * 100)
      : null
  const realizedTotalKrw = sells.reduce((sum, t) => sum + (t.realizedPnlKrw ?? 0), 0)

  // record — 매도의 실현손익 부호로 승패(0 은 어느 쪽도 아니다). 짝이 없은 매도는 승패에서 뺀다
  const wins = sells.filter((t) => (t.realizedPnlKrw ?? 0) > 0)
  const losses = sells.filter((t) => (t.realizedPnlKrw ?? 0) < 0)
  const decided = wins.length + losses.length
  const scoredSells = sells.filter((t) => t.realizedPnlKrw !== null)
  const byPnlDesc = (a: Trade, b: Trade): number => (b.realizedPnlKrw ?? 0) - (a.realizedPnlKrw ?? 0)
  const biggestWin = wins.length > 0 ? wins.slice().sort(byPnlDesc)[0] : null
  const biggestLoss = losses.length > 0 ? losses.slice().sort(byPnlDesc)[losses.length - 1] : null

  // reportCard.rules — fact.rule 이 있는 로그를 id 별로 묶는다. forced 는 forced 에 세고 kept 에도 포함,
  // 'sticky'(주사위 안 돌린 본전 재물림 — 행동 없음)는 발화가 아니라 어디에도 세지 않는다. fired 많은 순, 같으면 먼저 발화한 순.
  type RuleAcc = { id: string; label: string | null; fired: number; kept: number; missed: number; forced: number; first: number }
  const accById = new Map<string, RuleAcc>()
  sorted.forEach((j, idx) => {
    const rule = ruleOf(j)
    if (!rule || rule.draw === 'sticky') return
    let acc = accById.get(rule.id)
    if (!acc) {
      acc = { id: rule.id, label: null, fired: 0, kept: 0, missed: 0, forced: 0, first: idx }
      accById.set(rule.id, acc)
    }
    acc.fired += 1
    if (!acc.label && rule.label) acc.label = rule.label
    if (rule.draw === 'kept') acc.kept += 1
    else if (rule.draw === 'forced') {
      acc.forced += 1
      acc.kept += 1
    } else if (rule.draw === 'wavered') acc.missed += 1
  })
  const rules: RuleStat[] = [...accById.values()]
    .sort((a, b) => b.fired - a.fired || a.first - b.first)
    .map((acc) => ({
      id: acc.id,
      label: acc.label ?? acc.id,
      fired: acc.fired,
      kept: acc.kept,
      missed: acc.missed,
      forced: acc.forced,
      keepPct: acc.fired > 0 ? round1((acc.kept / acc.fired) * 100) : null,
      declaredKeepPct: declaredKeepPctOf(agent, acc.id),
    }))

  // reportCard.breakeven — arrivals(발화 수, sticky 재물림 제외)·exited(kept 인 매도 체결)·stayed(wavered)
  const breakevenLogs = sorted.filter((j) => {
    const rule = ruleOf(j)
    return rule?.id === 'breakeven' && rule.draw !== 'sticky'
  })
  const exited = breakevenLogs.filter((j) => ruleOf(j)?.draw === 'kept' && j.decision === 'sell' && isFilled(j)).length
  const stayed = breakevenLogs.filter((j) => ruleOf(j)?.draw === 'wavered').length
  const declaredExit = toNum(agent.ruleParams.breakevenExitPct)

  // reportCard.avgDown — 물타기 매수 체결 수(rule id avgDown·overshoot, 규칙 정보가 없으면 직전 평단보다 싼 추가 매수),
  // 한도 초과(overshoot) 매수 체결 수, 불타기(직전 평단보다 비싼 추가 매수)는 addOns 로 따로
  const buyRows = rows.filter((r) => r.trade.side === 'buy')
  const avgDownCount = buyRows.filter((r) => r.avgDown).length
  const addOns = buyRows.filter((r) => r.addOn && !r.avgDown).length
  const overshoots = buyRows.filter((r) => r.ruleId === 'overshoot').length

  // reportCard.deepscan — 서로 다른 (symbol, KST 날짜) 수, 최근 30일, 순간 목록(날짜 내림차순)
  const momentRows: Array<DeepscanMoment & { ms: number }> = []
  const useKeys = new Set<string>()
  for (const { j, ms } of timed) {
    const ds = deepscanOf(j)
    const symbol = j.symbol
    if (!ds || !symbol) continue
    const date = kstDateOfMs(ms)
    useKeys.add(`${date}|${symbol}`)
    momentRows.push({
      at: atOf(j),
      date,
      symbol,
      name: nameOf(j, names),
      heroScore: heroScoreOf(j),
      tier: ds.tier,
      jongsu: ds.jongsu,
      ms,
    })
  }
  momentRows.sort((a, b) => b.date.localeCompare(a.date) || b.ms - a.ms || a.symbol.localeCompare(b.symbol))
  const moments: DeepscanMoment[] = momentRows.map((m) => ({
    at: m.at,
    date: m.date,
    symbol: m.symbol,
    name: m.name,
    heroScore: m.heroScore,
    tier: m.tier,
    jongsu: m.jongsu,
  }))
  // '오늘부터 30일 이내' — run-turn-live.mjs 의 cutoff 관례(today − 30일, 이상)
  const cutoff = today !== null ? shiftDate(today, -30) : null
  const uses30d = cutoff === null ? 0 : [...useKeys].filter((key) => key.slice(0, 10) >= cutoff).length

  // rivals — RIVAL_PAIRS 에서 내 짝을 찾아 시세 없이(평단) 평가. 원장에 없으면 수익률 null
  const rivals: RivalView[] = []
  for (const [a, b] of RIVAL_PAIRS) {
    const other = a === trader.slug ? b : b === trader.slug ? a : null
    if (!other) continue
    const info = PERSONA_AGENTS_INFO.find((x) => x.slug === other)
    const ledger = options.allTraders?.find((t) => t.slug === other)
    rivals.push({
      slug: other,
      name: info?.name ?? other,
      emoji: info?.emoji ?? '',
      type: info?.type ?? '',
      tagline: info?.tagline ?? '',
      totalReturnPct: ledger ? valueAccount(ledger).totalReturnPct : null,
    })
  }

  // 오늘의 한마디 — statusMessage.text 가 있을 때만
  const word = trader.statusMessage?.text ?? null
  const todayWord = word && word.trim() ? { text: word, at: trader.statusMessage?.at ?? null } : null

  return {
    agent,
    startedAt,
    todayWord,
    performance: {
      initialCashKrw: valuation.initialCashKrw,
      cashKrw: valuation.cashKrw,
      investedBasisKrw: valuation.investedBasisKrw,
      equityKrw: valuation.equityKrw,
      totalReturnPct: valuation.totalReturnPct,
      realizedPnlKrw: realizedTotalKrw,
      unrealizedPnlKrw,
      unrealizedPct,
      valuationNote,
      basis,
      tradingDays: startDate !== null && today !== null ? tradingDayCount(startDate, today) : 0,
    },
    record: {
      buys: buyTrades.length,
      sells: sells.length,
      wins: wins.length,
      losses: losses.length,
      winRate: decided > 0 ? round1((wins.length / decided) * 100) : null,
      avgWinPct: meanRounded(wins.map((t) => t.realizedPnlPct)),
      avgLossPct: meanRounded(losses.map((t) => t.realizedPnlPct)),
      avgHoldTradingDays: meanRounded(scoredSells.map((t) => t.holdTradingDays)),
      biggestWin,
      biggestLoss,
      forcedLiquidations: rows.filter((r) => r.trade.side === 'sell' && r.ruleId === 'forcedLiquidation').length,
    },
    reportCard: {
      rules,
      breakeven: {
        arrivals: breakevenLogs.length,
        exited,
        stayed,
        exitPct: exited + stayed > 0 ? round1((exited / (exited + stayed)) * 100) : null,
        declaredExitPct: declaredExit === null ? null : round1(declaredExit * 100),
      },
      avgDown: {
        count: avgDownCount,
        declaredMax: toNum(agent.ruleParams.avgDownMax),
        overshoots,
        addOns,
      },
      deepscan: {
        tier: agent.deepscanTier,
        uses: useKeys.size,
        uses30d,
        moments,
      },
      truncated,
    },
    trades,
    timeline: groupJudgmentsByDay(sorted),
    holdings,
    rivals,
    newsReactions: options.newsReactions ?? [],
  }
}
