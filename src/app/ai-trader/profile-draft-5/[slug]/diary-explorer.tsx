'use client'

// 시안 5의 클라이언트 조각 — 달력에서 날짜를 고르면 그날 제목·타임라인이 함께 바뀐다.
// 서버가 미리 만든 문자열 뷰(CalendarView·DayView)만 받아 그린다. 여기서 Date 를 만들지 않는다.
import { useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CalendarView, DayView, PnlTone, TimelineItemView } from './diary-views'

const DOT_CLS: Record<PnlTone, string> = {
  profit: 'bg-[color:var(--jaroo-profit)]',
  loss: 'bg-[color:var(--jaroo-loss)]',
  flat: 'bg-[#C9D0D8]',
}
const PNL_TEXT_CLS: Record<PnlTone, string> = {
  profit: 'text-[color:var(--jaroo-profit)]',
  loss: 'text-[color:var(--jaroo-loss)]',
  flat: 'text-[#6E7D91]',
}

export function DiaryExplorer({ calendar, days, children }: { calendar: CalendarView; days: DayView[]; children?: ReactNode }) {
  const [selected, setSelected] = useState(calendar.latestDate)
  const dayRef = useRef<HTMLDivElement>(null)
  const cellRefs = useRef(new Map<string, HTMLButtonElement>())

  const index = days.findIndex((d) => d.date === selected)
  const day = days[index] ?? days[days.length - 1]
  if (!day) return null

  const select = (date: string, align: ScrollLogicalPosition) => {
    setSelected(date)
    // 헤더가 sticky 라서 그날 제목이 가려지지 않게 scroll-mt 를 둔다.
    requestAnimationFrame(() => dayRef.current?.scrollIntoView({ block: align, behavior: 'smooth' }))
  }
  const move = (delta: number) => {
    const next = days[index + delta]
    if (next) select(next.date, 'start')
  }
  const onGridKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const delta =
      e.key === 'ArrowLeft' ? -1 : e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' ? -7 : e.key === 'ArrowDown' ? 7 : null
    let target: number | null = null
    if (delta !== null) target = index + delta
    else if (e.key === 'Home') target = 0
    else if (e.key === 'End') target = days.length - 1
    if (target === null) return
    e.preventDefault()
    const next = days[target]
    if (!next) return
    setSelected(next.date)
    cellRefs.current.get(next.date)?.focus()
  }

  return (
    <>
      {/* 3. 수익 달력 */}
      <section aria-labelledby='diary-calendar-heading' className='rounded-[14px] border border-[#E8EAEE] bg-white px-2 pb-2 pt-3'>
        <div className='flex items-baseline justify-between gap-2 px-1.5'>
          <h2 id='diary-calendar-heading' className='text-[13px] font-bold text-[#0F1419]'>
            수익 달력
          </h2>
          <p className='text-[12px] tabular-nums text-[#6E7D91]'>
            {calendar.rangeLabel} · {calendar.tradingDays}거래일
          </p>
        </div>
        <div role='grid' aria-label='날짜별 실현손익 달력' onKeyDown={onGridKeyDown} className='mt-2'>
          <div role='row' className='grid grid-cols-7'>
            {calendar.weekdays.map((w, i) => (
              <div
                key={w}
                role='columnheader'
                className={cn('pb-1 text-center text-[11px] font-medium', i === 0 ? 'text-[#C03636]' : i === 6 ? 'text-[#2563EB]' : 'text-[#6E7D91]')}
              >
                {w}
              </div>
            ))}
          </div>
          {calendar.weeks.map((week, wi) => (
            <div key={wi} role='row' className='grid grid-cols-7'>
              {week.map((cell, ci) => {
                const date = cell.date
                if (!date || cell.day == null) {
                  return <div key={ci} role='gridcell' aria-hidden='true' className='h-11' />
                }
                const isSelected = date === selected
                const isToday = date === calendar.latestDate
                return (
                  <div key={ci} role='gridcell' className='p-[1px]'>
                    <button
                      type='button'
                      ref={(el) => {
                        if (el) cellRefs.current.set(date, el)
                        else cellRefs.current.delete(date)
                      }}
                      aria-pressed={isSelected}
                      aria-label={cell.label}
                      tabIndex={isSelected ? 0 : -1}
                      onClick={() => select(date, 'nearest')}
                      className={cn(
                        'flex h-11 w-full flex-col items-center justify-center rounded-[10px] border-2 border-transparent transition-colors',
                        isSelected ? 'bg-[#0F1419] text-white' : 'text-[#0F1419] hover:bg-[#F7F9FC]',
                        isToday && 'border-[#185FA5]'
                      )}
                    >
                      <span className={cn('text-[13px] leading-4 tabular-nums', isToday && 'font-bold')}>{cell.day}</span>
                      <span aria-hidden='true' className={cn('my-0.5 size-1.5 rounded-full', DOT_CLS[cell.pnlTone])} />
                      {cell.tags > 0 ? (
                        <span
                          className={cn(
                            'rounded-full px-1 text-[10px] font-semibold leading-[14px] tabular-nums',
                            isSelected ? 'bg-white/20 text-white' : 'bg-[#EFF1F4] text-[#5A6473]'
                          )}
                        >
                          {cell.tags}
                        </span>
                      ) : (
                        <span className='h-3.5' />
                      )}
                    </button>
                  </div>
                )
              })}
            </div>
          ))}
        </div>
        <p className='mt-1.5 flex items-center gap-3 px-1.5 text-[11px] text-[#6E7D91]'>
          <span className='flex items-center gap-1'>
            <span aria-hidden='true' className={cn('size-1.5 rounded-full', DOT_CLS.profit)} /> 실현 이익
          </span>
          <span className='flex items-center gap-1'>
            <span aria-hidden='true' className={cn('size-1.5 rounded-full', DOT_CLS.loss)} /> 실현 손실
          </span>
          <span className='flex items-center gap-1'>
            <span aria-hidden='true' className={cn('size-1.5 rounded-full', DOT_CLS.flat)} /> 없음
          </span>
          <span className='ml-auto'>숫자는 그날 판단 수</span>
        </p>
      </section>

      {/* 4. 선택 날짜 제목 */}
      <section
        ref={dayRef}
        aria-labelledby='diary-day-heading'
        className='scroll-mt-20 rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3'
      >
        <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
          <h2 id='diary-day-heading' aria-live='polite' className='text-[15px] font-bold tabular-nums text-[#0F1419]'>
            {day.short} <span className='text-[#185FA5]'>{day.weekdayShort}</span>
            <span className='mx-1.5 text-[#C9D0D8]'>·</span>
            <span className='text-[13px] font-medium text-[#5A6473]'>{day.summary}</span>
          </h2>
          <span
            className={cn(
              'text-[13px] tabular-nums',
              day.pnlText == null ? 'font-medium text-[#6E7D91]' : cn('font-bold', PNL_TEXT_CLS[day.pnlTone])
            )}
          >
            {day.pnlText ?? '실현손익 없음'}
          </span>
        </div>
      </section>

      {/* 5. 그날 거래 타임라인 */}
      <section aria-labelledby='diary-timeline-heading' className='rounded-[14px] border border-[#E8EAEE] bg-white px-3.5 py-3'>
        <div className='flex items-baseline justify-between'>
          <h2 id='diary-timeline-heading' className='text-[13px] font-bold text-[#0F1419]'>
            그날의 판단
          </h2>
          {day.hasJudgments ? <span className='text-[12px] tabular-nums text-[#6E7D91]'>{day.items.length}건</span> : null}
        </div>
        {day.items.length === 0 ? (
          <p className='mt-3 text-[13.5px] leading-6 text-[#5A6473]'>이날은 아무것도 하지 않았어요 — 그것도 판단이에요</p>
        ) : (
          <ol className='mt-2'>
            {day.items.map((item, i) => (
              <TimelineRow key={item.id} item={item} last={i === day.items.length - 1} />
            ))}
          </ol>
        )}
      </section>

      {/* 6. 지금 보유 — 서버 컴포넌트 슬롯 */}
      {children}

      {/* 7. 날짜 이동 */}
      <nav
        aria-label='날짜 이동'
        className='sticky bottom-2 z-10 grid grid-cols-2 gap-1.5 rounded-[14px] border border-[#E8EAEE] bg-white/95 p-1.5 shadow-[0_4px_16px_rgba(15,20,25,0.10)] backdrop-blur'
      >
        <button
          type='button'
          onClick={() => move(-1)}
          disabled={index <= 0}
          className='flex h-10 items-center justify-center gap-1 rounded-[10px] text-[13px] font-semibold text-[#0F1419] transition-colors hover:bg-[#F7F9FC] active:bg-[#EFF1F4] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent'
        >
          <ChevronLeft className='size-4' aria-hidden='true' />
          이전 날
        </button>
        <button
          type='button'
          onClick={() => move(1)}
          disabled={index >= days.length - 1}
          className='flex h-10 items-center justify-center gap-1 rounded-[10px] text-[13px] font-semibold text-[#0F1419] transition-colors hover:bg-[#F7F9FC] active:bg-[#EFF1F4] disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent'
        >
          다음 날
          <ChevronRight className='size-4' aria-hidden='true' />
        </button>
      </nav>
    </>
  )
}

/** 세로 라인 + 시각 라벨 + 태그 + 종목 + 체결 상태 + rationale. */
function TimelineRow({ item, last }: { item: TimelineItemView; last: boolean }) {
  // rationale 은 기본 3줄까지 — 모바일엔 hover 가 없으니 탭으로 펼친다.
  const [expanded, setExpanded] = useState(false)
  return (
    <li className='flex gap-x-2 pb-5 last:pb-0'>
      <span className='w-11 shrink-0 text-right text-[12.5px] font-semibold leading-5 tabular-nums text-[#5A6473]'>
        {item.time || '—'}
      </span>
      <span aria-hidden='true' className='relative flex w-3 shrink-0 justify-center'>
        {last ? null : <span className='absolute -bottom-5 left-1/2 top-2 w-px -translate-x-1/2 bg-[#E8EAEE]' />}
        <span className={cn('relative mt-1.5 size-2 rounded-full ring-2 ring-white', item.dotCls)} />
      </span>
      <div className='min-w-0 flex-1'>
        <div className='flex flex-wrap items-center gap-x-2 gap-y-1'>
          <span className={cn('rounded-[6px] px-2 py-0.5 text-[12px] font-bold', item.badgeCls)}>{item.decisionLabel}</span>
          <span className='min-w-0 text-[14.5px] font-bold leading-5 text-[#0F1419]'>{item.name}</span>
          {item.symbol && item.symbol !== item.name ? (
            <span className='font-mono text-[12px] text-[#6E7D91]'>{item.symbol}</span>
          ) : null}
          {item.status ? (
            <span
              className={cn('ml-auto rounded-[5px] px-1.5 py-0.5 text-[11px] font-semibold', item.status.cls)}
              title={item.status.reason ?? undefined}
            >
              {item.status.label}
            </span>
          ) : null}
        </div>
        {item.quantityText || item.status?.reason ? (
          <p className='mt-0.5 text-[12.5px] leading-5 text-[#5A6473]'>
            {[item.quantityText, item.status?.reason].filter(Boolean).join(' · ')}
          </p>
        ) : null}
        {item.rationale ? (
          <button
            type='button'
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className={cn('mt-1 block w-full text-left text-[13.5px] leading-[1.55] text-[#374151]', !expanded && 'line-clamp-3')}
          >
            {item.rationale}
          </button>
        ) : null}
      </div>
    </li>
  )
}
