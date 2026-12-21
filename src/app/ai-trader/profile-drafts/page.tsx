import { notFound } from 'next/navigation'

import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftGallery } from '@/components/ai-trader-profile-draft-gallery'

// AI 트레이더 프로필 시안 갤러리 — 5개 시안(#408)을 같은 캐릭터로 나란히 검수한다.
export default async function AiTraderProfileDraftsPage({
  searchParams,
}: {
  searchParams: Promise<{ slug?: string }>
}) {
  // 시안 갤러리는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await searchParams
  return (
    <JarooShell title="AI 트레이더 · 프로필 시안" subtitle="시안 5종 · 샘플 데이터" backHref="/ai-trader/ledger">
      <ProfileDraftGallery initialSlug={slug} />
    </JarooShell>
  )
}
