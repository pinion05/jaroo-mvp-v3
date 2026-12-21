import type { Metadata } from 'next'
import { redirect } from 'next/navigation'

import { TraderProfileScreen } from '@/components/ai-trader-profile/trader-profile-screen'
import { personaInfoOf } from '@/lib/ai-trader/trader-profile-path'

// AI 트레이더 개인 프로필(#408) — 인격 에이전트(11인, slug p-*)만. 정적 세그먼트(ledger·draft-*)가 우선이라 충돌 없음.
// 데모 캐릭터(chart-cok 등)와 모르는 slug 는 목록 페이지의 ?trader= 딥링크로 보낸다.
// Next 16: params 는 Promise 라 await 한다(node_modules/next/dist/docs/01-app/03-api-reference/04-functions/generate-metadata.md).
/** 인격 프로필의 <title>·description — 인격이 아닌 slug 는 페이지가 목록으로 보내므로 루트 기본값을 쓴다 */
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params
  const info = personaInfoOf(slug)
  if (!info) return {}
  return {
    title: `${info.name} 프로필 · Jaroo`,
    description: `${info.type} — ${info.tagline}`,
  }
}

export default async function AiTraderProfilePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const info = personaInfoOf(slug)
  if (!info) redirect(`/ai-trader/ledger?trader=${encodeURIComponent(slug)}`)
  return <TraderProfileScreen slug={info.slug} />
}
