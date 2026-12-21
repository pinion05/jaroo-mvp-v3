'use client'

// 4. 하이라이트 원 4개 — 인스타 스토리 처럼 가로로 늘어놓고, 누르면 그 내용이 카드 1장으로 펼쳐진다.
// 선택 상태만 여기서 다룬다. 내용(종목·손익·이유)은 서버가 문자열로 만들어 넘긴다.

import { useId, useState } from 'react'
import { cn } from '@/lib/utils'
import { INK, MUTED, SUBTLE, TONE_CLASS } from './tags'
import type { HighlightItem } from './types'

export function Highlights({ items }: { items: HighlightItem[] }) {
  const [active, setActive] = useState<string | null>(null)
  const panelId = useId()
  const selected = items.find((item) => item.key === active) ?? null

  return (
    <section className="space-y-2.5">
      <div
        role="group"
        aria-label="하이라이트"
        className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-0.5 [scrollbar-width:none]"
      >
        {items.map((item) => {
          const on = item.key === active
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => setActive(on ? null : item.key)}
              aria-pressed={on}
              aria-controls={panelId}
              className="flex w-[76px] shrink-0 flex-col items-center gap-1.5"
            >
              <span
                aria-hidden="true"
                className={cn(
                  'flex size-16 items-center justify-center rounded-full border-2 text-[28px] leading-none transition-colors',
                  on
                    ? 'border-[#185FA5] bg-[#E7F0FA]'
                    : item.empty
                      ? 'border-[#E8EAEE] bg-[#F7F9FC]'
                      : 'border-[#185FA5]/40 bg-[#F0F2F5]',
                )}
              >
                {item.emoji}
              </span>
              <span className={cn('text-[12px] font-semibold', on ? INK : item.empty ? MUTED : SUBTLE)}>{item.label}</span>
            </button>
          )
        })}
      </div>

      {/* 펼쳐지는 패널은 aria-live region — 원을 눌러 바뀐 내용을 스크린리더가 읽어 준다 */}
      <div id={panelId} role="region" aria-live="polite" aria-label="선택한 하이라이트" className="min-h-[52px]">
        {selected ? (
          <article className="rounded-[16px] bg-[#F7F9FC] px-4 py-3">
            <p className="flex items-center gap-1.5 text-[12px] font-bold tracking-wide text-[#5A6473]">
              <span aria-hidden="true">{selected.emoji}</span>
              {selected.label}
            </p>
            {selected.empty ? (
              <p className="mt-1.5 text-[14px] leading-5 text-[#6E7D91]">아직 없어요</p>
            ) : (
              <>
                <p className="mt-1 text-[15px] font-semibold leading-[1.4] text-[#0F1419]">{selected.title}</p>
                <p className="mt-0.5 text-[22px] font-bold leading-[1.2] tabular-nums">
                  <span className={TONE_CLASS[selected.tone]}>{selected.value}</span>
                  {selected.meta ? <span className="ml-1.5 text-[12px] font-medium text-[#6E7D91]">{selected.meta}</span> : null}
                </p>
                {selected.sub ? <p className="mt-1.5 line-clamp-2 text-[13px] leading-5 text-[#5A6473]">{selected.sub}</p> : null}
              </>
            )}
          </article>
        ) : (
          <p className="px-0.5 text-[12px] leading-4 text-[#6E7D91]">원을 누르면 그 장면이 펼쳐져요</p>
        )}
      </div>
    </section>
  )
}
