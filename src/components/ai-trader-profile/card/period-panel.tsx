'use client'

// 기간 세그먼트(30일 / 전체) + 기간 지표(실현손익 · 승/패 · 평균 보유일) + 수익 곡선.
// 두 기간 데이터는 서버가 계산해 넘기고, 여기는 토글만 한다. 수익률 큰 숫자는 히어로 카드(전체)에만 있다.
import { useState } from 'react'
import { cn } from '@/lib/utils'
import { toneText, type PeriodView, type Tone } from './card-utils'
import { ReturnCurve } from './return-curve'

export function PeriodPanel({ periods }: { periods: PeriodView[] }) {
  // 기본은 '전체' — 히어로 카드의 누적 수익률과 곡선이 같은 기간으로 시작한다
  const [idx, setIdx] = useState(() => Math.max(0, periods.findIndex((p) => p.key === 'all')))
  const current = periods[idx]
  if (!current) return null

  return (
    <section className="rounded-[16px] border border-[#E8EAEE] bg-white p-4">
      <div role="group" aria-label="기간" className="grid grid-cols-2 gap-0.5 rounded-[10px] bg-[#F1F3F5] p-0.5">
        {periods.map((p, i) => {
          const on = i === idx
          return (
            <button
              key={p.key}
              type="button"
              aria-pressed={on}
              onClick={() => setIdx(i)}
              className={cn(
                'rounded-[8px] py-1.5 text-[13px] font-semibold transition-colors',
                on ? 'bg-white text-[#0F1419] shadow-[0_1px_2px_rgba(15,20,25,0.08)]' : 'text-[#5A6473]',
              )}
            >
              {p.label}
            </button>
          )
        })}
      </div>

      <dl className="mt-3 grid grid-cols-3 gap-2">
        <Stat label="실현손익" value={current.realizedText} tone={current.tone} />
        <Stat label="승 / 패" value={`${current.wins}승 ${current.losses}패`} />
        <Stat label="평균 보유일" value={current.avgHoldText} />
      </dl>
      <p className="mt-1 text-[11px] text-[#6E7D91]">{current.noteText}</p>

      <div className="my-3 h-px bg-[#EFF1F4]" />

      <ReturnCurve
        id={current.key}
        points={current.points}
        tone={current.curveTone}
        endLabel={current.curveEndText}
        ariaLabel={`${current.label} 실현손익 누적 곡선`}
      />
      <div className="mt-1 flex items-center justify-between gap-2 text-[11px] text-[#6E7D91]">
        <span>실현손익 누적 · 평가손익 제외</span>
        <span className="tabular-nums">{current.rangeText}</span>
      </div>
    </section>
  )
}

function Stat({ label, value, tone = 'flat' }: { label: string; value: string; tone?: Tone }) {
  return (
    <div className="min-w-0">
      <dt className="text-[11px] font-semibold text-[#6E7D91]">{label}</dt>
      <dd className={cn('mt-0.5 truncate text-[16px] font-extrabold tabular-nums', toneText[tone])}>{value}</dd>
    </div>
  )
}
