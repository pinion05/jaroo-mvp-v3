// GENERATED FILE — do not edit. source: scripts/ai-trader/holidays.mjs (node scripts/ai-trader/holidays.mjs --ts)
// 한국 공휴일(거래일 계산용, 2026~2027 잠정) — 매매 엔진과 웹이 같은 목록을 쓴다.
export const KR_HOLIDAYS: readonly string[] = ["20251225","20260101","20260216","20260217","20260218","20260301","20260505","20260524","20260603","20260817","20260924","20260925","20260926","20261005","20261009","20261225","20270101","20270205","20270206","20270207","20270208","20270301","20270505","20270521","20270607","20270816","20270914","20270915","20270916","20271004","20271011"]

/** YYYY-MM-DD 가 평일·공휴일 제외 거래일인가 */
export function isKrTradingDay(isoDate: string): boolean {
  const d = new Date(isoDate.slice(0, 10) + 'T00:00:00Z')
  const dow = d.getUTCDay()
  const key = d.toISOString().slice(0, 10).replace(/-/g, '')
  return dow !== 0 && dow !== 6 && !KR_HOLIDAYS.includes(key)
}
