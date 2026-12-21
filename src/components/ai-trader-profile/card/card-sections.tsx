// 시안 2 '명함' — 서버에서 그리는 정적 섹션(헤더 · 대형 수익률 카드 · 지표 그리드 · 라이벌 비교 바 · 다른 트레이더 · 고지).
// 이벤트가 없어 서버 컴포넌트로 둔다. 모든 숫자·문구는 profile 과 PERSONA_AGENTS_INFO 에서 나온다.
import type { ReactNode } from 'react'
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { RIVAL_PAIRS } from '@/lib/ai-trader/persona-agents.generated'
import type { TraderProfile } from '@/lib/ai-trader/profile-types'
import { PERSONA_AGENTS_INFO } from '@/lib/ai-trader/persona-agents.generated'
import { traderProfilePath } from '@/lib/ai-trader/trader-profile-path'
import { formatTraderKrw } from '@/lib/ai-trader/trader-holdings'
import {
  daysText,
  fmtFullDate,
  fmtShortDate,
  signedKrwText,
  signedPctText,
  toneOf,
  toneText,
  type Tone,
} from './card-utils'
import { EmptyCard } from './empty-card'

/** 섹션 제목(ledger 와 같은 눈썹 라벨) */
export function SectionLabel({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-2 px-0.5">
      <h2 className="text-[12px] font-bold tracking-wide text-[#6E7D91]">{children}</h2>
      {right ? <span className="text-[11px] text-[#6E7D91]">{right}</span> : null}
    </div>
  )
}

// ───────────────────────────── 1. 헤더

export function ProfileHeader({ profile }: { profile: TraderProfile }) {
  const { agent } = profile
  return (
    <header className="flex items-start gap-3 px-0.5">
      <div
        aria-hidden="true"
        className="flex size-[52px] shrink-0 items-center justify-center rounded-[14px] border border-[#E8EAEE] bg-[#F7F9FC] text-[26px] leading-none"
      >
        {agent.emoji}
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="truncate text-[20px] font-bold leading-7 text-[#0F1419]">{agent.name}</h1>
        <div className="mt-1">
          <Badge variant="secondary">{agent.type}</Badge>
        </div>
        <p className="mt-1 line-clamp-2 text-[12.5px] leading-5 text-[#5A6473]">{agent.tagline}</p>
      </div>
      <p className="shrink-0 text-right text-[11px] leading-4 text-[#6E7D91]">
        모의투자
        <br />
        매일 16:45 갱신
      </p>
    </header>
  )
}

// ───────────────────────────── 2. 대형 수익률 카드

export function ReturnHero({ profile }: { profile: TraderProfile }) {
  const { performance, agent } = profile
  const pct = performance.totalReturnPct
  // 총 손익(원) = 총자산 − 시작 자산 — totalReturnPct 와 같은 기준
  const pnl = performance.initialCashKrw > 0 ? performance.equityKrw - performance.initialCashKrw : null
  const tone = toneOf(pct)
  return (
    <section className="relative overflow-hidden rounded-[16px] border border-[#E8EAEE] bg-white p-4">
      <span aria-hidden="true" className="pointer-events-none absolute -top-2 right-3 select-none text-[84px] leading-none opacity-[0.07]">
        {agent.emoji}
      </span>
      <div className="relative flex items-center gap-1.5">
        <span className="text-[12px] font-bold tracking-wide text-[#6E7D91]">누적 수익률</span>
        {performance.valuationNote === 'cost' ? (
          <span className="rounded-[6px] bg-[#F1F3F5] px-1.5 py-0.5 text-[11px] font-semibold text-[#5A6473]">평단 기준 평가</span>
        ) : null}
      </div>
      <p className={cn('relative mt-1 text-[36px] font-extrabold leading-[1.1] tracking-[-0.02em] tabular-nums', toneText[tone])}>
        {signedPctText(pct)}
      </p>
      <p className={cn('relative mt-1 text-[15px] font-bold tabular-nums', toneText[tone])}>{signedKrwText(pnl)}</p>
      <p className="relative mt-3 text-[12px] text-[#5A6473]">
        총자산 <span className="font-semibold tabular-nums text-[#0F1419]">{formatTraderKrw(performance.equityKrw)}</span>
        <span className="mx-1.5 text-[#C9D2DD]">·</span>
        시작 {fmtFullDate(profile.startedAt)}
      </p>
    </section>
  )
}

// ───────────────────────────── 5. 지표 그리드 2×2

export function MetricsGrid({ profile }: { profile: TraderProfile }) {
  const { record } = profile
  const loss = record.biggestLoss
  return (
    <div className="grid grid-cols-2 gap-2">
      <Tile
        label="매도 승률"
        value={record.winRate === null ? '—' : `${record.winRate}%`}
        sub={`${record.wins}승 ${record.losses}패`}
      />
      <Tile label="평균 보유일" value={daysText(record.avgHoldTradingDays)} sub={`매도 ${record.sells}건`} />
      <Tile label="익절 · 손절 평균" sub="매도 기준">
        <div className="mt-1 space-y-0.5">
          <PairRow label="익절" value={signedPctText(record.avgWinPct)} tone={toneOf(record.avgWinPct)} />
          <PairRow label="손절" value={signedPctText(record.avgLossPct)} tone={toneOf(record.avgLossPct)} />
        </div>
      </Tile>
      <Tile
        label="최대 실현손실"
        value={signedKrwText(loss?.realizedPnlKrw)}
        tone={toneOf(loss?.realizedPnlKrw)}
        sub={loss ? `${loss.name} · ${fmtShortDate(loss.date)}` : '매도 체결 없음'}
      />
    </div>
  )
}

function Tile({ label, value, sub, tone, children }: { label: string; value?: string; sub?: string; tone?: Tone; children?: ReactNode }) {
  return (
    <div className="rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3">
      <p className="text-[11px] font-semibold text-[#6E7D91]">{label}</p>
      {children ?? (
        <p className={cn('mt-1 text-[18px] font-extrabold leading-6 tabular-nums', tone ? toneText[tone] : 'text-[#0F1419]')}>{value}</p>
      )}
      {sub ? <p className="mt-0.5 truncate text-[11px] text-[#6E7D91]">{sub}</p> : null}
    </div>
  )
}

function PairRow({ label, value, tone }: { label: string; value: string; tone: Tone }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <span className="text-[12px] text-[#5A6473]">{label}</span>
      <span className={cn('text-[14px] font-bold tabular-nums', toneText[tone])}>{value}</span>
    </div>
  )
}

// ───────────────────────────── 8. 라이벌 비교 바

export function RivalCompare({ profile }: { profile: TraderProfile }) {
  const { agent, rivals } = profile
  const me = profile.performance.totalReturnPct
  if (rivals.length === 0) return <EmptyCard text="등록된 라이벌이 없어요" />
  // 양쪽 막대를 같은 축에서 — 절댓값 최대 기준 정규화(가운데 0, 한쪽 최대 50%)
  const maxAbs = Math.max(1, Math.abs(me ?? 0), ...rivals.map((r) => Math.abs(r.totalReturnPct ?? 0)))

  return (
    <ul className="space-y-2">
      {rivals.map((r) => {
        const desc = RIVAL_PAIRS.find(([a, b]) => (a === agent.slug && b === r.slug) || (b === agent.slug && a === r.slug))?.[2]
        return (
          <li key={r.slug}>
            <Link
              href={traderProfilePath(r.slug)}
              className="block rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3 transition-colors active:bg-[#F7F9FC]"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-1.5">
                  <span aria-hidden="true" className="leading-none">{r.emoji}</span>
                  <span className="truncate text-[14px] font-bold text-[#0F1419]">{r.name}</span>
                  <span className="shrink-0 text-[11px] text-[#6E7D91]">{r.type}</span>
                  <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-[#9AA7B7]" />
                </div>
                <span className={cn('shrink-0 text-[14px] font-bold tabular-nums', toneText[toneOf(r.totalReturnPct)])}>
                  {signedPctText(r.totalReturnPct)}
                </span>
              </div>
              <div className="mt-2.5 space-y-1.5">
                <BarRow label={agent.name} pct={me} maxAbs={maxAbs} className="bg-[#185FA5]" />
                <BarRow label={r.name} pct={r.totalReturnPct} maxAbs={maxAbs} className="bg-[#5A6473]" />
              </div>
              {desc ? <p className="mt-2 text-[11px] text-[#6E7D91]">{desc}</p> : null}
            </Link>
          </li>
        )
      })}
    </ul>
  )
}

function BarRow({ label, pct, maxAbs, className }: { label: string; pct: number | null; maxAbs: number; className: string }) {
  const half = pct === null ? 0 : (Math.abs(pct) / maxAbs) * 50
  // 양수는 가운데에서 오른쪽, 음수는 왼쪽
  const style = pct !== null && pct < 0 ? { right: '50%', width: `${half}%` } : { left: '50%', width: `${half}%` }
  return (
    <div className="flex items-center gap-2">
      <span className="w-12 shrink-0 truncate text-[11px] text-[#6E7D91]">{label}</span>
      <div className="relative h-2 flex-1 rounded-[3px] bg-[#F1F3F5]">
        <span aria-hidden="true" className="absolute inset-y-0 left-1/2 w-px bg-[#D5D8DD]" />
        <span className={cn('absolute top-0 h-2 rounded-[3px]', className)} style={style} />
      </div>
      <span className={cn('w-[52px] shrink-0 text-right text-[11px] font-semibold tabular-nums', toneText[toneOf(pct)])}>
        {signedPctText(pct)}
      </span>
    </div>
  )
}

// ───────────────────────────── 9. 다른 트레이더

export function OtherTraders({ slug }: { slug: string }) {
  const others = PERSONA_AGENTS_INFO.filter((a) => a.slug !== slug)
  if (others.length === 0) return <EmptyCard text="다른 트레이더가 없어요" />
  return (
    <nav aria-label="다른 트레이더" className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
      {others.map((a) => (
        <Link
          key={a.slug}
          href={traderProfilePath(a.slug)}
          className="flex w-[92px] shrink-0 flex-col items-center rounded-[14px] border border-[#E8EAEE] bg-white px-2 py-3 transition-colors active:bg-[#F7F9FC]"
        >
          <span aria-hidden="true" className="text-[24px] leading-none">{a.emoji}</span>
          <span className="mt-1.5 text-[13px] font-bold text-[#0F1419]">{a.name}</span>
          <span className="mt-0.5 text-[11px] text-[#6E7D91]">{a.type}</span>
        </Link>
      ))}
    </nav>
  )
}

// ───────────────────────────── 10. 고지

export function Disclaimer() {
  return <p className="pt-1 text-center text-[11px] leading-4 text-[#6E7D91]">모의투자 기록이며 실제 투자 권유가 아닙니다.</p>
}
