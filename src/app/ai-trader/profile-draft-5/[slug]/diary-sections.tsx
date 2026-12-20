// 시안 5의 서버 컴포넌트 조각 — 날짜와 무관한 정적 섹션들. 숫자·문구는 모두 profile 에서만.
import Link from 'next/link'
import type { ReactNode } from 'react'
import { CalendarDays, ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { draftPath } from '@/lib/ai-trader/profile-draft-data'
import type { TraderProfile } from '@/lib/ai-trader/profile-types'
import {
  formatTraderAveragePrice,
  formatTraderQuantity,
  formatTraderSignedKrw,
  formatTraderSignedPercent,
  getTraderHoldingTone,
  type TraderHoldingTone,
} from '@/lib/ai-trader/trader-holdings'
import { cn } from '@/lib/utils'

export const TONE_CLS: Record<TraderHoldingTone, string> = {
  gain: 'text-[color:var(--jaroo-profit)]',
  loss: 'text-[color:var(--jaroo-loss)]',
  neutral: 'text-[#6E7D91]',
}
const BAR_CLS: Record<TraderHoldingTone, string> = {
  gain: 'bg-[color:var(--jaroo-profit)]',
  loss: 'bg-[color:var(--jaroo-loss)]',
  neutral: 'bg-[#9AA5B1]',
}

/** 섹션 머리글 — 왼쪽 제목 + 오른쪽 보조 메타. */
export function SectionHeading({ id, meta, children }: { id: string; meta?: ReactNode; children: ReactNode }) {
  return (
    <div className='flex items-baseline justify-between gap-2'>
      <h2 id={id} className='text-[13px] font-bold text-[#0F1419]'>
        {children}
      </h2>
      {meta ? <span className='text-[12px] text-[#6E7D91]'>{meta}</span> : null}
    </div>
  )
}

// 1. 헤더 — 이모지·별명·유형 · 오늘의 한마디 한 줄(펼침 없이 title 로 전문)
export function HeaderSection({ profile }: { profile: TraderProfile }) {
  const { agent, todayWord } = profile
  const word = todayWord?.text?.trim() || agent.tagline
  return (
    <section aria-label='트레이더 소개' className='flex items-center gap-3'>
      <span
        aria-hidden='true'
        className='flex size-12 shrink-0 items-center justify-center rounded-[14px] bg-[#F7F9FC] text-[26px] leading-none'
      >
        {agent.emoji}
      </span>
      <div className='min-w-0 flex-1'>
        <div className='flex items-center gap-2'>
          <h1 className='truncate text-[18px] font-bold leading-6 text-[#0F1419]'>{agent.name}</h1>
          <Badge variant='secondary' className='h-5 shrink-0 px-2 text-[11px] font-semibold'>
            {agent.type}
          </Badge>
        </div>
        <p className='mt-1 truncate text-[13px] leading-5 text-[#374151]' title={word}>
          {todayWord ? (
            <>
              <span className='font-semibold text-[#185FA5]'>오늘의 한마디</span>
              <span className='mx-1.5 text-[#C9D0D8]'>·</span>
            </>
          ) : null}
          {word}
        </p>
      </div>
    </section>
  )
}

// 2. 3타일 — 누적 수익률(크게, 색) · 매도 승/패 · 보유 종목 수
export function StatTiles({ profile }: { profile: TraderProfile }) {
  const { performance, record, holdings } = profile
  const total = performance.totalReturnPct
  const tone: TraderHoldingTone = total == null ? 'neutral' : getTraderHoldingTone(total)
  return (
    <section aria-label='요약 숫자' className='grid grid-cols-3 gap-2'>
      <Tile label='누적 수익률'>
        <span className={cn('text-[22px] font-bold leading-7 tabular-nums', TONE_CLS[tone])}>
          {total == null ? '—' : formatTraderSignedPercent(total)}
        </span>
      </Tile>
      <Tile label='매도 승/패'>
        <span className='text-[22px] font-bold leading-7 tabular-nums text-[#0F1419]'>
          {record.wins}
          <span className='text-[13px] font-semibold text-[#C03636]'>승</span> {record.losses}
          <span className='text-[13px] font-semibold text-[#2563EB]'>패</span>
        </span>
      </Tile>
      <Tile label='보유 종목'>
        <span className='text-[22px] font-bold leading-7 tabular-nums text-[#0F1419]'>
          {holdings.length}
          <span className='ml-0.5 text-[13px] font-semibold text-[#6E7D91]'>개</span>
        </span>
      </Tile>
    </section>
  )
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='min-w-0 rounded-[14px] border border-[#E8EAEE] bg-white px-3 py-2'>
      <p className='truncate text-[11px] font-medium text-[#6E7D91]'>{label}</p>
      <div className='truncate'>{children}</div>
    </div>
  )
}

/** timeline 이 비어 있을 때 달력 자리에 놓는 빈 상태. */
export function EmptyRecord() {
  return (
    <section
      aria-label='매매 기록 없음'
      className='flex flex-col items-center gap-2 rounded-[14px] border border-dashed border-[#D5D8DD] bg-[#F7F9FC] px-4 py-8 text-center'
    >
      <CalendarDays className='size-6 text-[#9AA5B1]' aria-hidden='true' />
      <p className='text-[14px] font-bold text-[#0F1419]'>아직 기록이 없어요</p>
      <p className='text-[12.5px] leading-5 text-[#6E7D91]'>원장이 쌓이면 달력에서 날짜를 골라 그날의 판단을 읽을 수 있어요.</p>
    </section>
  )
}

// 6. 지금 보유 — 그날 스냅샷이 없으므로 '현재 기준'으로 표기. 비중 바 = 평단금액 비율.
export function HoldingsSection({ holdings, valuationNote }: { holdings: TraderProfile['holdings']; valuationNote: TraderProfile['performance']['valuationNote'] }) {
  const totalBasis = holdings.reduce((sum, h) => sum + h.avgPriceKrw * h.quantity, 0)
  return (
    <section aria-labelledby='holdings-heading' className='rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3'>
      <SectionHeading id='holdings-heading' meta={holdings.length > 0 ? `${holdings.length}개 · 현재 기준` : '현재 기준'}>
        지금 보유
      </SectionHeading>
      {holdings.length === 0 ? (
        <p className='mt-2 text-[13px] text-[#6E7D91]'>지금은 들고 있는 종목이 없어요.</p>
      ) : (
        <ul className='mt-2 space-y-2.5'>
          {holdings.map((h) => {
            const ratio = totalBasis > 0 ? (h.avgPriceKrw * h.quantity) / totalBasis : 0
            const tone: TraderHoldingTone = h.pnlPct == null ? 'neutral' : getTraderHoldingTone(h.pnlPct)
            return (
              <li key={h.symbol}>
                <div className='flex items-baseline justify-between gap-2'>
                  <p className='min-w-0 truncate text-[14px] font-bold text-[#0F1419]'>
                    {h.name}
                    <span className='ml-1.5 font-mono text-[12px] font-normal text-[#6E7D91]'>{h.symbol}</span>
                  </p>
                  <span className={cn('shrink-0 text-[13.5px] font-bold tabular-nums', TONE_CLS[tone])}>
                    {h.pnlPct == null ? '—' : formatTraderSignedPercent(h.pnlPct)}
                  </span>
                </div>
                <div className='mt-1 flex items-center gap-2'>
                  <div className='h-1.5 flex-1 overflow-hidden rounded-full bg-[#EFF1F4]'>
                    <div
                      className={cn('h-full rounded-full', BAR_CLS[tone])}
                      style={{ width: `${Math.min(100, Math.max(ratio * 100, 2))}%` }}
                    />
                  </div>
                  <span className='w-10 shrink-0 text-right text-[12px] tabular-nums text-[#5A6473]'>{(ratio * 100).toFixed(1)}%</span>
                </div>
                <p className='mt-0.5 text-[12px] text-[#6E7D91]'>
                  {formatTraderQuantity(h.quantity)} · 평단 {formatTraderAveragePrice(h.avgPriceKrw)}
                  {h.pnlKrw != null ? ` · ${formatTraderSignedKrw(h.pnlKrw)}` : ''}
                </p>
              </li>
            )
          })}
        </ul>
      )}
      {valuationNote === 'cost' && holdings.length > 0 ? (
        <p className='mt-2 text-[11.5px] text-[#6E7D91]'>현재가를 못 받아와 평단가 기준으로 계산했어요.</p>
      ) : null}
    </section>
  )
}

// 9. 라이벌 — 이름·수익률 + 같은 시안(5)의 라이벌 페이지로
export function RivalsSection({ rivals }: { rivals: TraderProfile['rivals'] }) {
  if (rivals.length === 0) return null
  return (
    <section aria-labelledby='rivals-heading' className='rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3'>
      <SectionHeading id='rivals-heading' meta='같은 시안에서 보기'>
        라이벌
      </SectionHeading>
      <ul className='mt-2 space-y-2'>
        {rivals.map((r) => {
          const tone: TraderHoldingTone = r.totalReturnPct == null ? 'neutral' : getTraderHoldingTone(r.totalReturnPct)
          return (
            <li key={r.slug}>
              <Link
                href={draftPath(5, r.slug)}
                className='flex items-center gap-3 rounded-[12px] bg-[#F7F9FC] px-3 py-2.5 transition-colors hover:bg-[#EFF1F4] active:bg-[#E8EAEE]'
              >
                <span aria-hidden='true' className='text-[20px] leading-none'>
                  {r.emoji}
                </span>
                <span className='min-w-0 flex-1'>
                  <span className='block truncate text-[14px] font-bold text-[#0F1419]'>
                    {r.name}
                    <span className='ml-1.5 text-[12px] font-medium text-[#6E7D91]'>{r.type}</span>
                  </span>
                  <span className='block truncate text-[12px] text-[#5A6473]'>{r.tagline}</span>
                </span>
                <span className={cn('shrink-0 text-[14px] font-bold tabular-nums', TONE_CLS[tone])}>
                  {r.totalReturnPct == null ? '—' : formatTraderSignedPercent(r.totalReturnPct)}
                </span>
                <ChevronRight className='size-4 shrink-0 text-[#9AA5B1]' aria-hidden='true' />
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

// 10. 고지
export function Disclaimer() {
  return <p className='pt-1 text-center text-[11.5px] leading-4 text-[#6E7D91]'>모의투자 기록이며 실제 투자 권유가 아닙니다.</p>
}
