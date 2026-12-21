// AI 트레이더 프로필 시안 2 '명함'(트레이더 카드·수익 인증형) — 수익률·곡선이 먼저, 나머지는 증빙.
// 서버 컴포넌트가 데이터를 계산해 클라이언트(세그먼트·아코디언·탭)에는 문자열·숫자·ReactNode 만 넘긴다.
// Next 16: params 는 Promise 라 await 한다(node_modules/next/dist/docs dynamic-routes.md).
import { notFound } from 'next/navigation'
import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftNav } from '@/components/ai-trader-profile-draft-nav'
import { loadDraftProfile } from '@/lib/ai-trader/profile-draft-data'
import { buildHoldingRows, buildPeriodViews } from '@/components/ai-trader-profile/card/card-utils'
import { Disclaimer, MetricsGrid, OtherTraders, ProfileHeader, ReturnHero, RivalCompare, SectionLabel } from '@/components/ai-trader-profile/card/card-sections'
import { HoldingsAccordion } from '@/components/ai-trader-profile/card/holdings-accordion'
import { PeriodPanel } from '@/components/ai-trader-profile/card/period-panel'
import { ProfileTabs } from '@/components/ai-trader-profile/card/profile-tabs'
import { ReportCardPanel, TradesPanel, WordPanel } from '@/components/ai-trader-profile/card/tab-panels'

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  // 시안 페이지는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  const { profile } = data

  return (
    <JarooShell title={`${profile.agent.name} 프로필`} subtitle="시안 2 · 명함" backHref="/ai-trader/profile-drafts">
      <ProfileDraftNav slug={slug} draftId={2} />

      <ProfileHeader profile={profile} />
      <ReturnHero profile={profile} />
      <PeriodPanel periods={buildPeriodViews(profile)} />

      <section className="space-y-2">
        <SectionLabel>지표</SectionLabel>
        <MetricsGrid profile={profile} />
      </section>

      <section className="space-y-2">
        <SectionLabel right="행을 누르면 산 이유">보유 종목</SectionLabel>
        <HoldingsAccordion rows={buildHoldingRows(profile)} />
      </section>

      <ProfileTabs
        tabs={[
          { key: 'trades', label: '거래 내역', count: profile.trades.length, panel: <TradesPanel trades={profile.trades} /> },
          { key: 'report', label: '성적표', panel: <ReportCardPanel profile={profile} /> },
          { key: 'word', label: '한마디', panel: <WordPanel profile={profile} /> },
        ]}
      />

      <section className="space-y-2">
        <SectionLabel right="가운데가 0% · 같은 축">라이벌 비교</SectionLabel>
        <RivalCompare profile={profile} />
      </section>

      <section className="space-y-2">
        <SectionLabel>다른 트레이더</SectionLabel>
        <OtherTraders slug={slug} />
      </section>

      <Disclaimer />
    </JarooShell>
  )
}
