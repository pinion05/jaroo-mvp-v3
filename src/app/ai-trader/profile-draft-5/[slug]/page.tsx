// AI 트레이더 프로필 시안 5 — "매매 일기"(일기·로그 중심형). 날짜가 탐색 축이다.
// 수익 달력에서 날짜를 고르면 그날의 판단(매수·매도·관망)이 일기처럼 펼쳐진다.
// Next 16.2.3 — dynamic route 의 params 는 Promise 다(`await params`).
import { notFound } from 'next/navigation'
import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftNav } from '@/components/ai-trader-profile-draft-nav'
import { loadDraftProfile } from '@/lib/ai-trader/profile-draft-data'
import { DiaryExplorer } from './diary-explorer'
import { Disclaimer, EmptyRecord, HeaderSection, HoldingsSection, RivalsSection, StatTiles } from './diary-sections'
import { ReportCard } from './report-card'
import { buildDiaryViews } from './diary-views'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  // 시안 페이지는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  const { profile } = data
  const { calendar, days } = buildDiaryViews(profile)
  const holdings = (
    <HoldingsSection holdings={profile.holdings} valuationNote={profile.performance.valuationNote} />
  )

  return (
    <JarooShell title={`${profile.agent.name} 프로필`} subtitle="시안 5 · 매매 일기" backHref="/ai-trader/profile-drafts">
      <ProfileDraftNav slug={slug} draftId={5} />
      <HeaderSection profile={profile} />
      <StatTiles profile={profile} />
      {calendar ? (
        <DiaryExplorer calendar={calendar} days={days}>
          {holdings}
        </DiaryExplorer>
      ) : (
        <>
          <EmptyRecord />
          {holdings}
        </>
      )}
      <ReportCard reportCard={profile.reportCard} />
      <RivalsSection rivals={profile.rivals} />
      <Disclaimer />
    </JarooShell>
  )
}
