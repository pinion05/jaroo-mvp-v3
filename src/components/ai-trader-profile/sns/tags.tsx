// 시안 1 공용 태그·라벨 — 상태·이벤트 없음. 서버 sections 와 클라이언트 feed 양쪽에서 쓴다.

import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { formatTraderSignedPercent, getTraderHoldingTone } from '@/lib/ai-trader/trader-holdings'
import type { Decision, FeedItem, OrderStatusKind, Tone } from './types'

export const INK = 'text-[#0F1419]'
export const MUTED = 'text-[#6E7D91]'
export const SUBTLE = 'text-[#5A6473]'

/** tone → Tailwind 색 유틸. 플러스는 profit, 마이너스는 loss, 0 은 본문색 */
export const TONE_CLASS: Record<Tone, string> = {
  gain: 'text-[color:var(--jaroo-profit)]',
  loss: 'text-[color:var(--jaroo-loss)]',
  neutral: INK,
}

/** 수익률 부호 → tone (null 은 neutral) */
export const toneOf = (value: number | null): Tone => (value === null ? 'neutral' : getTraderHoldingTone(value))

/** 섹션 라벨 — ledger 소제목 톤(12px 볼드·트래킹) */
export function SectionTitle({ children, className }: { children: ReactNode; className?: string }) {
  return <h3 className={cn('text-[12px] font-bold tracking-wide', SUBTLE, className)}>{children}</h3>
}

/** 부호 있는 수익률 — 플러스 profit / 마이너스 loss / null 은 '—' */
export function SignedPct({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className={cn(MUTED, className)}>—</span>
  return <span className={cn('tabular-nums', TONE_CLASS[toneOf(value)], className)}>{formatTraderSignedPercent(value)}</span>
}

const DECISION_TAG: Record<Decision, { label: string; tag: string }> = {
  buy: { label: '매수', tag: 'bg-[#FDECEC] text-[#C03636]' },
  sell: { label: '매도', tag: 'bg-[#E7F0FA] text-[#2563EB]' },
  hold: { label: '관망', tag: 'bg-[#F1F3F5] text-[#5A6473]' },
}

export function decisionLabel(decision: Decision): string {
  return DECISION_TAG[decision].label
}

/** 매수/매도/관망 태그 — ledger 페이지와 같은 색 */
export function DecisionTag({ decision }: { decision: Decision }) {
  return (
    <span className={cn('shrink-0 rounded-[6px] px-1.5 py-0.5 text-[11px] font-bold', DECISION_TAG[decision].tag)}>
      {DECISION_TAG[decision].label}
    </span>
  )
}

/** 하루 요약 칩("매수 2") — 태그와 같은 색에 둥근 형태 */
export function DecisionChip({ decision, children }: { decision: Decision; children: ReactNode }) {
  return <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-semibold', DECISION_TAG[decision].tag)}>{children}</span>
}

/** 체결 상태 — 매수·매도에만 의미가 있다(관망은 주문이 없다). ledger 문구를 따른다 */
export const ORDER_STATUS: Record<OrderStatusKind, { label: string; cls: string }> = {
  filled: { label: '체결 완료', cls: 'bg-[#E8F7EE] text-[#15803D]' },
  failed: { label: '체결 실패', cls: 'bg-[#FDECEC] text-[#C03636]' },
  pending: { label: '미체결', cls: 'bg-[#FAEEDA] text-[#854F0B]' },
}

export function OrderStatusTag({ kind, title }: { kind: OrderStatusKind | null; title?: string | null }) {
  if (!kind) return null
  return (
    <span title={title ?? undefined} className={cn('shrink-0 rounded-[5px] px-1.5 py-0.5 text-[11px] font-semibold', ORDER_STATUS[kind].cls)}>
      {ORDER_STATUS[kind].label}
    </span>
  )
}

/** 판단 아이템 한 줄 — 태그 · 종목 · 시각 · 체결 상태, 아래 이유(clamp) */
export function JudgmentRow({ item, clamp = 2 }: { item: FeedItem; clamp?: 2 | 3 }) {
  return (
    <div className='flex flex-col gap-1'>
      <div className='flex items-center gap-1.5'>
        <DecisionTag decision={item.decision} />
        <span className={cn('min-w-0 truncate text-[13px] font-semibold', INK)}>{item.name}</span>
        <span className={cn('ml-auto shrink-0 text-[11px] tabular-nums', MUTED)}>{item.time}</span>
        <OrderStatusTag kind={item.status} title={item.error} />
      </div>
      <p className={cn('text-[13px] leading-5', SUBTLE, clamp === 2 ? 'line-clamp-2' : 'line-clamp-3')}>{item.rationale}</p>
    </div>
  )
}

/** 짧은 빈 상태 문구 */
export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className={cn('text-[13px] leading-5', MUTED)}>{children}</p>
}
