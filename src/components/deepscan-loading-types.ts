import type { ComponentType, ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'
import type { JarooDeepScanCommitteeAxis, JarooDeepScanRecoveryForecastBlock } from '../../packages/contracts/src/deepscan'
import {
  Activity,
  BadgeDollarSign,
  Brain,
  ChartCandlestick,
  Factory,
  Landmark,
  Radar,
  Scale,
  TrendingUp,
} from 'lucide-react'
import type { LoadingBriefingDailyRow, LoadingBriefingSnapshot, MoneyCurrency } from '@/lib/deepscan-briefing-snapshot'

export type { LoadingBriefingDailyRow, LoadingBriefingSnapshot, MoneyCurrency, JarooDeepScanCommitteeAxis }

export type DeepScanLoadingScreenProps = {
  name?: string
  /** 스펙 spec_v7 §4 손익 인트로 멘트(예: "삼성전자, 거의 본전이네요"). 없으면 기존 안내 문구. */
  introMention?: string | null
  identifier?: string
  market?: string
  instrumentKind?: string
  shares?: string | number
  averagePrice?: string | number
  averagePriceCurrency?: MoneyCurrency
  currentPrice?: string | number
  currentPriceCurrency?: MoneyCurrency
  usdKrwRate?: number | null
  tradingVolume?: string | number
  currentProfitRate?: string | number
  snapshotProfitRate?: string | number
  briefingSnapshot?: LoadingBriefingSnapshot | null
  /** 결과 payload의 원금회수 예측 블록 — 브리핑 배열 아이템(원금회수까지는 얼마나 걸릴까요?)의 최우선 소스 */
  payloadRecoveryForecast?: JarooDeepScanRecoveryForecastBlock | null
  findingProgress?: Partial<Record<FindingKey, FindingProgress>>
  committeeAxes?: JarooDeepScanCommitteeAxis[]
  quickFacts?: LoadingQuickFact[]
  performanceComment?: LoadingPerformanceComment
  visibleStageCount?: number
  arrivedStageKeys?: LoadingStageKey[]
  resultsReady?: boolean
  /** 스냅샷 캐시 재사용 여부 — 완료 카드 문구를 '실제 분석 도착' 대신 '저장 결과 불러오기'로 바꾼다 */
  snapshotCacheHit?: boolean
  /** 캐시된 스냅샷의 원본 분석 시각(ISO) */
  snapshotScannedAt?: string
  /** 저장된 팀 요약(스냅샷 payload.teamSummaries) — 요청(팀+inputKey)이 일치하면 씨드해 발사를 건너뛴다 */
  storedTeamSummaries?: Record<string, { inputKey: string; summary: string }> | null
  /** 팀 요약 영속화 대상 식별자 — 런 중 받은 문장을 스냅샷/기록에 저장하는 persist 엔드포인트용 */
  persistTarget?: { code?: string | null; ticker?: string | null } | null
  className?: string
  onBack?: () => void
  backHref?: string
  inlineResults?: ReactNode
  errorNotice?: { badge?: string; title: string; body: string } | null
  onRetry?: () => void
  /** 재시도가 무의미한 오류(크레딧 부족 등)의 1차 액션 — 링크 버튼으로 렌더 */
  errorPrimaryAction?: { label: string; href: string }
  /** 결과 화면 최상단 안내(스냅샷 출처 바 등) — 헤더와 본문 사이에 렌더 */
  headerNotice?: ReactNode
  /**
   * 위원 카드(세 팀) 바로 앞의 보조 슬롯 — AI 트레이더 보유 현황 카드.
   * 머리 슬롯(headerNotice)에 두면 모바일 자동 스크롤(위원 카드 따라가기)이 시작될 때 고정 헤더 밑으로
   * 지나가 버려서, 위원 카드 위에 둔다 — 자동 스크롤이 위원 카드를 비추는 동안 함께 보인다.
   */
  traderHolding?: ReactNode
}

export type CommitteeMemberState = 'done' | 'active' | 'wait'
export type CommitteeMemberIcon = ComponentType<{ className?: string; 'aria-hidden'?: boolean }>
export type FindingKey = 'quality' | 'timing' | 'position' | 'decision'
export type FindingProgressTone = 'active' | 'done' | 'warning'
export type FindingProgress = {
  badge: string
  body: string
  tone: FindingProgressTone
}

export type LoadingPerformanceComment = {
  asOf?: string
  body: string
  fullBody?: string
  lines?: string[]
}

export type LoadingQuickFact = {
  key: string
  category: string
  badge: string
  tone: 'info' | 'positive' | 'warning'
  body: string
  detail?: string
  indicator?: {
    positionPct: number
    markerLabel?: string
    deltaLabels?: string[]
    leftLabel: string
    rightLabel: string
  }
  consensus?: {
    targetPriceLabel: string
    currentPriceLabel?: string
    analystCountLabel?: string
    highTargetLabel?: string
    lowTargetLabel?: string
    summary?: string
    upsideLabel?: string
    upsidePct?: number
    opinionLabel?: string
    opinionScore?: number
    targetPriceValue?: number
    currentPriceValue?: number
    highTargetValue?: number
    lowTargetValue?: number
  }
}

export type LoadingStageKey = 'fundamentalTeam' | 'marketTeam' | 'contextTeam'
export type PlaceholderStageKey = `pendingStage${number}`
export type NarrativeCardKey = LoadingStageKey | PlaceholderStageKey
// NarrativeTone — 뱃지 색 계열:
//   positive: 완료·성공 (초록/어두운 초록) · rise: 국내 금융 상승 (빨강 — quickFact 전용)
export type NarrativeTone = 'positive' | 'rise' | 'warning' | 'neutral' | 'info'
export type CommitteeTeamMemberDefinition = {
  sourceMemberKey?: string | string[]
  sourceTitle: string | string[]
  alias: string
}
export type CommitteeTeamDefinition = {
  key: LoadingStageKey
  analystName: string
  description: string
  avatar: LucideIcon
  members: CommitteeTeamMemberDefinition[]
}
export type NarrativeCard = {
  key: NarrativeCardKey
  teamKey?: LoadingStageKey
  analystName: string
  description: string
  avatar: string | LucideIcon
  body: string
  tags: Array<{ text: string; tone: NarrativeTone }>
  statusLabel: string
  statusTone: NarrativeTone
  complete: boolean
  summarizable: boolean
  placeholder: boolean
}

export type TeamSummaryState = {
  inputKey: string
  status: 'loading' | 'success' | 'error'
  summary?: string
}

export type CompletionState = {
  ready: boolean
  eyebrow: string
  title: string
  body: string
}

// ─── Constants ───────────────────────────────────────────────────────────────

export const TODAY_BRIEFING_FIRST_REVEAL_SECONDS = 5
export const TODAY_BRIEFING_ITEM_REVEAL_INTERVAL_SECONDS = 5
export const TODAY_BRIEFING_SKELETON_SECONDS = 3
// 일반 종목의 스캔 완료 후 컨센서스(애널리스트 목표가) 데이터가 없을 때 오늘 브리핑에 내보내는 문구.
// 세 소비처(loading-screen·briefing-card·debug fixture)가 이 상수를 참조해 리터럴 드리프트를 막는다.
export const DEEPSCAN_CONSENSUS_EMPTY_STATE_TEXT = '증권사 목표가가 아직 없어요.'
export const COMPLETION_SOON_REVEAL_SECONDS = 43
export const TODAY_BRIEFING_ITEM_COUNT = 6
export const TODAY_BRIEFING_ITEM_SELECTOR = '[data-today-briefing-item="true"]'
export const DEEPSCAN_MOBILE_AUTO_SCROLL_QUERY = '(max-width: 640px)'
export const DEEPSCAN_AUTO_SCROLL_BOTTOM_GAP_PX = 16
export const TEAM_BRIDGE_REVEAL_SECONDS = 38
export const TEAM_BRIDGE_FINAL_MESSAGE_MIN_SECONDS = 30
export const TEAM_BRIDGE_DONE_SECONDS = COMPLETION_SOON_REVEAL_SECONDS + TEAM_BRIDGE_FINAL_MESSAGE_MIN_SECONDS
export const TEAM_SEQUENCE_COMPLETE_SECONDS = TEAM_BRIDGE_DONE_SECONDS + 8
export const TEAM_PRESENTATION_ORDER: LoadingStageKey[] = ['marketTeam', 'contextTeam', 'fundamentalTeam']
export const TEAM_REVEAL_SECONDS: Record<LoadingStageKey, number> = {
  marketTeam: TEAM_BRIDGE_DONE_SECONDS,
  contextTeam: TEAM_BRIDGE_DONE_SECONDS + 2.5,
  fundamentalTeam: TEAM_BRIDGE_DONE_SECONDS + 5,
}
export const TEAM_BRIDGE_STATUS_MESSAGES = [
  '증권사 리포트를 읽는 중…',
  '시장 흐름과 평단을 맞춰보는 중…',
  '세 팀이 의견을 정리하는 중…',
] as const
// 종합 결론 공개 시점(2026-10-29 사용자 지시) — 스캔 시작 기준 절대 시각(81s)이 아니라
// '위원(세 팀) 카드가 완전히 렌더링된 시점 + n초'를 기준으로 한다. 캐시 재사용처럼 위원 카드가
// 일찍 완성되는 흐름에서 결론이 81초까지 붙잡혀 있던 문제의 수정.
// 단, 오늘 브리핑 배열(5초 리듬 순차 공개)이 아직 진행 중이면 배열 완료도 함께 기다린다 —
// 결론이 목록 컴포넌트보다 먼저 나오는 기존 문제(2026-10-29 이전 지시)가 되돌아오지 않게.
export const TODAY_BRIEFING_ARRAY_COMPLETE_SECONDS = TODAY_BRIEFING_FIRST_REVEAL_SECONDS + TODAY_BRIEFING_ITEM_COUNT * TODAY_BRIEFING_ITEM_REVEAL_INTERVAL_SECONDS + TODAY_BRIEFING_SKELETON_SECONDS
export const CONCLUSION_REVEAL_DELAY_AFTER_TEAMS_SECONDS = 3
export const CONCLUSION_REVEAL_DELAY_AFTER_ARRAY_SECONDS = 2

// ─── Committee Members & Teams ───────────────────────────────────────────────

export const committeeMembers: ReadonlyArray<{ key: string; Icon: CommitteeMemberIcon; label: string; state: CommitteeMemberState }> = [
  { key: 'valuation', Icon: Scale, label: '가치\n분석가', state: 'active' },
  { key: 'growth', Icon: TrendingUp, label: '성장\n전략가', state: 'active' },
  { key: 'finance', Icon: Landmark, label: '재무\n감사관', state: 'active' },
  { key: 'chart', Icon: ChartCandlestick, label: '차트\n마스터', state: 'active' },
  { key: 'flow', Icon: Activity, label: '수급\n추적기', state: 'active' },
  { key: 'momentum', Icon: Radar, label: '모멘텀\n스카우터', state: 'active' },
  { key: 'sentiment', Icon: Brain, label: '심리\n분석AI', state: 'active' },
  { key: 'industry', Icon: Factory, label: '산업\n전문가', state: 'active' },
  { key: 'event', Icon: BadgeDollarSign, label: '이벤트\n스캐너', state: 'active' },
] as const

export const committeeTeams: readonly CommitteeTeamDefinition[] = [
  {
    key: 'fundamentalTeam',
    analystName: '가치·기본 팀',
    description: '가치 분석가 · 성장 전략가 · 재무 감사관',
    avatar: Landmark,
    members: [
      { sourceMemberKey: ['valuation', 'valuation'], sourceTitle: ['밸류에이션', '가격/NAV 단서', 'Valuation'], alias: '가치 분석가' },
      { sourceMemberKey: ['profitability', 'growth'], sourceTitle: ['수익성/기본체력', '상품 구조/운용 품질', 'Growth'], alias: '성장 전략가' },
      { sourceMemberKey: ['ownershipStability', 'profitability-quality'], sourceTitle: ['지분/안정성', '구성/분산 안정성', 'Profitability'], alias: '재무 감사관' },
    ],
  },
  {
    key: 'marketTeam',
    analystName: '시장·차트 팀',
    description: '차트 마스터 · 수급 추적기 · 모멘텀 스카우터',
    avatar: TrendingUp,
    members: [
      { sourceMemberKey: ['priceLocation', 'momentum'], sourceTitle: ['가격 위치', 'Momentum'], alias: '차트 마스터' },
      { sourceMemberKey: ['avgPriceGap', 'estimate-revision'], sourceTitle: ['평단 격차', 'Revision'], alias: '수급 추적기' },
      { sourceMemberKey: ['trend', 'event-risk'], sourceTitle: ['트렌드', '지수/가격 흐름', 'Event Risk'], alias: '모멘텀 스카우터' },
    ],
  },
  {
    key: 'contextTeam',
    analystName: '심리·환경 팀',
    description: '심리 분석AI · 산업 전문가 · 이벤트 스캐너',
    avatar: Brain,
    members: [
      { sourceMemberKey: ['holdingCompleteness', 'financial-safety'], sourceTitle: ['입력 완성도', 'Safety'], alias: '심리 분석AI' },
      { sourceMemberKey: ['upsideBuffer', 'ownership-flow'], sourceTitle: ['상방 버퍼', '상하방 여지', 'Ownership'], alias: '산업 전문가' },
      { sourceMemberKey: ['consensusMomentum', 'portfolio-fit'], sourceTitle: ['이벤트 스캐너', '컨센서스 모멘텀', '시장 신호/정보 밀도', '포지션 적합도'], alias: '이벤트 스캐너' },
    ],
  },
] as const

export const pendingCommitteeMemberCount = committeeMembers.length
export const COMMENT_LINE_MAX_LENGTH = 74
export const COMMENT_BODY_MAX_LENGTH = 168
