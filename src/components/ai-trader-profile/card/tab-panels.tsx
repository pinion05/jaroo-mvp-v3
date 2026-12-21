// 시안 2 '명함' — 탭 안 패널 3개(거래 내역 · 성적표 · 한마디). 서버 컴포넌트가 만들어 ProfileTabs 에 넘긴다.
import { cn } from '@/lib/utils'
import type { NewsReaction, RuleStat, Trade, TraderProfile } from '@/lib/ai-trader/profile-types'
import { formatTraderKrw, formatTraderQuantity, formatTraderSignedKrw } from '@/lib/ai-trader/trader-holdings'
import { fmtFullDate, fmtShortDate, toneOf, toneText } from './card-utils'

const SIDE_TAG = {
  buy: { label: '매수', cls: 'bg-[#FDECEC] text-[#C03636]' },
  sell: { label: '매도', cls: 'bg-[#E7F0FA] text-[#2563EB]' },
} as const

const TIER_LABEL = { often: '자주', sometimes: '가끔', rare: '드물게' } as const

const SECTION_EYEBROW = 'text-[11px] font-bold tracking-wide text-[#6E7D91]'

// ───────────────────────────── 거래 내역

const MAX_TRADES = 30

export function TradesPanel({ trades }: { trades: Trade[] }) {
  if (trades.length === 0) return <p className="py-6 text-center text-[13px] text-[#6E7D91]">아직 체결 내역이 없어요</p>
  const rows = [...trades].sort((a, b) => b.at.localeCompare(a.at))
  const shown = rows.slice(0, MAX_TRADES)
  const rest = rows.length - shown.length
  return (
    <div>
      <ul className="divide-y divide-[#EFF1F4]">
        {shown.map((t) => (
          <TradeItem key={`${t.logId}:${t.at}:${t.side}`} t={t} />
        ))}
      </ul>
      {rest > 0 ? (
        <p className="mt-3 text-center text-[11px] text-[#6E7D91]">최근 {MAX_TRADES}건만 보여요 · 전체 {rows.length}건</p>
      ) : null}
    </div>
  )
}

function TradeItem({ t }: { t: Trade }) {
  const tag = SIDE_TAG[t.side]
  const pnl = t.realizedPnlKrw
  return (
    <li className="flex items-start gap-2.5 py-3 first:pt-0 last:pb-0">
      <span className="w-9 shrink-0 pt-0.5 text-[11px] tabular-nums text-[#6E7D91]">{fmtShortDate(t.date)}</span>
      <span className={cn('mt-px shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] font-bold', tag.cls)}>{tag.label}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-bold text-[#0F1419]">
          {t.name}
          <span className="ml-1 text-[11px] font-normal text-[#6E7D91]">{t.symbol}</span>
        </p>
        <p className="mt-0.5 text-[12px] text-[#5A6473]">
          {formatTraderQuantity(t.quantity)} · {formatTraderKrw(t.amountKrw)}
        </p>
        {t.reason ? <p className="mt-1.5 line-clamp-2 text-[12.5px] leading-5 text-[#374151]">{t.reason}</p> : null}
        {t.forcedBy ? (
          <span className="mt-1.5 inline-block rounded-[6px] bg-[#F1F3F5] px-1.5 py-0.5 text-[11px] font-semibold text-[#5A6473]">
            시스템 결정
          </span>
        ) : null}
      </div>
      {t.side === 'sell' ? (
        <div className="shrink-0 text-right">
          <p className={cn('text-[14px] font-bold tabular-nums', toneText[toneOf(pnl)])}>
            {pnl === null ? '—' : formatTraderSignedKrw(pnl)}
          </p>
          <p className="mt-0.5 text-[11px] text-[#6E7D91]">{t.holdTradingDays === null ? '—' : `${t.holdTradingDays}일 보유`}</p>
        </div>
      ) : null}
    </li>
  )
}

// ───────────────────────────── 성적표

export function ReportCardPanel({ profile }: { profile: TraderProfile }) {
  const { rules, breakeven, avgDown, deepscan } = profile.reportCard
  const arrivals = breakeven.exited + breakeven.stayed
  const avgDownSub =
    avgDown.declaredMax === null ? `한도 초과 ${avgDown.overshoots}회` : `한도 ${avgDown.declaredMax}회 · 한도 초과 ${avgDown.overshoots}회`
  return (
    <div className="space-y-4">
      <div>
        <p className={SECTION_EYEBROW}>원칙 지킴</p>
        {rules.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#6E7D91]">아직 발화한 원칙이 없어요</p>
        ) : (
          <ul className="mt-2.5 space-y-3">
            {rules.map((r) => (
              <RuleRow key={r.id} r={r} />
            ))}
          </ul>
        )}
      </div>
      <div className="h-px bg-[#EFF1F4]" />
      <dl className="space-y-2.5">
        <SummaryRow
          label="본전"
          value={arrivals > 0 ? `${breakeven.exited}/${arrivals} 탈출` : '—'}
          sub={`탈출률 ${breakeven.exitPct === null ? '—' : `${breakeven.exitPct}%`} · 선언 ${breakeven.declaredExitPct === null ? '—' : `${breakeven.declaredExitPct}%`}`}
        />
        <SummaryRow label="물타기" value={`${avgDown.count}회`} sub={avgDownSub} />
        <SummaryRow label="딥스크린" value={TIER_LABEL[deepscan.tier]} sub={`30일 ${deepscan.uses30d}회 · 전체 ${deepscan.uses}회`} />
      </dl>
    </div>
  )
}

function RuleRow({ r }: { r: RuleStat }) {
  return (
    <li>
      <div className="flex items-baseline justify-between gap-2">
        <span className="min-w-0 truncate text-[13px] font-semibold text-[#0F1419]">{r.label}</span>
        <span className="shrink-0 text-[12px] tabular-nums text-[#5A6473]">
          {r.kept}/{r.fired} 지킴{r.declaredKeepPct === null ? '' : ` · 선언 ${r.declaredKeepPct}%`}
        </span>
      </div>
      <div className="relative mt-1.5 h-1.5 rounded-full bg-[#EFF1F4]">
        <span className="absolute inset-y-0 left-0 rounded-full bg-[#185FA5]" style={{ width: `${Math.min(100, Math.max(0, r.keepPct ?? 0))}%` }} />
        {r.declaredKeepPct === null ? null : (
          <span
            aria-hidden="true"
            className="absolute -top-[3px] h-3 w-0.5 -translate-x-1/2 rounded-full bg-[#0F1419]/50"
            style={{ left: `${Math.min(100, Math.max(0, r.declaredKeepPct))}%` }}
          />
        )}
      </div>
    </li>
  )
}

function SummaryRow({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-[12px] font-semibold text-[#6E7D91]">{label}</dt>
      <dd className="min-w-0 text-right">
        <span className="text-[13px] font-bold text-[#0F1419]">{value}</span>
        <span className="ml-1.5 text-[11px] text-[#6E7D91]">{sub}</span>
      </dd>
    </div>
  )
}

// ───────────────────────────── 한마디

type Mine = { n: NewsReaction; r: NewsReaction['reactions'][number] }

export function WordPanel({ profile }: { profile: TraderProfile }) {
  const { agent, todayWord } = profile
  const mine = profile.newsReactions
    .map((n) => ({ n, r: n.reactions.find((x) => x.slug === agent.slug) }))
    .filter((x): x is Mine => Boolean(x.r))
    .sort((a, b) => Date.parse(b.n.at) - Date.parse(a.n.at))
    .slice(0, 3)

  return (
    <div className="space-y-4">
      <div>
        <p className={SECTION_EYEBROW}>오늘의 한마디</p>
        {todayWord ? (
          <blockquote className="mt-2 rounded-[12px] bg-[#F7F9FC] px-3.5 py-3">
            <div className="flex items-center gap-1.5 text-[11px] text-[#6E7D91]">
              <span aria-hidden="true" className="leading-none">{agent.emoji}</span>
              <span>{agent.name}</span>
              {todayWord.at ? <span>· {fmtFullDate(todayWord.at)}</span> : null}
            </div>
            <p className="mt-1.5 text-[15px] leading-6 text-[#0F1419]">{todayWord.text}</p>
          </blockquote>
        ) : (
          <p className="mt-2 text-[13px] text-[#6E7D91]">오늘 남긴 말이 없어요</p>
        )}
      </div>
      <div>
        <p className={SECTION_EYEBROW}>뉴스에 한 말</p>
        {mine.length === 0 ? (
          <p className="mt-2 text-[13px] text-[#6E7D91]">아직 뉴스 반응이 없어요</p>
        ) : (
          <ul className="mt-2 space-y-2">
            {mine.map(({ n, r }) => (
              <li key={n.id} className="rounded-[12px] border border-[#E8EAEE] px-3.5 py-3">
                <p className="line-clamp-2 text-[13px] font-semibold leading-5 text-[#0F1419]">{n.headline}</p>
                <p className="mt-0.5 text-[11px] text-[#6E7D91]">
                  {n.source} · {fmtShortDate(n.at)}
                </p>
                <p className="mt-1.5 text-[13px] leading-5 text-[#374151]">
                  <span aria-hidden="true">{r.emoji}</span> {r.text}
                </p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
