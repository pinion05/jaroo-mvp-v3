import Link from 'next/link'

import {
  evaluateTraderHolding,
  formatTraderAveragePrice,
  formatTraderQuantity,
  formatTraderSignedKrw,
  formatTraderSignedPercent,
  formatTraderKrw,
  getTraderHoldingTone,
  summarizeTraderHoldingValuations,
  type TraderHoldingDetail,
  type TraderHoldingTone,
} from '@/lib/ai-trader/trader-holdings'
import { cn } from '@/lib/utils'
import { traderProfilePath } from '@/lib/ai-trader/trader-profile-path'

/**
 * AI 트레이더 보유 현황 — 딥스캔 화면에서 위원 카드(세 팀) 바로 앞에 놓이는 카드.
 * 이 종목을 보유 중인 AI 트레이더가 누구인지, 몇 주를 얼마에 샀는지, 지금 수익률이 얼마인지 보여준다.
 * 보유한 트레이더가 없으면 렌더하지 않는다(자리도 차지하지 않는다).
 *
 * 머리('N시간 전에 분석한 결과…' 안내 바) 아래에 두지 않은 이유: 모바일은 결과가 준비되면 곧바로
 * 위원 카드를 따라가는 자동 스크롤이 시작돼 머리 쪽이 고정 헤더 밑으로 지나가 버린다. 위원 카드
 * 바로 앞에 두면 그 스크롤이 위원 카드를 비추는 동안 함께 보인다.
 *
 * 수익률은 페이지가 확정한 현재가(원화) 기준이다 — 머리의 '현재가 기준' 수익률과 같은 가격을 쓴다.
 * paper-trade 원장에는 평단까지밖에 없어서 여기서 계산한다(AI 트레이더 원장 페이지와 같은 방식).
 *
 * 등장 애니메이션은 이 화면의 기존 문법을 따른다 — 카드·행은 위원 카드와 같은 rise-in
 * (0.42s, cubic-bezier(0.16, 1, 0.3, 1), 8px 상승 + 페이드), 행은 70ms 간격으로 차례로 뜨고,
 * 카드 높이는 '자세히 보기' 접힘과 같은 grid-rows 전환으로 펼쳐져 아래 위원 카드들이 튀어 밀리지 않는다.
 * 홈에서 넘어와 원장을 이미 가지고 있으면 첫 페인트부터 그려지므로 이 안무는 보이지 않고,
 * 원장이 늦게 도착할 때(직접 진입·느린 응답)만 재생된다.
 */

export const TRADER_HOLDING_CARD_LABEL = 'AI 트레이더 보유 현황'
const PRICE_PENDING_TEXT = '현재가 확인 중'
const AVERAGE_PRICE_MISSING_TEXT = '평단 정보 없음'
/** 행이 차례로 뜨는 간격 — 늦어도 5행까지(그 뒤는 같은 시각에 뜬다) */
const ROW_STAGGER_MS = 70
const ROW_STAGGER_LIMIT = 4

// 위원 카드(deepscan-loading-screen.module.css .narrativeCard)의 rise-in 과 같은 운동·시간.
// fill-mode-both: 지연 중인 행은 자기 차례 전까지 투명하게 둔다.
const RISE_IN_MOTION = 'animate-in fade-in fill-mode-both animation-duration-420 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none'
// 높이 펼침 — 첫 프레임(grid-rows 0fr)에서 1fr 로 전환. '자세히 보기' 접힘과 같은 방식이고,
// starting: 은 @starting-style 이라 자바스크립트 상태 없이 마운트 때 한 번만 재생된다.
const EXPAND_IN_MOTION = 'grid grid-rows-[1fr] transition-[grid-template-rows] duration-[420ms] ease-[cubic-bezier(0.16,1,0.3,1)] starting:grid-rows-[0fr] motion-reduce:transition-none'
const EXPAND_STATIC = 'grid grid-rows-[1fr]'
// 보유 정보의 한 묶음('103주', '평단 3,860원') — 줄 안에서 잘리지 않고, 묶음이 열보다 넓으면(극단적인 수)만 말줄임.
const HOLDING_UNIT = 'inline-block max-w-full truncate align-bottom'

export type TraderHoldingRow = {
  slug: string
  displayName: string
  ledgerHref: string
  /** 아바타 글자 — 표시명의 첫 글자 */
  initial: string
  /** '103주 · 평단 3,860원' */
  holdingText: string
  /** '103주' — 줄이 바뀌어도 숫자와 '주' 가 떨어지지 않게 한 묶음으로 그린다 */
  quantityText: string
  /** '3,860원' (평단 없음이면 '—') — 위와 같은 이유로 한 묶음 */
  averagePriceText: string
  profitRateText: string
  profitAmountText: string
  tone: TraderHoldingTone
}

export function buildTraderHoldingRows(
  holders: TraderHoldingDetail[],
  currentPriceKrw: number | null | undefined,
): TraderHoldingRow[] {
  return holders.map((holding) => {
    const valuation = evaluateTraderHolding(holding, currentPriceKrw)
    const quantityText = formatTraderQuantity(holding.quantity)
    const averagePriceText = holding.averagePriceKrw === null ? '—' : formatTraderAveragePrice(holding.averagePriceKrw)
    return {
      slug: holding.slug,
      displayName: holding.displayName,
      ledgerHref: traderProfilePath(holding.slug),
      initial: holding.displayName.trim().charAt(0),
      holdingText: `${quantityText} · 평단 ${averagePriceText}`,
      quantityText,
      averagePriceText,
      profitRateText: valuation ? formatTraderSignedPercent(valuation.profitRate) : '—',
      profitAmountText: valuation
        ? formatTraderSignedKrw(valuation.profitKrw)
        : holding.averagePriceKrw === null ? AVERAGE_PRICE_MISSING_TEXT : PRICE_PENDING_TEXT,
      tone: valuation ? getTraderHoldingTone(valuation.profitRate) : 'neutral',
    }
  })
}

export function formatTraderHolderCount(count: number): string {
  return `${count}명이 보유 중이에요`
}

function toneTextClass(tone: TraderHoldingTone) {
  // #266 규율: 데이터 색은 토큰(--jaroo-profit/--jaroo-loss)만 쓴다. 보합은 잉크.
  if (tone === 'gain') return 'text-[color:var(--jaroo-profit)]'
  if (tone === 'loss') return 'text-[color:var(--jaroo-loss)]'
  return 'text-[#0F1419]'
}

type DeepScanTraderHoldingCardProps = {
  /** 이 종목을 보유 중인 트레이더(원장 순서). 비어 있으면 렌더하지 않는다. */
  holders: TraderHoldingDetail[]
  /** 페이지가 확정한 현재가(원화). 아직 없으면 수익률 자리에 '—'를 두고 기다린다. */
  currentPriceKrw: number | null | undefined
  /**
   * 등장 안무 여부. 원장이 늦게 도착해 화면이 이미 떠 있는 곳에 끼어들 때는 true(기본값)로 펼치고,
   * 첫 페인트부터 있는 카드면 false 로 두어 페이지 첫 레이아웃이 처음부터 확정되게 한다.
   */
  animateIn?: boolean
}

export function DeepScanTraderHoldingCard({ holders, currentPriceKrw, animateIn = true }: DeepScanTraderHoldingCardProps) {
  const rows = buildTraderHoldingRows(holders, currentPriceKrw)
  if (rows.length === 0) {
    return null
  }

  const summary = summarizeTraderHoldingValuations(holders.map((holding) => evaluateTraderHolding(holding, currentPriceKrw)))

  return (
    <div data-trader-holding-card='' data-trader-holding-entering={animateIn ? 'true' : undefined} className={animateIn ? EXPAND_IN_MOTION : EXPAND_STATIC}>
      <section aria-label={TRADER_HOLDING_CARD_LABEL} className={cn('min-h-0 overflow-hidden rounded-[18px] border-[0.5px] border-[#E8EAEE] bg-white', animateIn && RISE_IN_MOTION)}>
        {/* 머리 행 — 한 줄에 들어가면 합계 평가액이 오른쪽 끝(justify-between), 좁은 화면이나 금액이 길면
            제목 아래 줄로 넘어간다(flex-wrap). 자르지 않는다. */}
        <div className='flex items-center gap-x-1.5 px-3 pb-2.5 pt-3'>
          <span className='shrink-0 rounded-[6px] bg-[color:var(--jaroo-trader-soft)] px-2 py-1 text-[10px] font-extrabold leading-none text-[color:var(--jaroo-trader)]'>
            AI 트레이더
          </span>
          <div className='flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1'>
            <p className='min-w-0 truncate text-[13px] font-bold leading-[1.2] text-[#0F1419]'>
              {formatTraderHolderCount(rows.length)}
            </p>
            {summary.valuationKrw === null ? null : (
              <p className='whitespace-nowrap text-[11px] font-bold leading-none tabular-nums text-[#5A6473]'>
                <span className='sr-only'>현재가 기준 평가 합계 </span>평가 {formatTraderKrw(summary.valuationKrw)}
              </p>
            )}
          </div>
        </div>
        <ul className='divide-y divide-[#EFF1F4] border-t border-[#EFF1F4]'>
          {rows.map((row, index) => (
            <li
              key={row.slug}
              data-trader-holding-row={row.slug}
              className={cn('flex items-center gap-2.5 px-3.5 py-3', animateIn && cn(RISE_IN_MOTION, 'slide-in-from-bottom-2'))}
              style={animateIn ? { animationDelay: `${Math.min(index, ROW_STAGGER_LIMIT) * ROW_STAGGER_MS}ms` } : undefined}
            >
              <Link href={row.ledgerHref} className='flex min-w-0 flex-1 items-center gap-2.5'>
                <span
                  aria-hidden='true'
                  className='grid size-8 shrink-0 place-items-center rounded-full bg-[color:var(--jaroo-trader-soft)] text-[12px] font-bold text-[color:var(--jaroo-trader)]'
                >
                  {row.initial}
                </span>
                {/* 보유 정보는 길면 ' · ' 에서 줄을 바꿔서라도 전부 보인다(숫자를 잘라내지 않는다). 이름만 말줄임.
                    '103주' 와 '평단 3,860원' 은 각각 한 묶음(inline-block)이라 그 안에서 줄이 바뀌지 않는다. */}
                <span className='min-w-0'>
                  <span className='block truncate text-[13.5px] font-bold leading-[1.2] text-[#0F1419]'>{row.displayName}</span>
                  <span className='mt-0.5 block text-[11.5px] leading-[1.3] tabular-nums text-[#6E7D91]'>
                    <span className={HOLDING_UNIT}>{row.quantityText}</span>
                    {' · '}
                    <span className={HOLDING_UNIT}>평단 {row.averagePriceText}</span>
                  </span>
                </span>
              </Link>
              {/* 숫자 열 — 최소 폭을 확보해 현재가 도착 전후로 폭이 흔들리지 않게 하고, 금액이 길면 늘어난다. */}
              <span className='min-w-[88px] shrink-0 whitespace-nowrap text-right'>
                <span className={cn('block text-[15px] font-extrabold leading-none tabular-nums', toneTextClass(row.tone))}>{row.profitRateText}</span>
                <span className={cn('mt-1 block text-[11.5px] font-bold leading-none tabular-nums', row.tone === 'neutral' ? 'text-[#6E7D91]' : toneTextClass(row.tone))}>
                  {row.profitAmountText}
                </span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
