// AI 트레이더 프로필 시안 3 · 선수 기록카드(성적표 중심). 390px 모바일 한 페이지.
// 성격 성적표가 첫 화면에 오도록 히어로·3타일을 compact 하게, 토글(일지 펼침)만 클라이언트로 분리했다.
import { notFound } from 'next/navigation'
import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftNav } from '@/components/ai-trader-profile-draft-nav'
import { DRAFT_SLUGS, loadDraftProfile, type DraftProfile } from '@/lib/ai-trader/profile-draft-data'
import { Awards, AvgDownRow, BreakevenBar, DeepscanRow, Disclaimer, Hero, LastTrades, ReportCard, Rivals, StatTiles } from './sections'
import { TimelineLog } from './timeline-log'

/** 시즌 순위 — 11명 전부 불러와 totalReturnPct 내림차순(null 은 뒤). */
function seasonRank(slug: string): { rank: number | null; of: number } {
  const rows = DRAFT_SLUGS.map((s) => loadDraftProfile(s)).filter((p): p is DraftProfile => p !== null)
  rows.sort((a, b) => {
    const x = a.profile.performance.totalReturnPct
    const y = b.profile.performance.totalReturnPct
    if (x === null) return y === null ? 0 : 1
    if (y === null) return -1
    return y - x
  })
  const idx = rows.findIndex((p) => p.profile.agent.slug === slug)
  return { rank: idx === -1 ? null : idx + 1, of: rows.length }
}

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  // 시안 페이지는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  const { profile } = data
  const { rank, of } = seasonRank(slug)
  const recentDays = [...profile.timeline].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 7)

  return (
    <JarooShell title={`${profile.agent.name} 프로필`} subtitle="시안 3 · 선수 기록카드" backHref="/ai-trader/profile-drafts">
      <ProfileDraftNav slug={slug} draftId={3} />
      <Hero profile={profile} rank={rank} of={of} />
      <StatTiles profile={profile} />
      <ReportCard profile={profile} />
      <BreakevenBar profile={profile} />
      <AvgDownRow profile={profile} />
      <DeepscanRow profile={profile} />
      <Awards profile={profile} />
      <LastTrades profile={profile} />
      <TimelineLog days={recentDays} />
      <Rivals profile={profile} />
      <Disclaimer />
    </JarooShell>
  )
}
