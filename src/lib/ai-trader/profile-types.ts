// AI 트레이더 프로필 — 계약(타입). 원장 데이터 → 통계 계산(profile-stats.ts) → 화면(프로필 페이지·시안).
// 원장 입력 모양은 /api/ai-trader/ledger 의 traders[] 항목과 같다(src/app/ai-trader/ledger/page.tsx 의
// Judgment·Position·Account·Trader). 이 파일은 타입만 둔다 — 화면·통계·목업이 모두 여기를 공유한다.

import type { PersonaAgentInfo } from './persona-agents.generated'

/** 판단 로그 한 건(ai-trader /judgments). 시각은 at 또는 loopAt(KST ISO). */
export type LedgerJudgment = {
  logId?: string
  at?: string
  loopAt?: string
  decision?: 'buy' | 'sell' | 'hold'
  symbol?: string | null
  symbolName?: string | null
  quantity?: number | null
  priceKrw?: number | null
  reasonCode?: string
  rationale?: string
  fact?: Record<string, unknown> | null
  orderId?: string | null
  orderStatus?: string | null
  errorMessage?: string | null
  order?: { orderId?: string | null; orderStatus?: string | null; errorMessage?: string | null }
}

export type LedgerPosition = {
  symbol: string
  name?: string | null
  quantity: number
  avgPriceKrw: number
  basisKrw?: number
}

export type LedgerAccount = {
  cashKrw: number
  initialCashKrw?: number
  positionCount?: number
  investedBasisKrw?: number
  realizedPnlTotalKrw?: number
  feeTotalKrw?: number
  createdAt?: string
}

export type LedgerTrader = {
  slug: string
  displayName: string
  temperament?: string | null
  narrativeGoal?: string | null
  principles?: string[]
  initialCashKrw?: number | null
  accountId?: string | null
  account?: LedgerAccount | null
  positions?: LedgerPosition[]
  judgments?: LedgerJudgment[]
  statusMessage?: { text?: string | null; at?: string | null; fallback?: boolean | null } | null
}

/** 종목 → 현재가(선택). 없으면 평단으로 평가한다(valuationNote: 'cost'). */
export type QuoteMap = Record<string, { price?: number | null }>

// ---------------------------------------------------------------- 계산 결과(화면이 읽는 모양)

/** 체결 하나 — 매수는 진입, 매도는 그 종목의 열린 매수 로트와 짝지어 실현손익을 낸다. */
export type Trade = {
  logId: string
  at: string
  date: string
  side: 'buy' | 'sell'
  symbol: string
  name: string
  quantity: number
  priceKrw: number
  amountKrw: number
  realizedPnlKrw: number | null
  realizedPnlPct: number | null
  holdTradingDays: number | null
  /** 산 이유(이 체결로 열린 포지션의 매수 판단 문구) — 매도 행에는 짝지은 매수의 이유 */
  entryReason: string | null
  reason: string
  /** 시스템이 정한 결정이면 "stop:kept" 같은 태그(fact.rule) */
  forcedBy: string | null
}

export type DayGroup = {
  date: string
  weekday: string
  items: LedgerJudgment[]
  filledBuys: number
  filledSells: number
  holds: number
  failed: number
  /** 그날 대표 서사 1~2줄(첫 체결·판단의 rationale), 없으면 null */
  headline: string | null
  summary: string
}

/** 규칙 하나의 성적 — 발화 횟수와 그중 지킨(원칙대로 행동한) 비율. */
export type RuleStat = {
  id: string
  label: string
  fired: number
  kept: number
  missed: number
  forced: number
  keepPct: number | null
  /** 카드에 선언된 확률(%) — PersonaRuleParams, 없으면 null */
  declaredKeepPct: number | null
}

export type DeepscanMoment = {
  at: string
  date: string
  symbol: string
  name: string
  heroScore: number | null
  tier: 'often' | 'sometimes' | 'rare' | null
  /** 존버 모드 — 쓴 시점의 목표가·목표일 */
  jongsu: { targetPrice: number | null; deadlineDate: string | null } | null
}

export type HoldingView = {
  symbol: string
  name: string
  quantity: number
  avgPriceKrw: number
  currentPriceKrw: number | null
  pnlPct: number | null
  pnlKrw: number | null
  openedAt: string | null
  holdTradingDays: number | null
}

export type RivalView = {
  slug: string
  name: string
  emoji: string
  type: string
  tagline: string
  totalReturnPct: number | null
}

/** "같은 뉴스, 11개의 반응" 한 건 */
export type NewsReaction = {
  id: string
  headline: string
  source: string
  at: string
  reactions: { slug: string; name: string; emoji: string; text: string }[]
}

export type TraderProfile = {
  agent: PersonaAgentInfo
  startedAt: string | null
  todayWord: { text: string; at: string | null } | null
  performance: {
    initialCashKrw: number
    cashKrw: number
    investedBasisKrw: number
    equityKrw: number
    totalReturnPct: number | null
    realizedPnlKrw: number
    unrealizedPnlKrw: number | null
    unrealizedPct: number | null
    valuationNote: 'live' | 'cost'
    tradingDays: number
  }
  record: {
    buys: number
    sells: number
    wins: number
    losses: number
    winRate: number | null
    avgWinPct: number | null
    avgLossPct: number | null
    avgHoldTradingDays: number | null
    biggestWin: Trade | null
    biggestLoss: Trade | null
    forcedLiquidations: number
  }
  reportCard: {
    rules: RuleStat[]
    breakeven: { arrivals: number; exited: number; stayed: number; exitPct: number | null; declaredExitPct: number | null }
    avgDown: { count: number; declaredMax: number | null; overshoots: number }
    deepscan: { tier: 'often' | 'sometimes' | 'rare'; uses: number; uses30d: number; moments: DeepscanMoment[] }
  }
  trades: Trade[]
  timeline: DayGroup[]
  holdings: HoldingView[]
  rivals: RivalView[]
  newsReactions: NewsReaction[]
}
