'use client'

// 보유 종목 리스트 — 행(종목명·수량·평단·손익%)을 누르면 그 종목의 가장 최근 매수 이유와 보유일이 펼쳐진다.
// 아코디언은 한 번에 한 종목. 행 데이터는 서버가 포맷해 넘긴다.
import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { toneOf, toneText, type HoldingRow } from './card-utils'
import { EmptyCard } from './empty-card'

export function HoldingsAccordion({ rows }: { rows: HoldingRow[] }) {
  const [open, setOpen] = useState<string | null>(null)
  if (rows.length === 0) return <EmptyCard text="보유 종목이 없어요" />

  return (
    <ul className="overflow-hidden rounded-[16px] border border-[#E8EAEE] bg-white">
      {rows.map((r) => {
        const on = open === r.symbol
        const panelId = `holding-panel-${r.symbol}`
        return (
          <li key={r.symbol} className="border-b border-[#EFF1F4] last:border-b-0">
            <button
              type="button"
              aria-expanded={on}
              aria-controls={panelId}
              onClick={() => setOpen(on ? null : r.symbol)}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-[#F7F9FC]"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5">
                  <span className="truncate text-[14px] font-bold text-[#0F1419]">{r.name}</span>
                  <span className="shrink-0 text-[11px] text-[#6E7D91]">{r.symbol}</span>
                </div>
                <p className="mt-0.5 text-[12px] text-[#5A6473]">{r.metaText}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className={cn('text-[14px] font-bold tabular-nums', toneText[toneOf(r.pnlPct)])}>{r.pnlPctText}</p>
                <p className="text-[11px] text-[#6E7D91]">{r.holdText}</p>
              </div>
              <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-[#6E7D91] transition-transform', on && 'rotate-180')} />
            </button>
            {/* 패널은 항상 마운트하고 hidden 으로 토글한다 — 접힌 행의 aria-controls 대상도 DOM 에 있게 */}
            <div id={panelId} hidden={!on} className="border-t border-[#EFF1F4] bg-[#F7F9FC] px-4 py-3">
              <p className="text-[11px] font-bold tracking-wide text-[#6E7D91]">산 이유 · {r.buyDateText}</p>
              <p className="mt-1 text-[13px] leading-5 text-[#0F1419]">{r.buyReason ?? '남긴 이유가 없어요'}</p>
              <p className="mt-2 text-[12px] text-[#5A6473]">
                평가손익{' '}
                <span className={cn('font-semibold tabular-nums', toneText[toneOf(r.pnlPct)])}>{r.pnlKrwText}</span>
                {' · 보유 '}
                {r.holdText}
              </p>
            </div>
          </li>
        )
      })}
    </ul>
  )
}
