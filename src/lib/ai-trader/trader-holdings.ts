/**
 * 트레이더 보유 종목 — 홈 보유 종목 카드의 'AI 트레이더 보유' 배지용.
 *
 * 원장 전체 응답은 거래 일지까지 실려 200KB 가 넘는다. 홈은 포지션만 필요하므로
 * /api/ai-trader/ledger?view=positions 가 이 파일의 toTraderPositions 로 가볍게 내보낸 것을 받는다.
 */

export type TraderHolder = { slug: string; displayName: string }

export type TraderPositions = TraderHolder & {
  positions: Array<{ symbol: string; name: string | null; quantity: number }>
}

export const AI_TRADER_LEDGER_PATH = '/ai-trader/ledger'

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
          ? [{ symbol, name: typeof position?.name === 'string' ? position.name : null, quantity }]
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
