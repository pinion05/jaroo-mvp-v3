// AI 트레이더 개인 페이지 경로 — 인격 에이전트(slug p-*)만 개인 페이지, 데모 캐릭터는 목록 페이지의 딥링크를 쓴다(#408).
import { PERSONA_AGENTS_INFO } from './persona-agents.generated'

export const AI_TRADER_PROFILE_BASE_PATH = '/ai-trader'

export const isPersonaSlug = (slug: string): boolean => PERSONA_AGENTS_INFO.some((a) => a.slug === slug)

export const personaInfoOf = (slug: string) => PERSONA_AGENTS_INFO.find((a) => a.slug === slug) ?? null

/** 트레이더 하나를 볼 수 있는 주소 — 인격이면 개인 페이지, 아니면 목록의 ?trader= 딥링크 */
export function traderProfilePath(slug: string, ledgerPath = '/ai-trader/ledger'): string {
  return isPersonaSlug(slug) ? `${AI_TRADER_PROFILE_BASE_PATH}/${encodeURIComponent(slug)}` : `${ledgerPath}?trader=${encodeURIComponent(slug)}`
}
