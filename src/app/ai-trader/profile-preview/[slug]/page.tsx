import { notFound } from 'next/navigation'

import { TraderProfileScreen } from '@/components/ai-trader-profile/trader-profile-screen'
import { loadDraftProfile } from '@/lib/ai-trader/profile-draft-data'

// 확정본 프로필의 개발용 미리보기 — 목업 원장(11/24~12/18)으로 그린다. 운영 빌드에서는 404.
export default async function AiTraderProfilePreviewPage({ params }: { params: Promise<{ slug: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  return <TraderProfileScreen slug={slug} initialData={{ trader: data.trader, profile: data.profile }} subtitle="미리보기 · 샘플 데이터" />
}
