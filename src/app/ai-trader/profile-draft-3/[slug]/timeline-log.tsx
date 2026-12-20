// 시안 3 · PLAYER NEWS형 일지(최근 7일). 날짜+헤드라인+요약만 보이고, 누르면 그날 판단 아이템이 펼쳐진다.
// 펼침 상태는 여기만 필요해서 클라이언트 컴포넌트로 분리 — 서버 페이지에서 days(직렬화 가능)만 넘긴다.
'use client'

import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { DayGroup, LedgerJudgment } from '@/lib/ai-trader/profile-types'
import { formatTraderKrw, formatTraderQuantity } from '@/lib/ai-trader/trader-holdings'
import { shortDate, shortTime, shortWeekday } from './format'

const DECISION_LABEL: Record<NonNullable<LedgerJudgment['decision']>, string> = { buy: '매수', sell: '매도', hold: '관망' }
const DECISION_CLS: Record<NonNullable<LedgerJudgment['decision']>, string> = {
  buy: 'bg-[#FDECEC] text-[#C03636]',
  sell: 'bg-[#E7F0FA] text-[#2563EB]',
  hold: 'bg-[#F1F3F5] text-[#5A6473]',
}

export function TimelineLog({ days }: { days: DayGroup[] }) {
  const [openDate, setOpenDate] = useState<string | null>(null)
  if (days.length === 0) {
    return (
      <section className="overflow-hidden rounded-2xl border border-[#E8EAEE] bg-white">
        <div className="px-4 pt-3">
          <h2 className="text-[13px] font-bold tracking-tight text-[#0F1419]">일지</h2>
        </div>
        <p className="px-4 pb-3.5 pt-2 text-[12px] leading-5 text-[#6E7D91]">아직 남긴 날이 없어요</p>
      </section>
    )
  }
  return (
    <section className="overflow-hidden rounded-2xl border border-[#E8EAEE] bg-white">
      <div className="flex items-baseline justify-between gap-3 px-4 pt-3">
        <h2 className="text-[13px] font-bold tracking-tight text-[#0F1419]">일지</h2>
        <span className="shrink-0 text-[11px] font-medium text-[#6E7D91]">최근 {days.length}일</span>
      </div>
      <ul className="mt-1 divide-y divide-[#EFF1F4]">
        {days.map((day) => {
          const isOpen = openDate === day.date
          const panelId = `day-${day.date}`
          return (
            <li key={day.date}>
              <button
                type="button"
                aria-expanded={isOpen}
                aria-controls={panelId}
                onClick={() => setOpenDate(isOpen ? null : day.date)}
                className="flex w-full items-start gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F7F9FC] active:bg-[#F7F9FC]"
              >
                <div className="w-[44px] shrink-0 pt-px">
                  <div className="text-[12px] font-bold tabular-nums text-[#0F1419]">{shortDate(day.date)}</div>
                  <div className="text-[11px] text-[#6E7D91]">{shortWeekday(day.weekday)}</div>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="line-clamp-2 text-[13px] font-semibold leading-5 text-[#0F1419]">
                    {day.headline ?? `판단 ${day.items.length}건`}
                  </div>
                  {day.summary ? <div className="mt-0.5 line-clamp-1 text-[12px] leading-[18px] text-[#5A6473]">{day.summary}</div> : null}
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {day.filledBuys > 0 ? <Pill cls={DECISION_CLS.buy}>매수 {day.filledBuys}</Pill> : null}
                    {day.filledSells > 0 ? <Pill cls={DECISION_CLS.sell}>매도 {day.filledSells}</Pill> : null}
                    {day.holds > 0 ? <Pill cls={DECISION_CLS.hold}>관망 {day.holds}</Pill> : null}
                    {day.failed > 0 ? <Pill cls="bg-[#FAEEDA] text-[#854F0B]">실패 {day.failed}</Pill> : null}
                  </div>
                </div>
                <ChevronDown aria-hidden className={cn('mt-1 size-4 shrink-0 text-[#6E7D91] transition-transform', isOpen && 'rotate-180')} />
              </button>
              {isOpen ? (
                <ul id={panelId} className="mx-4 mb-3 space-y-2.5 border-t border-[#EFF1F4] pt-2.5">
                  {day.items.length === 0 ? <li className="text-[12px] text-[#6E7D91]">남은 판단 기록이 없어요</li> : null}
                  {day.items.map((j, i) => (
                    <JudgmentItem key={j.logId ?? `${day.date}-${i}`} j={j} />
                  ))}
                </ul>
              ) : null}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

function Pill({ cls, children }: { cls: string; children: ReactNode }) {
  return <span className={cn('rounded-md px-1.5 py-px text-[10px] font-semibold tabular-nums', cls)}>{children}</span>
}

function JudgmentItem({ j }: { j: LedgerJudgment }) {
  const d = j.decision
  const status = j.orderStatus ?? j.order?.orderStatus ?? null
  const name = j.symbolName ?? j.symbol ?? null
  const time = shortTime(j.at ?? j.loopAt)
  return (
    <li className="flex items-start gap-2 text-[12px] leading-[18px]">
      <span className={cn('mt-px shrink-0 rounded-[5px] px-1.5 py-px text-[10px] font-bold', d ? DECISION_CLS[d] : DECISION_CLS.hold)}>
        {d ? DECISION_LABEL[d] : '판단'}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 font-semibold text-[#0F1419]">
          {time ? <span className="tabular-nums text-[#6E7D91]">{time}</span> : null}
          {name ? <span className="truncate">{name}</span> : null}
          {j.quantity != null && j.quantity > 0 && j.priceKrw != null ? (
            <span className="font-medium tabular-nums text-[#5A6473]">
              {formatTraderQuantity(j.quantity)} · {formatTraderKrw(j.priceKrw)}
            </span>
          ) : null}
          {d !== 'hold' && status ? <OrderPill status={status} /> : null}
        </div>
        {j.rationale ? <p className="mt-0.5 text-[#5A6473]">{j.rationale}</p> : null}
      </div>
    </li>
  )
}

/** 원장 페이지의 OrderStatus 와 같은 매핑(placed/filled=체결, failed=실패, 그 외=미체결). */
function OrderPill({ status }: { status: string }) {
  const filled = status === 'placed' || status === 'filled'
  const failed = status === 'failed'
  const label = filled ? '체결 완료' : failed ? '체결 실패' : '미체결'
  const cls = filled ? 'bg-[#E8F7EE] text-[#15803D]' : failed ? 'bg-[#FDECEC] text-[#C03636]' : 'bg-[#FAEEDA] text-[#854F0B]'
  return <span className={cn('rounded-[5px] px-1.5 py-px text-[10px] font-semibold', cls)}>{label}</span>
}
