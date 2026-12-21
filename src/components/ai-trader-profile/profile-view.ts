// AI 트레이더 개인 프로필(확정본 — 시안 1 "트레이더 인스타" + 시안 2 "명함" 합본) — 화면용 변환(순수 함수).
// 시각·숫자 문자열은 여기서 KST 로 만든다. 로드된 뒤(또는 미리보기의 서버 렌더 시)에만 부른다.
import { dayLabel, formatPlainPercent, kstParts } from './sns/format'
import { decisionLabel, toneOf } from './sns/tags'
import type { FeedDay, HighlightItem, LogDay, OrderStatusKind } from './sns/types'
import type { Decision, FeedItem } from './sns/types'
import type { LedgerJudgment, RivalView, Trade, TraderProfile } from '@/lib/ai-trader/profile-types'
import { personaInfoOf } from '@/lib/ai-trader/trader-profile-path'
import { formatTraderSignedKrw, formatTraderSignedPercent } from '@/lib/ai-trader/trader-holdings'

const DEEPSCAN_TIER_LABEL = { often: '자주 씀', sometimes: '가끔 씀', rare: '거의 안 씀' } as const

/** 성적표 한 행 — "3/10 지킴 · 선언 30%" */
export type RuleRow = { id: string; label: string; keepPct: number | null; declaredKeepPct: number | null; stat: string }
export type RecordLine = { label: string; value: string; note: string }
export type NewsCardItem = { id: string; meta: string | null; headline: string; reaction: string }

export type ProfileView = {
  todayWordLabel: string
  judgmentCount: number
  feedDays: FeedDay[]
  logDays: LogDay[]
  highlights: HighlightItem[]
  rival: RivalView | null
  ruleRows: RuleRow[]
  recordLines: RecordLine[]
  newsCards: NewsCardItem[]
}

export function buildProfileView(slug: string, profile: TraderProfile): ProfileView {
  const { agent, record, reportCard, timeline } = profile
  const todayDate = kstParts(profile.todayWord?.at)?.date ?? null

  const daysDesc = [...timeline].sort((a, b) => b.date.localeCompare(a.date))
  const feedDays: FeedDay[] = daysDesc.map((day) => ({
    date: day.date,
    label: dayLabel(day.date, day.weekday),
    isToday: todayDate !== null && day.date === todayDate,
    headline: day.headline,
    chips: chipsOf(day),
    items: day.items.map(toFeedItem),
  }))

  const rival = profile.rivals[0] ?? fallbackRival(agent.rivals[0])
  const deepscan = reportCard.deepscan
  const latestMoment = deepscan.moments[0] ?? null
  const highlights: HighlightItem[] = [
    tradeHighlight('win', '명장면', '🏆', record.biggestWin),
    tradeHighlight('loss', '최악의 하루', '💸', record.biggestLoss),
    rival
      ? {
          key: 'rival', label: '라이벌', emoji: rival.emoji, empty: false, title: rival.name,
          value: rival.totalReturnPct === null ? '—' : formatTraderSignedPercent(rival.totalReturnPct),
          tone: toneOf(rival.totalReturnPct), meta: rival.type, sub: rival.tagline,
        }
      : { key: 'rival', label: '라이벌', emoji: '🧺', empty: true, title: '', value: '', tone: 'neutral', meta: null, sub: null },
    deepscan.uses > 0
      ? {
          key: 'deepscan', label: '딥스크린', emoji: '🔬', empty: false,
          title: latestMoment ? `최근 ${latestMoment.name}` : '딥스크린', value: `${deepscan.uses}회`, tone: 'neutral',
          meta: `30일 내 ${deepscan.uses30d}회 · ${DEEPSCAN_TIER_LABEL[deepscan.tier]}`, sub: agent.deepscanMoment,
        }
      : { key: 'deepscan', label: '딥스크린', emoji: '🔬', empty: true, title: '', value: '', tone: 'neutral', meta: null, sub: null },
  ]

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
      // 불타기(더 사서 물타기 한도를 넘긴 것)는 기록이 있을 때만 덧붙인다
      note: `선언 최대 ${avgDown.declaredMax ?? '—'}회 · 한도 넘김 ${avgDown.overshoots}회${avgDown.addOns > 0 ? ` · 불타기 ${avgDown.addOns}회` : ''}`,
    },
    { label: '딥스크린', value: `${deepscan.uses}회`, note: `30일 내 ${deepscan.uses30d}회 · ${DEEPSCAN_TIER_LABEL[deepscan.tier]}` },
  ]

  // 같은 뉴스, 이 트레이더의 반응 — 이 slug 의 반응만 최대 3장. 원장에 아직 없는 데이터라 비어 있으면 숨긴다.
  const newsCards: NewsCardItem[] = profile.newsReactions
    .flatMap((news): NewsCardItem[] => {
      const mine = news.reactions.find((reaction) => reaction.slug === slug)
      if (!mine) return []
      const at = kstParts(news.at)
      return [{ id: news.id, meta: [news.source, at?.monthDay ?? null].filter(Boolean).join(' · ') || null, headline: news.headline, reaction: mine.text }]
    })
    .slice(0, 3)

  return {
    todayWordLabel: profile.todayWord?.at
      ? `오늘의 한마디 · ${kstParts(profile.todayWord.at)?.monthDay ?? ''} ${kstParts(profile.todayWord.at)?.weekday ?? ''}`.trim()
      : '오늘의 한마디',
    judgmentCount: timeline.reduce((n, day) => n + day.items.length, 0),
    feedDays,
    logDays: feedDays.map((day) => ({ label: day.label, items: day.items })),
    highlights,
    rival,
    ruleRows,
    recordLines,
    newsCards,
  }
}

/** 시작일 라벨 — "11/24 시작", 없으면 "시작 —" */
export function startedLabelOf(profile: TraderProfile): string {
  const started = kstParts(profile.startedAt)
  return started?.monthDay ? `${started.monthDay} 시작` : '시작 —'
}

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
  const meta = [trade.realizedPnlKrw === null ? null : formatTraderSignedKrw(trade.realizedPnlKrw), date].filter(Boolean).join(' · ')
  return {
    key, label, emoji, empty: false, title: trade.name,
    value: trade.realizedPnlPct === null ? '—' : formatTraderSignedPercent(trade.realizedPnlPct),
    tone: toneOf(trade.realizedPnlPct), meta: meta || null, sub: trade.reason,
  }
}

/** rivals[0] 이 비어 있으면 페르소나에 선언된 라이벌로(수익률은 '—') */
function fallbackRival(rivalSlug: string | undefined): RivalView | null {
  const persona = rivalSlug ? personaInfoOf(rivalSlug) : null
  if (!persona) return null
  return { slug: persona.slug, name: persona.name, emoji: persona.emoji, type: persona.type, tagline: persona.tagline, totalReturnPct: null }
}
