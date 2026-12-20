'use client'

// 탭 3개(거래 내역 · 성적표 · 한마디). 패널은 서버 컴포넌트가 만들어 넘기고 여기는 활성 탭만 바꾼다.
// 패널은 모두 마운트한 채 hidden 처리해 전환이 즉시 되고 aria-controls 대상이 항상 있다.
import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'

export type ProfileTabKey = 'trades' | 'report' | 'word'

export type ProfileTab = { key: ProfileTabKey; label: string; count?: number; panel: ReactNode }

export function ProfileTabs({ tabs }: { tabs: ProfileTab[] }) {
  const [active, setActive] = useState<ProfileTabKey>(tabs[0]?.key ?? 'trades')

  // ← → 로 탭 이동 (포커스도 따라간다)
  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
    e.preventDefault()
    const i = Math.max(0, tabs.findIndex((t) => t.key === active))
    const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]
    if (!next) return
    setActive(next.key)
    e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[tabs.indexOf(next)]?.focus()
  }

  return (
    <section className="overflow-hidden rounded-[16px] border border-[#E8EAEE] bg-white">
      <div role="tablist" aria-label="트레이더 기록" className="grid grid-cols-3 border-b border-[#E8EAEE]">
        {tabs.map((t) => {
          const on = t.key === active
          return (
            <button
              key={t.key}
              id={`profile-tab-${t.key}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={`profile-panel-${t.key}`}
              onClick={() => setActive(t.key)}
              onKeyDown={onKeyDown}
              className={cn(
                'relative py-3 text-[13px] font-semibold transition-colors',
                on ? 'text-[#0F1419]' : 'text-[#6E7D91]',
              )}
            >
              {t.label}
              {t.count !== undefined ? (
                <span className="ml-1 text-[11px] font-medium tabular-nums text-[#6E7D91]">{t.count}</span>
              ) : null}
              {on ? <span aria-hidden="true" className="absolute inset-x-4 bottom-0 h-0.5 rounded-t-full bg-[#185FA5]" /> : null}
            </button>
          )
        })}
      </div>
      {tabs.map((t) => (
        <div
          key={t.key}
          id={`profile-panel-${t.key}`}
          role="tabpanel"
          aria-labelledby={`profile-tab-${t.key}`}
          hidden={t.key !== active}
          className="p-4"
        >
          {t.panel}
        </div>
      ))}
    </section>
  )
}
