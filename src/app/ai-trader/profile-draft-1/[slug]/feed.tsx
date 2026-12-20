'use client'

// 5-한마디 탭 — timeline 을 SNS 피드처럼. 날짜(게시물)마다 "판단 N건 보기"로 펼친다.
// 펼침 상태만 여기서 다룬다. 날짜 라벨·헤드라인·태그·판단 아이템은 서버가 만들어 넘긴다.

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { DecisionChip, EmptyNote, INK, JudgmentRow, MUTED } from './tags'
import type { FeedDay } from './types'

export function FeedTab({ days }: { days: FeedDay[] }) {
  if (days.length === 0) return <EmptyNote>아직 기록이 없어요</EmptyNote>
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <DayPost key={day.date} day={day} />
      ))}
    </div>
  )
}

function DayPost({ day }: { day: FeedDay }) {
  const [open, setOpen] = useState(false)
  const listId = useId()
  return (
    <article className="rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3.5">
      <header className="flex items-center gap-2">
        <h4 className={cn('text-[13px] font-bold', INK)}>{day.label}</h4>
        {day.isToday ? (
          <span className="rounded-full bg-[#E7F0FA] px-1.5 py-0.5 text-[11px] font-bold text-[#185FA5]">오늘</span>
        ) : null}
      </header>

      <p className={cn('mt-1.5 text-[15px] leading-[1.6]', day.headline ? cn('font-medium', INK) : MUTED)}>
        {day.headline ?? '그날 남긴 말이 없어요'}
      </p>

      <div className="mt-2.5 flex flex-wrap items-center gap-1">
        {day.chips.map((chip) => (
          <DecisionChip key={chip.label} decision={chip.decision}>
            {chip.label}
          </DecisionChip>
        ))}
        {day.items.length > 0 ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            aria-expanded={open}
            aria-controls={listId}
            className="ml-auto inline-flex items-center gap-0.5 py-0.5 text-[12px] font-semibold text-[#185FA5]"
          >
            판단 {day.items.length}건 {open ? '접기' : '보기'}
            <ChevronDown aria-hidden="true" className={cn('size-3.5 transition-transform', open && 'rotate-180')} />
          </button>
        ) : null}
      </div>

      <ul id={listId} hidden={!open} className="mt-3 space-y-2.5 border-t border-[#EFF1F4] pt-3">
        {day.items.map((item) => (
          <li key={item.id}>
            <JudgmentRow item={item} />
          </li>
        ))}
      </ul>
    </article>
  )
}
