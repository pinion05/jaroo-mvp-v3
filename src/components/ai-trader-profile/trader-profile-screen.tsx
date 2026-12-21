'use client'

// AI 트레이더 개인 프로필 화면(확정본 — #408). 원장을 받아와 합본(시안 1 "트레이더 인스타" + 시안 2 "명함")을 그린다.
//   /ai-trader/[slug]                실제 원장(/api/ai-trader/ledger) + 현재가(/api/quotes/current)
//   /ai-trader/profile-preview/[slug] 개발용 미리보기 — initialData(목업 원장)를 넘겨 받아온 것처럼 그린다
// 상태: loading(스켈레톤) → error | prestart(첫 매매 전) | ready. 날짜 문자열은 로드 뒤에만 만든다(하이드레이션 불일치 방지).
import { useEffect, useState } from 'react'

import { JarooShell } from '@/components/jaroo-shell'
import { HoldingsAccordion } from '@/components/ai-trader-profile/card/holdings-accordion'
import { PeriodPanel } from '@/components/ai-trader-profile/card/period-panel'
import { MetricsGrid, OtherTraders, ReturnHero, SectionLabel } from '@/components/ai-trader-profile/card/card-sections'
import { TradesPanel } from '@/components/ai-trader-profile/card/tab-panels'
import { buildHoldingRows, buildPeriodViews } from '@/components/ai-trader-profile/card/card-utils'
import { FeedTab } from '@/components/ai-trader-profile/sns/feed'
import { Highlights } from '@/components/ai-trader-profile/sns/highlights'
import { Disclaimer, IdentityHeader, NewsReactionCards, PinnedTodayWord, ReportCardPanel, RivalCard } from '@/components/ai-trader-profile/sns/sections'
import { ProfileTabs, type ProfileTab } from '@/components/ai-trader-profile/sns/tabs'
import { personaInfoOf, traderProfilePath } from '@/lib/ai-trader/trader-profile-path'
import { buildTraderProfile } from '@/lib/ai-trader/profile-stats'
import { fetchLedgerTraders, fetchQuoteMap, fetchTraderWithJournal, kstDateString } from '@/lib/ai-trader/profile-loader'
import type { LedgerAccount, LedgerTrader, TraderProfile } from '@/lib/ai-trader/profile-types'
import { buildProfileView, startedLabelOf } from './profile-view'

export type ProfileScreenData = { trader: LedgerTrader; profile: TraderProfile }

type Phase =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'prestart'; account: LedgerAccount | null }
  | { kind: 'ready'; data: ProfileScreenData }

type Props = {
  slug: string
  /** 미리보기용 — 있으면 원장을 받아오지 않고 이 데이터로 그린다 */
  initialData?: ProfileScreenData
  subtitle?: string
}

export function TraderProfileScreen({ slug, initialData, subtitle }: Props) {
  const info = personaInfoOf(slug)
  const [phase, setPhase] = useState<Phase>(() => (initialData ? { kind: 'ready', data: initialData } : { kind: 'loading' }))
  // "다시 시도" — 토큰을 올려 같은 slug 로 fetch effect 를 다시 돌린다(initialData 가 있으면 effect 가 건너뛴다).
  const [retryToken, setRetryToken] = useState(0)
  const retry = () => {
    setPhase({ kind: 'loading' })
    setRetryToken((token) => token + 1)
  }

  useEffect(() => {
    if (initialData) return
    const controller = new AbortController()
    void (async () => {
      try {
        const ledger = await fetchLedgerTraders(controller.signal)
        // 이 트레이더의 판단 로그는 목록(30건)이 아니라 전체(300건)로 — 승패 재구성·성적표에 과거가 필요하다
        const trader =
          (await fetchTraderWithJournal(slug, 500, controller.signal).catch(() => null)) ??
          ledger.traders.find((t) => t.slug === slug) ??
          null
        // 계좌가 있어도 판단 로그가 0건이면 '첫 매매 전'이다 — 0%·0원 빈 통계 대신 규칙 소개를 보여준다
        if (!trader || !trader.account || (trader.judgments?.length ?? 0) === 0) {
          setPhase({ kind: 'prestart', account: trader?.account ?? null })
          return
        }
        // 시세는 실패해도 화면은 나온다 — 평단 기준 평가(valuationNote 'cost')로 떨어진다
        const quotes = await fetchQuoteMap((trader.positions ?? []).map((p) => p.symbol), controller.signal)
          .then((r) => r.quotes)
          .catch(() => ({}))
        if (controller.signal.aborted) return
        const profile = buildTraderProfile(trader, { quotes, allTraders: ledger.traders, today: kstDateString(), newsReactions: [] })
        setPhase({ kind: 'ready', data: { trader, profile } })
      } catch (e) {
        if (controller.signal.aborted) return
        setPhase({ kind: 'error', message: e instanceof Error ? e.message : String(e) })
      }
    })()
    return () => controller.abort()
  }, [slug, initialData, retryToken])

  if (!info) return null // 라우트가 인격 에이전트가 아닌 slug 는 목록으로 보낸다
  const title = `${info.name} 프로필`

  return (
    <JarooShell title={title} subtitle={subtitle ?? '모의투자 · 매일 16:45 갱신'} backHref="/ai-trader/ledger">
      {phase.kind === 'loading' ? <ProfileSkeleton name={info.name} emoji={info.emoji} /> : null}
      {phase.kind === 'error' ? (
        <section
          title={phase.message}
          className="rounded-[14px] border border-[#E8EAEE] bg-white p-6 text-[14px] leading-6 text-[#5A6473]"
        >
          <p className="font-bold text-[#0F1419]">원장 서비스에 닿지 않습니다</p>
          {/* 원시 에러 메시지(Failed to fetch 등)는 화면에 내보내지 않고 섹션의 title 로만 남긴다 */}
          <p className="mt-1">일시적인 오류일 수 있어요. 다시 시도해 주세요.</p>
          <button
            type="button"
            onClick={retry}
            className="mt-3 rounded-[10px] border border-[#E8EAEE] bg-white px-3.5 py-2 text-[13px] font-bold text-[#0F1419] transition-colors hover:bg-[#F7F9FC] active:bg-[#EFF1F4]"
          >
            다시 시도
          </button>
        </section>
      ) : null}
      {phase.kind === 'prestart' ? (
        <PrestartBody name={info.name} emoji={info.emoji} type={info.type} quote={info.quotes[0] ?? null} rules={info.rulesText} deepscanMoment={info.deepscanMoment} slug={slug} initialCashKrw={phase.account?.initialCashKrw ?? null} />
      ) : null}
      {phase.kind === 'ready' ? <ReadyBody slug={slug} data={phase.data} /> : null}
    </JarooShell>
  )
}

// ---------------------------------------------------------------- 정상 상태 — 합본

function ReadyBody({ slug, data }: { slug: string; data: ProfileScreenData }) {
  const { profile } = data
  const { agent, performance } = profile
  const view = buildProfileView(slug, profile)

  const tabs: ProfileTab[] = [
    { key: 'word', label: '한마디', panel: <FeedTab days={view.feedDays} /> },
    {
      key: 'report',
      label: '성적표',
      panel: (
        <div className="space-y-4">
          <MetricsGrid profile={profile} />
          <ReportCardPanel rules={view.ruleRows} lines={view.recordLines} />
        </div>
      ),
    },
    {
      key: 'holdings',
      label: '보유·거래',
      panel: (
        <div className="space-y-2">
          <SectionLabel right="행을 누르면 산 이유">보유 종목</SectionLabel>
          <HoldingsAccordion rows={buildHoldingRows(profile)} />
          <SectionLabel>거래 내역</SectionLabel>
          <TradesPanel trades={profile.trades} />
        </div>
      ),
    },
  ]

  return (
    <article className="space-y-5">
      <IdentityHeader
        name={agent.name}
        emoji={agent.emoji}
        type={agent.type}
        quote={agent.quotes[0] ?? null}
        meta={`${startedLabelOf(profile)} · 판단 ${view.judgmentCount}건`}
      />

      {profile.todayWord ? <PinnedTodayWord label={view.todayWordLabel} text={profile.todayWord.text} /> : null}

      <div className="space-y-1.5">
        <ReturnHero profile={profile} />
        {/* 계산 근거 — 체결 원장이 아니라 판단 기록 기준이거나 기록 창을 넘었으면 독자에게 밝힌다 */}
        {performance.basis === 'journal' || profile.reportCard.truncated ? (
          <div className="space-y-0.5 text-[11.5px] leading-4 text-[#5A6473]">
            {performance.basis === 'journal' ? <p>체결 원장 대신 최근 판단 기록으로 계산했어요</p> : null}
            {profile.reportCard.truncated ? <p>기록 창을 넘어 일부 수치가 최근 기준이에요</p> : null}
          </div>
        ) : null}
      </div>
      <PeriodPanel periods={buildPeriodViews(profile)} />

      <Highlights items={view.highlights} />

      <ProfileTabs tabs={tabs}>
        <RivalCard
          me={{ name: agent.name, emoji: agent.emoji, returnPct: performance.totalReturnPct, note: '나' }}
          rival={view.rival}
          href={view.rival ? traderProfilePath(view.rival.slug) : null}
        />
        {view.newsCards.length > 0 ? <NewsReactionCards items={view.newsCards} /> : null}
        <Disclaimer />
      </ProfileTabs>
    </article>
  )
}

// ---------------------------------------------------------------- 시작 전(첫 매매 전) · 로딩

function PrestartBody({
  name, emoji, type, quote, rules, deepscanMoment, slug, initialCashKrw,
}: {
  name: string
  /** 계좌가 이미 열려 있으면 시작 자금(원) — 없으면 계좌 개설 전 */
  initialCashKrw: number | null
  emoji: string
  type: string
  quote: string | null
  rules: string[]
  deepscanMoment: string
  slug: string
}) {
  return (
    <article className="space-y-5">
      <IdentityHeader name={name} emoji={emoji} type={type} quote={quote} meta="첫 매매 전" />
      <section className="rounded-[16px] border border-[#E8EAEE] bg-[#F7F9FC] px-4 py-4">
        <p className="text-[14px] font-bold text-[#0F1419]">아직 첫 매매 전이에요</p>
        <p className="mt-1 text-[13px] leading-5 text-[#5A6473]">
          {initialCashKrw ? `계좌 ${Math.round(initialCashKrw / 10_000).toLocaleString('en-US')}만원이 준비됐어요. ` : ''}
          영업일 16:45에 첫 판단이 기록되면 이 페이지에 쌓여요.
        </p>
      </section>
      <section className="space-y-2">
        <SectionLabel>이 사람의 규칙</SectionLabel>
        <ul className="space-y-1.5 rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3.5">
          {rules.map((line) => (
            <li key={line} className="text-[13px] leading-5 text-[#0F1419]">
              · {line}
            </li>
          ))}
          <li className="text-[13px] leading-5 text-[#5A6473]">· 딥스크린은 {deepscanMoment || '가끔만 쓴다'}</li>
        </ul>
      </section>
      <section className="space-y-2">
        <SectionLabel>다른 트레이더</SectionLabel>
        <OtherTraders slug={slug} />
      </section>
      <Disclaimer />
    </article>
  )
}

function ProfileSkeleton({ name, emoji }: { name: string; emoji: string }) {
  return (
    <div className="space-y-5" aria-busy="true" aria-label={`${name} 프로필 불러오는 중`}>
      <div className="flex items-center gap-3">
        <div className="size-[52px] animate-pulse rounded-full bg-[#EFF1F4] text-[26px] leading-[52px] text-center">{emoji}</div>
        <div className="flex-1 space-y-2">
          <div className="h-4 w-24 animate-pulse rounded bg-[#EFF1F4]" />
          <div className="h-3 w-40 animate-pulse rounded bg-[#F1F3F5]" />
        </div>
      </div>
      <div className="h-[150px] animate-pulse rounded-[16px] bg-[#F7F9FC]" />
      <div className="h-[120px] animate-pulse rounded-[16px] bg-[#F7F9FC]" />
      <div className="h-[96px] animate-pulse rounded-[16px] bg-[#F7F9FC]" />
    </div>
  )
}
