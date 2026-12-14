/**
 * 트레이더 보유 종목 — 홈 보유 종목 카드의 'AI 트레이더 보유' 배지와
 * 딥스캔 결과 화면의 'AI 트레이더 보유 현황' 카드가 같이 쓴다.
 *
 * 원장 전체 응답은 거래 일지까지 실려 200KB 가 넘는다. 화면에는 포지션만 필요하므로
 * /api/ai-trader/ledger?view=positions 가 이 파일의 toTraderPositions 로 가볍게 내보낸 것을 받는다.
 *
 * 수익률 계산에 관해: paper-trade 는 시세를 갖지 않는다(포지션 = 수량·평단·매입원본뿐).
 * 그래서 평가손익은 화면이 따로 구한 현재가(원화)를 evaluateTraderHolding 에 넘겨 계산한다 —
 * AI 트레이더 원장 페이지가 프론트에서 계산하는 것과 같은 방식이다.
 */

export type TraderHolder = { slug: string; displayName: string }

export type TraderPosition = {
  symbol: string
  name: string | null
  quantity: number
  /** 평단가(원) — paper-trade 의 avgPriceKrw. 옛 스냅샷처럼 없으면 null */
  averagePriceKrw: number | null
  /** 매입원본(원) = 평단 × 수량. 서버가 준 값만 쓴다 */
  basisKrw: number | null
}

export type TraderPositions = TraderHolder & {
  positions: TraderPosition[]
}

export const AI_TRADER_LEDGER_PATH = '/ai-trader/ledger'

function toNonNegativeNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null
}

/** 원장의 트레이더 배열에서 '지금 보유 중인 종목'(수량 > 0)만 남긴다. */
export function toTraderPositions(traders: Array<Record<string, unknown>>): TraderPositions[] {
  return traders.map((trader) => {
    const slug = String(trader.slug ?? '')
    const positions = Array.isArray(trader.positions) ? (trader.positions as Array<Record<string, unknown>>) : []
    return {
      slug,
      displayName: String(trader.displayName ?? slug),
      positions: positions.flatMap((position) => {
        const symbol = typeof position?.symbol === 'string' ? position.symbol : ''
        const quantity = Number(position?.quantity)
        return symbol && quantity > 0
          ? [{
              symbol,
              name: typeof position?.name === 'string' ? position.name : null,
              quantity,
              // 사이드카·원격 스냅샷의 포지션 키는 avgPriceKrw 다. 이미 정규화된 포지션 뷰를 다시 넣어도 된다.
              averagePriceKrw: toNonNegativeNumber(position?.avgPriceKrw ?? position?.averagePriceKrw),
              basisKrw: toNonNegativeNumber(position?.basisKrw),
            }]
          : []
      }),
    }
  })
}

/** 보유 종목의 종목 코드 — 홈 카드는 identifierCode 를 먼저 쓰고 없으면 code 다. */
export function resolveHoldingSymbol(holding: { code?: string; identifierCode?: string }): string {
  return (holding.identifierCode?.trim() || holding.code?.trim() || '').toUpperCase()
}

/** 종목 코드 → 그 종목을 보유 중인 트레이더. 원장의 트레이더 순서를 유지한다. */
export function buildTraderHoldersBySymbol(traders: TraderPositions[]): Map<string, TraderHolder[]> {
  const map = new Map<string, TraderHolder[]>()
  for (const trader of traders) {
    for (const position of trader.positions) {
      const key = position.symbol.trim().toUpperCase()
      if (!key) continue
      const holders = map.get(key) ?? []
      holders.push({ slug: trader.slug, displayName: trader.displayName })
      map.set(key, holders)
    }
  }
  return map
}

/** 배지 문구 — 한 명이면 '차트콕 보유', 여러 명이면 '재무콕 외 1명'. */
export function formatTraderBadgeText(holders: TraderHolder[]): string | null {
  if (holders.length === 0) return null
  return holders.length === 1 ? `${holders[0].displayName} 보유` : `${holders[0].displayName} 외 ${holders.length - 1}명`
}

export type TraderHoldingDetail = TraderHolder & {
  quantity: number
  averagePriceKrw: number | null
  basisKrw: number | null
}

/** 종목 코드 → 그 종목의 보유 상세(수량·평단·매입원본). 원장의 트레이더 순서를 유지한다. */
export function buildTraderHoldingDetailsBySymbol(traders: TraderPositions[]): Map<string, TraderHoldingDetail[]> {
  const map = new Map<string, TraderHoldingDetail[]>()
  for (const trader of traders) {
    for (const position of trader.positions) {
      const key = position.symbol.trim().toUpperCase()
      if (!key) continue
      const details = map.get(key) ?? []
      details.push({
        slug: trader.slug,
        displayName: trader.displayName,
        quantity: position.quantity,
        averagePriceKrw: position.averagePriceKrw,
        basisKrw: position.basisKrw,
      })
      map.set(key, details)
    }
  }
  return map
}

export type TraderHoldingValuation = {
  /** 현재가 기준 평가액(원) */
  valuationKrw: number
  /** 평가손익(원) — (현재가 − 평단) × 수량 */
  profitKrw: number
  /** 평가손익률(%) — 평단 대비 */
  profitRate: number
}

function isPositivePrice(value: number | null | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

/**
 * 보유 1건의 평가 — 현재가(원화) 기준. 현재가·평단이 없거나 0 이하이면 null.
 * 수익률은 평단 대비로 계산한다(원장 페이지의 current / avg − 1 과 같은 식).
 */
export function evaluateTraderHolding(
  holding: TraderHoldingDetail,
  currentPriceKrw: number | null | undefined,
): TraderHoldingValuation | null {
  if (!isPositivePrice(currentPriceKrw) || !isPositivePrice(holding.averagePriceKrw) || !(holding.quantity > 0)) {
    return null
  }
  const profitKrw = (currentPriceKrw - holding.averagePriceKrw) * holding.quantity
  return {
    valuationKrw: currentPriceKrw * holding.quantity,
    profitKrw,
    profitRate: (currentPriceKrw / holding.averagePriceKrw - 1) * 100,
  }
}

/** 보유 합계 평가액(원). 현재가로 평가하지 못한 보유가 하나라도 있으면 null — 부분 합계를 합계라고 내보내지 않는다. */
export function summarizeTraderHoldingValuations(
  valuations: Array<TraderHoldingValuation | null>,
): { valuationKrw: number | null } {
  if (valuations.length === 0 || valuations.some((valuation) => valuation === null)) {
    return { valuationKrw: null }
  }
  return { valuationKrw: valuations.reduce((sum, valuation) => sum + (valuation?.valuationKrw ?? 0), 0) }
}

export type TraderHoldingTone = 'gain' | 'loss' | 'neutral'

/** 표시되는 수익률(소수 둘째 자리)의 부호로 판정한다 — '0%' 가 빨강·파랑으로 칠해지지 않게. */
export function getTraderHoldingTone(profitRate: number): TraderHoldingTone {
  const rounded = Number(profitRate.toFixed(2))
  if (rounded > 0) return 'gain'
  if (rounded < 0) return 'loss'
  return 'neutral'
}

const krwNumberFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 2 })
const quantityFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 8 })

/** 금액(원) — 정수 원 단위. 딥스캔 머리의 평가손익 표기와 같은 규칙이다. */
export function formatTraderKrw(value: number): string {
  return `${krwNumberFormat.format(Math.round(value))}원`
}

/** 부호가 붙은 금액(원) — '+150,000원' / '−150,000원' / '0원'. */
export function formatTraderSignedKrw(value: number): string {
  const rounded = Math.round(value)
  const sign = rounded > 0 ? '+' : rounded < 0 ? '−' : ''
  return `${sign}${krwNumberFormat.format(Math.abs(rounded))}원`
}

/** 평단가(원) — centi-won 평단은 소수 둘째 자리까지 그대로 보인다('2,746.62원'). */
export function formatTraderAveragePrice(value: number): string {
  return `${krwNumberFormat.format(value)}원`
}

/** 수익률 — 소수 둘째 자리까지('+12.34%'). 반올림해 0 이면 '0%'. */
export function formatTraderSignedPercent(rate: number): string {
  // `|| 0` 은 −0 을 0 으로 바꾼다 — 그대로면 '-0%' 로 찍힌다.
  const rounded = Number(rate.toFixed(2)) || 0
  return `${rounded > 0 ? '+' : ''}${krwNumberFormat.format(rounded)}%`
}

export function formatTraderQuantity(quantity: number): string {
  return `${quantityFormat.format(quantity)}주`
}
