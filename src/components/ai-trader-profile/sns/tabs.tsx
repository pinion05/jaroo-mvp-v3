'use client'

// 5. sticky 탭(한마디 · 일지 · 성적표 · 보유). 활성 탭 상태만 여기서 다룬다.
// a11y: roving tabindex(활성 탭만 tabIndex 0, 방향키로 포커스도 옮긴다) · 패널은 모두 마운트 + hidden 토글.
// 각 패널과 뒤따르는 섹션(children)은 서버 컴포넌트가 만들어 넘긴다.
// 탭 바의 sticky 컨테이닝 블록이 이 컴포넌트 루트라서, 라이벌·뉴스까지 지나가는 동안 붙어 있는다.

import { useState, type KeyboardEvent, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { INK, MUTED } from './tags'

export type ProfileTabKey = 'word' | 'log' | 'report' | 'holdings'
export type ProfileTab = { key: ProfileTabKey; label: string; panel: ReactNode }

const TAB_ID = (key: ProfileTabKey) => `profile-d1-tab-${key}`
const PANEL_ID = (key: ProfileTabKey) => `profile-d1-panel-${key}`

export function ProfileTabs({ tabs, children }: { tabs: ProfileTab[]; children?: ReactNode }) {
  const [active, setActive] = useState<ProfileTabKey>('word')

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const index = Math.max(0, tabs.findIndex((tab) => tab.key === active))
    const step = event.key === 'ArrowRight' ? 1 : tabs.length - 1
    const next = tabs[(index + step) % tabs.length]
    if (!next) return
    setActive(next.key)
    document.getElementById(TAB_ID(next.key))?.focus()
  }

  return (
    <div className="space-y-5">
      <div
        role="tablist"
        aria-label="트레이더 기록"
        className="sticky top-0 z-10 -mx-4 flex border-b border-[#EFF1F4] bg-white/95 px-4 backdrop-blur"
      >
        {tabs.map((tab) => {
          const on = tab.key === active
          return (
            <button
              key={tab.key}
              id={TAB_ID(tab.key)}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={PANEL_ID(tab.key)}
              tabIndex={on ? 0 : -1}
              onClick={() => setActive(tab.key)}
              onKeyDown={onKeyDown}
              className={cn(
                'relative py-3 pr-7 text-[14px] font-semibold transition-colors',
                on ? INK : MUTED,
              )}
            >
              {tab.label}
              {on ? (
                <span aria-hidden="true" className="absolute inset-x-3 bottom-0 h-0.5 rounded-t-full bg-[#185FA5]" />
              ) : null}
            </button>
          )
        })}
      </div>

      {/* 패널은 모두 마운트하고 hidden 으로 토글한다 — 비활성 탭의 aria-controls 대상이 항상 DOM 에 있게.
          tabIndex={0} 은 WAI-ARIA Tabs 관례(패널 안에 포커스able 요소가 없어도 키보드로 들어올 수 있게). */}
      {tabs.map((tab) => (
        <div
          key={tab.key}
          id={PANEL_ID(tab.key)}
          role="tabpanel"
          aria-labelledby={TAB_ID(tab.key)}
          tabIndex={0}
          hidden={tab.key !== active}
          className="space-y-3"
        >
          {tab.panel}
        </div>
      ))}

      {children}
    </div>
  )
}
