'use client'

// 시안 4의 펼침/접기 전용 클라이언트 컴포넌트.
// page.tsx 는 서버 컴포넌트라 이벤트 핸들러를 달 수 없다 — 상태는 여기서만 다룬다.

import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'

// Tailwind 은 소스에 있는 완전한 클래스 이름만 생성한다 — 동적 `line-clamp-${n}` 은 안 된다.
const CLAMP_CLASS: Record<number, string> = {
  2: 'line-clamp-2',
  3: 'line-clamp-3',
  4: 'line-clamp-4',
}

function ExpandButton({
  open,
  onToggle,
  controls,
  expandLabel = '더 보기',
  collapseLabel = '접기',
}: {
  open: boolean
  onToggle: () => void
  controls?: string
  expandLabel?: string
  collapseLabel?: string
}) {
  return (
    <button
      type='button'
      onClick={onToggle}
      aria-expanded={open}
      aria-controls={controls}
      className='inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#185FA5]'
    >
      {open ? collapseLabel : expandLabel}
      <ChevronDown className={cn('size-3.5 transition-transform', open && 'rotate-180')} aria-hidden='true' />
    </button>
  )
}

/** N줄 클램프 + "더 보기/접기". 클램프 안에 본문이 다 들어가면 토글을 숨긴다. */
export function ClampText({ text, lines = 4 }: { text: string; lines?: number }) {
  const [open, setOpen] = useState(false)
  const [overflowing, setOverflowing] = useState(false)
  const ref = useRef<HTMLParagraphElement>(null)
  const id = useId()
  const clampClass = CLAMP_CLASS[lines] ?? CLAMP_CLASS[4]

  useEffect(() => {
    const el = ref.current
    // 펼친 상태는 클램프가 없어 측정할 게 없다 — 직전 상태를 유지한다(버튼이 사라지면 못 접는다).
    if (!el || open) return
    const measure = () => setOverflowing(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, open, clampClass])

  return (
    <div>
      <p ref={ref} id={id} className={cn('text-[14px] leading-[1.65] text-[#0F1419]', !open && clampClass)}>
        {text}
      </p>
      {overflowing || open ? (
        <div className='mt-1.5'>
          <ExpandButton open={open} onToggle={() => setOpen((v) => !v)} controls={id} />
        </div>
      ) : null}
    </div>
  )
}

/** 규칙 리스트 — 기본 `limit`줄만 보여 주고, 펼치면 전부. */
export function RuleList({ rules, limit = 3 }: { rules: string[]; limit?: number }) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const visible = open ? rules : rules.slice(0, limit)
  const hasMore = rules.length > limit

  return (
    <div>
      <ol id={id} className='space-y-2.5'>
        {visible.map((rule, index) => (
          <li key={rule} className='flex gap-2.5'>
            <span
              className='mt-[3px] flex size-5 shrink-0 items-center justify-center rounded-full bg-[#F0F2F5] text-[11px] font-bold text-[#5A6473]'
              aria-hidden='true'
            >
              {index + 1}
            </span>
            <p className='text-[13px] leading-[1.6] text-[#0F1419]'>{rule}</p>
          </li>
        ))}
      </ol>
      {hasMore ? (
        <div className='mt-1.5'>
          <ExpandButton open={open} onToggle={() => setOpen((v) => !v)} controls={id} />
        </div>
      ) : null}
    </div>
  )
}

/** 성적 요약 아코디언 — 기본 펼침. */
export function SummaryAccordion({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true)
  const id = useId()

  return (
    <section className='rounded-[16px] border border-[#E8EAEE] bg-white'>
      <button
        type='button'
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={id}
        className='flex w-full items-center justify-between px-4 py-3 text-left'
      >
        <span className='text-[12px] font-bold tracking-wide text-[#6E7D91]'>{title}</span>
        <span className='inline-flex items-center gap-0.5 text-[12px] font-semibold text-[#5A6473]'>
          {open ? '접기' : '펼치기'}
          <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden='true' />
        </span>
      </button>
      <div id={id} hidden={!open} className='border-t border-[#EFF1F4] px-4 pb-4 pt-3'>
        {children}
      </div>
    </section>
  )
}
