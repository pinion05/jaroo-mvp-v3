import { notFound } from 'next/navigation'
import { JarooShell } from '@/components/jaroo-shell'
import { ProfileDraftNav } from '@/components/ai-trader-profile-draft-nav'
import { PERSONA_BY_SLUG, draftPath, loadDraftProfile } from '@/lib/ai-trader/profile-draft-data'
import type { LedgerJudgment, RivalView, Trade } from '@/lib/ai-trader/profile-types'
import { formatTraderKrw, formatTraderSignedKrw, formatTraderSignedPercent } from '@/lib/ai-trader/trader-holdings'
import { FeedTab } from '@/components/ai-trader-profile/sns/feed'
import { dayLabel, formatPlainPercent, kstParts } from '@/components/ai-trader-profile/sns/format'
import { Highlights } from '@/components/ai-trader-profile/sns/highlights'
import {
  Disclaimer,
  IdentityHeader,
  LogPanel,
  NewsReactionCards,
  PinnedTodayWord,
  ReportCardPanel,
  RivalCard,
  StatTiles,
  type NewsCardItem,
  type RecordLine,
  type RuleRow,
} from '@/components/ai-trader-profile/sns/sections'
import { ProfileTabs, type ProfileTab } from '@/components/ai-trader-profile/sns/tabs'
import { decisionLabel, toneOf } from '@/components/ai-trader-profile/sns/tags'
import type { Decision, FeedDay, FeedItem, HighlightItem, LogDay, OrderStatusKind } from '@/components/ai-trader-profile/sns/types'

// AI 트레이더 프로필 시안 1 "트레이더 인스타"(SNS 타임라인형) — /ai-trader/profile-draft-1/[slug]
// 서버 컴포넌트. 숫자·시각 문자열은 전부 여기서 KST 로 만들어 props 로 내리고,
// 상태가 필요한 곳(하이라이트 펼침 · 탭 · 날짜별 펼침)만 같은 폴더의 클라이언트 컴포넌트가 맡는다.

const DEEPSCAN_TIER_LABEL = { often: '자주 씀', sometimes: '가끔 씀', rare: '거의 안 씀' } as const

export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  // 시안 페이지는 개발용 — 운영 빌드에서는 404(profile-preview 와 같은 방식)
  if (process.env.NODE_ENV === 'production') notFound()
  const { slug } = await params
  const data = loadDraftProfile(slug)
  if (!data) notFound()
  const { profile } = data
  const { agent, performance, record, reportCard, timeline } = profile

  // ── 시각: 서버에서 KST(Asia/Seoul) 문자열로 미리 만든다(클라이언트 Date 렌더 → 하이드레이션 불일치)
  const todayParts = kstParts(profile.todayWord?.at)
  const todayDate = todayParts?.date ?? null
  const startedLabel = kstParts(profile.startedAt)?.monthDay ?? null
  const judgmentCount = timeline.reduce((n, day) => n + day.items.length, 0)
  const todayWordLabel = todayParts
    ? `오늘의 한마디 · ${todayParts.monthDay} ${todayParts.weekday}`
    : '오늘의 한마디'

  // ── 한마디(피드) · 일지: 날짜 역순
  const daysDesc = [...timeline].sort((a, b) => b.date.localeCompare(a.date))
  const feedDays: FeedDay[] = daysDesc.map((day) => ({
    date: day.date,
    label: dayLabel(day.date, day.weekday),
    isToday: todayDate !== null && day.date === todayDate,
    headline: day.headline,
    chips: chipsOf(day),
    items: day.items.map(toFeedItem),
  }))
  const logDays: LogDay[] = feedDays.map((day) => ({ label: day.label, items: day.items }))

  // ── 하이라이트: 명장면 · 최악의 하루 · 라이벌 · 딥스크린
  const rival = profile.rivals[0] ?? fallbackRival(agent.rivals[0])
  const deepscan = reportCard.deepscan
  const latestMoment = deepscan.moments[0] ?? null
  const highlights: HighlightItem[] = [
    tradeHighlight('win', '명장면', '🏆', record.biggestWin),
    tradeHighlight('loss', '최악의 하루', '💸', record.biggestLoss),
    rival
      ? {
          key: 'rival',
          label: '라이벌',
          emoji: rival.emoji,
          empty: false,
          title: rival.name,
          value: rival.totalReturnPct === null ? '—' : formatTraderSignedPercent(rival.totalReturnPct),
          tone: toneOf(rival.totalReturnPct),
          meta: rival.type,
          sub: rival.tagline,
        }
      : { key: 'rival', label: '라이벌', emoji: '🧺', empty: true, title: '', value: '', tone: 'neutral', meta: null, sub: null },
    deepscan.uses > 0
      ? {
          key: 'deepscan',
          label: '딥스크린',
          emoji: '🔬',
          empty: false,
          title: latestMoment ? `최근 ${latestMoment.name}` : '딥스크린',
          value: `${deepscan.uses}회`,
          tone: 'neutral',
          meta: `30일 내 ${deepscan.uses30d}회 · ${DEEPSCAN_TIER_LABEL[deepscan.tier]}`,
          sub: agent.deepscanMoment,
        }
      : { key: 'deepscan', label: '딥스크린', emoji: '🔬', empty: true, title: '', value: '', tone: 'neutral', meta: null, sub: null },
  ]

  // ── 성적표
  const ruleRows: RuleRow[] = reportCard.rules.map((rule) => ({
    id: rule.id,
    label: rule.label,
    keepPct: rule.keepPct,
    declaredKeepPct: rule.declaredKeepPct,
    stat: `${rule.kept}/${rule.fired} 지킴 · 선언 ${formatPlainPercent(rule.declaredKeepPct)}`,
  }))
  const { breakeven, avgDown } = reportCard
  const recordLines: RecordLine[] = [
    {
      label: '본전',
      value: `${breakeven.arrivals}번 와서 ${breakeven.exited}번 빠져나감`,
      note: `탈출 ${formatPlainPercent(breakeven.exitPct)} · 선언 ${formatPlainPercent(breakeven.declaredExitPct)}`,
    },
    {
      label: '물타기',
      value: `${avgDown.count}회`,
      note: `선언 최대 ${avgDown.declaredMax ?? '—'}회 · 한도 넘김 ${avgDown.overshoots}회`,
    },
    {
      label: '딥스크린',
      value: `${deepscan.uses}회`,
      note: `30일 내 ${deepscan.uses30d}회 · ${DEEPSCAN_TIER_LABEL[deepscan.tier]}`,
    },
  ]

  // ── 같은 뉴스, 이 트레이더의 반응 (이 slug 의 반응만 3장)
  const newsCards: NewsCardItem[] = profile.newsReactions
    .flatMap((news): NewsCardItem[] => {
      const mine = news.reactions.find((reaction) => reaction.slug === slug)
      if (!mine) return []
      const at = kstParts(news.at)
      return [
        {
          id: news.id,
          meta: [news.source, at?.monthDay ?? null].filter(Boolean).join(' · ') || null,
          headline: news.headline,
          reaction: mine.text,
        },
      ]
    })
    .slice(0, 3)

  const tabs: ProfileTab[] = [
    { key: 'word', label: '한마디', panel: <FeedTab days={feedDays} /> },
    { key: 'log', label: '일지', panel: <LogPanel days={logDays} /> },
    { key: 'report', label: '성적표', panel: <ReportCardPanel rules={ruleRows} lines={recordLines} /> },
  ]

  return (
    <JarooShell
      title={`${agent.name} 프로필`}
      subtitle="시안 1 · 트레이더 인스타"
      backHref="/ai-trader/profile-drafts"
    >
      <ProfileDraftNav slug={slug} draftId={1} />

      <article className="space-y-5">
        <IdentityHeader
          name={agent.name}
          emoji={agent.emoji}
          type={agent.type}
          quote={agent.quotes[0] ?? null}
          meta={`${startedLabel ? `${startedLabel} 시작` : '시작 —'} · 판단 ${judgmentCount}건`}
        />

        {profile.todayWord ? <PinnedTodayWord label={todayWordLabel} text={profile.todayWord.text} /> : null}

        <StatTiles
          equity={formatTraderKrw(performance.equityKrw)}
          returnPct={performance.totalReturnPct}
          wins={record.wins}
          losses={record.losses}
        />

        <Highlights items={highlights} />

        <ProfileTabs tabs={tabs}>
          <RivalCard
            me={{ name: agent.name, emoji: agent.emoji, returnPct: performance.totalReturnPct, note: '나' }}
            rival={rival}
            href={rival ? draftPath(1, rival.slug) : null}
          />
          <NewsReactionCards items={newsCards} />
          <Disclaimer />
        </ProfileTabs>
      </article>
    </JarooShell>
  )
}

// ───────────────────────────── 서버 쪽 변환

/** 하루 요약 칩 — "매수 2 · 매도 1 · 관망 2"(0 인 항목은 뺀다) */
function chipsOf(day: { filledBuys: number; filledSells: number; holds: number }): FeedDay['chips'] {
  const chips: FeedDay['chips'] = []
  if (day.filledBuys > 0) chips.push({ decision: 'buy', label: `${decisionLabel('buy')} ${day.filledBuys}` })
  if (day.filledSells > 0) chips.push({ decision: 'sell', label: `${decisionLabel('sell')} ${day.filledSells}` })
  if (day.holds > 0) chips.push({ decision: 'hold', label: `${decisionLabel('hold')} ${day.holds}` })
  return chips
}

/** 판단 로그 한 건 → 화면용 아이템(시각은 KST, 체결 상태는 ledger 와 같은 문구) */
function toFeedItem(judgment: LedgerJudgment, index: number): FeedItem {
  const decision: Decision = judgment.decision === 'buy' || judgment.decision === 'sell' ? judgment.decision : 'hold'
  const orderStatus = judgment.orderStatus ?? judgment.order?.orderStatus ?? null
  const status: OrderStatusKind | null =
    decision === 'hold' || !orderStatus
      ? null
      : orderStatus === 'placed' || orderStatus === 'filled'
        ? 'filled'
        : orderStatus === 'failed'
          ? 'failed'
          : 'pending'
  return {
    id: judgment.logId ?? `${index}`,
    decision,
    name: judgment.symbolName?.trim() || judgment.symbol?.trim() || '종목 미상',
    time: kstParts(judgment.at ?? judgment.loopAt)?.clock ?? '',
    rationale: judgment.rationale?.trim() || '이유를 남기지 않았어요',
    status,
    error: judgment.errorMessage?.trim() || judgment.order?.errorMessage?.trim() || null,
  }
}

/** 명장면/최악의 하루 — 종목 · 손익(%·원·날짜) · 이유 1줄. 없으면 empty */
function tradeHighlight(key: string, label: string, emoji: string, trade: Trade | null): HighlightItem {
  if (!trade) return { key, label, emoji, empty: true, title: '', value: '', tone: 'neutral', meta: null, sub: null }
  const date = kstParts(trade.at)?.monthDay ?? null
  const meta = [trade.realizedPnlKrw === null ? null : formatTraderSignedKrw(trade.realizedPnlKrw), date]
    .filter(Boolean)
    .join(' · ')
  return {
    key,
    label,
    emoji,
    empty: false,
    title: trade.name,
    value: trade.realizedPnlPct === null ? '—' : formatTraderSignedPercent(trade.realizedPnlPct),
    tone: toneOf(trade.realizedPnlPct),
    meta: meta || null,
    sub: trade.reason,
  }
}

/** rivals[0] 이 비어 있으면 페르소나에 선언된 라이벌로(수익률은 '—') */
function fallbackRival(rivalSlug: string | undefined): RivalView | null {
  const persona = rivalSlug ? PERSONA_BY_SLUG[rivalSlug] : undefined
  if (!persona) return null
  return { slug: persona.slug, name: persona.name, emoji: persona.emoji, type: persona.type, tagline: persona.tagline, totalReturnPct: null }
}
