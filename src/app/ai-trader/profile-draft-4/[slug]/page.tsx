import { notFound } from 'next/navigation'
import { ScanSearch } from 'lucide-react'
import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftNav } from '@/components/ai-trader-profile-draft-nav'
import { DRAFT_RIVAL_PAIRS, PERSONA_BY_SLUG, loadDraftProfile } from '@/lib/ai-trader/profile-draft-data'
import type { RivalView } from '@/lib/ai-trader/profile-types'
import { ClampText, RuleList, SummaryAccordion } from './expandable'
import {
  CharacterHeader,
  HoldingsStrip,
  NewsReactionCards,
  PrevNextCharacters,
  RivalCard,
  RuleKeepRows,
  SectionTitle,
  SummaryTiles,
} from './sections'

// 시안 4 — "11인 사전"(캐릭터 도감·인물 소개형). 모바일 390px 한 페이지.
// Next 16 dynamic route: params 는 Promise 다 — 반드시 await 한다.
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  // 시안 페이지는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  const { profile } = data
  const { agent, performance, record, reportCard, holdings } = profile

  // 같은 뉴스, 이 트레이더의 반응 — 내 반응이 없는 뉴스는 감추고 최대 3건.
  const newsCards = profile.newsReactions
    .flatMap((news) => {
      const mine = news.reactions.find((reaction) => reaction.slug === slug)
      return mine ? [{ news, mine }] : []
    })
    .slice(0, 3)

  // 라이벌 구도 — 이 slug 가 들어간 짝마다 카드. 원장이 비어 있으면 수익률은 null 로.
  const rivalCards = DRAFT_RIVAL_PAIRS.filter(([a, b]) => a === slug || b === slug).map(([a, b, description]) => {
    const other = a === slug ? b : a
    const info = PERSONA_BY_SLUG[other]
    const rival: RivalView = profile.rivals.find((r) => r.slug === other) ?? {
      slug: other,
      name: info?.name ?? other,
      emoji: info?.emoji ?? '',
      type: info?.type ?? '',
      tagline: info?.tagline ?? '',
      totalReturnPct: null,
    }
    return { rival, description }
  })

  return (
    <JarooShell title={`${agent.name} 프로필`} subtitle='시안 4 · 11인 사전' backHref='/ai-trader/profile-drafts'>
      <ProfileDraftNav slug={slug} draftId={4} />
      <article className='space-y-7'>
        {/* 1. 캐릭터 헤더 */}
        <CharacterHeader agent={agent} />

        {/* 2. 인물 소개 */}
        <section className='space-y-2'>
          <SectionTitle>인물 소개</SectionTitle>
          <ClampText text={agent.who} lines={4} />
          <div className='space-y-1 pt-2'>
            <p className='text-[12px] font-semibold text-[#5A6473]'>어떻게 고르나</p>
            <ClampText text={agent.entry} lines={2} />
          </div>
        </section>

        {/* 3. 이 사람의 규칙 */}
        <section className='space-y-2'>
          <SectionTitle>이 사람의 규칙</SectionTitle>
          <RuleList rules={agent.rulesText} limit={3} />
          <p className='flex items-start gap-1.5 text-[13px] leading-5 text-[#5A6473]'>
            <ScanSearch className='mt-0.5 size-3.5 shrink-0' aria-hidden='true' />
            <span>딥스크린은 — {agent.deepscanMoment}</span>
          </p>
        </section>

        {/* 4. 같은 뉴스, 이 트레이더의 반응 */}
        <section className='space-y-2'>
          <SectionTitle>같은 뉴스, 이 트레이더의 반응</SectionTitle>
          <NewsReactionCards items={newsCards} />
        </section>

        {/* 5. 라이벌 구도 */}
        <section className='space-y-2'>
          <SectionTitle>라이벌 구도</SectionTitle>
          {rivalCards.length === 0 ? (
            <p className='text-[13px] leading-5 text-[#6E7D91]'>아직 짝이 정해지지 않았어요</p>
          ) : (
            <div className='space-y-2'>
              {rivalCards.map(({ rival, description }) => (
                <RivalCard
                  key={rival.slug}
                  me={agent}
                  meReturn={performance.totalReturnPct}
                  rival={rival}
                  description={description}
                />
              ))}
            </div>
          )}
        </section>

        {/* 6. 성적 요약 (기본 펼침) */}
        <SummaryAccordion title='성적 요약'>
          <SummaryTiles
            totalReturnPct={performance.totalReturnPct}
            wins={record.wins}
            losses={record.losses}
            avgHoldTradingDays={record.avgHoldTradingDays}
          />
          <RuleKeepRows rules={reportCard.rules} />
        </SummaryAccordion>

        {/* 7. 지금 들고 있는 종목 */}
        <section className='space-y-2'>
          <SectionTitle>지금 들고 있는 종목</SectionTitle>
          <HoldingsStrip holdings={holdings} />
        </section>

        {/* 8. 이전 / 다음 캐릭터 */}
        <PrevNextCharacters slug={slug} />

        {/* 9. 고지 */}
        <p className='text-center text-[11px] leading-4 text-[#6E7D91]'>
          모의투자 기록이며 실제 투자 권유가 아닙니다.
        </p>
      </article>
    </JarooShell>
  )
}
