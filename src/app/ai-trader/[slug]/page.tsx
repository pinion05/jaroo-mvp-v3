import { redirect } from 'next/navigation'

import { TraderProfileScreen } from '@/components/ai-trader-profile/trader-profile-screen'
import { personaInfoOf } from '@/lib/ai-trader/trader-profile-path'

// AI 트레이더 개인 프로필(#408) — 인격 에이전트(11인, slug p-*)만. 정적 세그먼트(ledger·draft-*)가 우선이라 충돌 없음.
// 데모 캐릭터(chart-cok 등)와 모르는 slug 는 목록 페이지의 ?trader= 딥링크로 보낸다.
export default async function AiTraderProfilePage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params
  const info = personaInfoOf(slug)
  if (!info) redirect(`/ai-trader/ledger?trader=${encodeURIComponent(slug)}`)
  return <TraderProfileScreen slug={info.slug} />
}
