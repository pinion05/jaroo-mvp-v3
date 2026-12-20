// AI 트레이더 프로필 시안 5개의 공용 데이터 — 화면은 이 함수만으로 프로필을 만든다.
// 지금은 목업 원장(배포 전 검수용)을 쓰고, 11인 일일 턴이 돌면 같은 계약(LedgerTrader)으로 원장 스냅샷을 넘겨준다.
import { PERSONA_AGENTS_INFO, RIVAL_PAIRS } from './persona-agents.generated'
import { buildTraderProfile } from './profile-stats'
import { MOCK_NEWS_REACTIONS, MOCK_QUOTES, MOCK_TODAY, MOCK_TRADERS } from './profile-mock'
import type { LedgerTrader, TraderProfile } from './profile-types'

export type DraftProfile = { trader: LedgerTrader; profile: TraderProfile }

export const DRAFT_SLUGS: string[] = PERSONA_AGENTS_INFO.map((a) => a.slug)

export const isDraftSlug = (slug: string): boolean => PERSONA_AGENTS_INFO.some((a) => a.slug === slug)

/** slug → 인물 정보(내비 칩 표시용) */
export const PERSONA_BY_SLUG: Record<string, (typeof PERSONA_AGENTS_INFO)[number]> = Object.fromEntries(
  PERSONA_AGENTS_INFO.map((a) => [a.slug, a]),
)

/** 시안 기본 캐릭터 — 목업 데이터가 가장 풍부한 탑승이 */
export const DEFAULT_DRAFT_SLUG = 'p-topsungi'

export function loadDraftProfile(slug: string): DraftProfile | null {
  const trader = MOCK_TRADERS[slug]
  if (!trader) return null
  const profile = buildTraderProfile(trader, {
    quotes: MOCK_QUOTES,
    allTraders: Object.values(MOCK_TRADERS),
    today: MOCK_TODAY,
    newsReactions: MOCK_NEWS_REACTIONS,
  })
  return { trader, profile }
}

/** 라이벌 구도 전체(표시용) — [a, b, 설명] */
export const DRAFT_RIVAL_PAIRS = RIVAL_PAIRS

/** 시안 목록 — 번호·이름·한 줄 컨셉(레퍼런스 조사서 §3) */
export const PROFILE_DRAFTS = [
  { id: 1, key: 'a', name: '트레이더 인스타', concept: 'SNS 타임라인형 — 오늘의 한마디가 곧 피드. 말이 먼저 온다' },
  { id: 2, key: 'b', name: '명함', concept: '트레이더 카드형 — 수익률·곡선이 먼저, 나머지는 증빙' },
  { id: 3, key: 'c', name: '선수 기록카드', concept: '성적표 중심 — 성격 성적표(손절 지킴률·물타기·본전)가 첫 화면' },
  { id: 4, key: 'd', name: '11인 사전', concept: '캐릭터 도감형 — 대사·뉴스 반응·라이벌 구도로 둘러보기' },
  { id: 5, key: 'e', name: '매매 일기', concept: '일기·로그 중심 — 수익 달력에서 날짜를 골라 그날의 판단 읽기' },
] as const

export const draftPath = (id: number, slug: string) => `/ai-trader/profile-draft-${id}/${slug}`
