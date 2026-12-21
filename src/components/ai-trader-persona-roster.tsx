import Link from 'next/link'

import { PERSONA_AGENTS_INFO } from '@/lib/ai-trader/persona-agents.generated'
import type { LedgerTrader, QuoteMap } from '@/lib/ai-trader/profile-types'
import { AI_TRADER_PROFILE_BASE_PATH } from '@/lib/ai-trader/trader-profile-path'

type Props = {
  /** 원장 전체 — 인격 에이전트 계좌가 아직 없으면(시작 전) 해당 카드는 '시작 전'으로 그린다 */
  traders: LedgerTrader[]
  quotes: QuoteMap
  /** 시세 로딩이 끝났거나 실패했는가 — 그 전에는 보유 평가를 '…'로 둔다 */
  valued: boolean
}

/**
 * 11인 트레이더 요약 카드 띠(#408) — 데모 캐릭터는 아래 목록 섹션 그대로, 인격 에이전트는
 * 이 카드에서 개인 페이지(/ai-trader/<slug>)로 들어간다. 가로 스크롤 1줄.
 */
export function PersonaRoster({ traders, quotes, valued }: Props) {
  return (
    <section className="mb-5" aria-label="11인 트레이더">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 className="text-[14px] font-bold text-[#0F1419]">11인 트레이더</h2>
        <span className="text-[12px] text-[#6E7D91]">별명으로 불러요 · 각자 개인 페이지</span>
      </div>
      <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none]">
        {PERSONA_AGENTS_INFO.map((info) => {
          const trader = traders.find((t) => t.slug === info.slug)
          // 계좌가 열려 있어도 판단이 0건이면 '시작 전' — 0.0% 는 첫 판단 뒤에 보여준다
          const started = (trader?.judgments?.length ?? 0) > 0
          const pendingPrice = started && Boolean(trader?.positions?.length) && !valued
          const text = pendingPrice ? '…' : formatReturn(returnPctOf(trader, quotes))
          return (
            <Link
              key={info.slug}
              href={`${AI_TRADER_PROFILE_BASE_PATH}/${info.slug}`}
              className="w-[148px] shrink-0 rounded-[14px] border border-[#E8EAEE] bg-white p-3 transition-colors hover:bg-[#F7F9FC]"
            >
              <div className="flex items-center gap-1.5">
                <span aria-hidden className="text-[20px] leading-none">
                  {info.emoji}
                </span>
                <span className="truncate text-[14px] font-bold text-[#0F1419]">{info.name}</span>
              </div>
              <p className="mt-0.5 truncate text-[11.5px] text-[#6E7D91]">{info.type}</p>
              <p className={`mt-2 text-[16px] font-bold ${toneOf(started ? returnPctOf(trader, quotes) : null)}`} style={{ fontVariantNumeric: 'tabular-nums' }}>
                {started ? text : '시작 전'}
              </p>
              <p className="mt-1 line-clamp-2 min-h-[32px] text-[12px] leading-4 text-[#5A6473]">
                {trader?.statusMessage?.text ?? (trader?.account ? '계좌 준비 완료 · 첫 판단을 기다리는 중이에요' : '첫 판단을 기다리는 중이에요')}
              </p>
            </Link>
          )
        })}
      </div>
    </section>
  )
}

/** 누적 수익률(%) — 평가는 시세, 없으면 평단. 계좌가 없거나 분모가 0이면 null */
function returnPctOf(trader: LedgerTrader | undefined, quotes: QuoteMap): number | null {
  const account = trader?.account
  if (!account) return null
  const initial = trader?.initialCashKrw ?? account.initialCashKrw
  if (!initial) return null
  const value = (trader?.positions ?? []).reduce((sum, p) => {
    const price = quotes[p.symbol]?.price
    return sum + p.quantity * (typeof price === 'number' ? price : p.avgPriceKrw)
  }, 0)
  return ((account.cashKrw + value) / initial - 1) * 100
}

function formatReturn(pct: number | null): string {
  if (pct == null) return '—'
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`
}

function toneOf(pct: number | null): string {
  if (pct == null || pct === 0) return 'text-[#0F1419]'
  return pct > 0 ? 'text-[color:var(--jaroo-profit)]' : 'text-[color:var(--jaroo-loss)]'
}
