import path from "node:path";
import { fileURLToPath } from "node:url";

// 한국 공휴일(거래일 계산용) — 매매 엔진(scripts/ai-trader)과 웹 프로필이 같은 목록을 쓴다.
// 2026~2027 잠정. 임시공휴일·2028년 이후는 여기에 추가한 뒤 생성물을 갱신한다:
//   UPDATE_GOLDEN=1 node --experimental-transform-types --disable-warning=ExperimentalWarning --test scripts/ai-trader/test/persona.test.mjs
export const KR_HOLIDAYS = [
  ...["20251225"],
  ...["20260101", "20260216", "20260217", "20260218", "20260301", "20260505", "20260524", "20260603", "20260817", "20260924", "20260925", "20260926", "20261005", "20261009", "20261225"],
  ...["20270101", "20270205", "20270206", "20270207", "20270208", "20270301", "20270505", "20270521", "20270607", "20270816", "20270914", "20270915", "20270916", "20271004", "20271011"],
];

export const isKrHoliday = (yyyymmdd) => KR_HOLIDAYS.includes(String(yyyymmdd));

/** YYYY-MM-DD → 평일이고 공휴일이 아닌 날인가 */
export function isKrTradingDay(isoDate) {
  const d = new Date(`${String(isoDate).slice(0, 10)}T00:00:00Z`);
  const dow = d.getUTCDay();
  return dow !== 0 && dow !== 6 && !isKrHoliday(d.toISOString().slice(0, 10).replace(/-/g, ""));
}

// CLI: node scripts/ai-trader/holidays.mjs --ts  → src/lib/ai-trader/kr-holidays.generated.ts (동기화 테스트가 검증)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url) && process.argv.includes("--ts")) {
  process.stdout.write(`// GENERATED FILE — do not edit. source: scripts/ai-trader/holidays.mjs (node scripts/ai-trader/holidays.mjs --ts)
// 한국 공휴일(거래일 계산용, 2026~2027 잠정) — 매매 엔진과 웹이 같은 목록을 쓴다.
export const KR_HOLIDAYS: readonly string[] = ${JSON.stringify(KR_HOLIDAYS)}

/** YYYY-MM-DD 가 평일·공휴일 제외 거래일인가 */
export function isKrTradingDay(isoDate: string): boolean {
  const d = new Date(isoDate.slice(0, 10) + 'T00:00:00Z')
  const dow = d.getUTCDay()
  const key = d.toISOString().slice(0, 10).replace(/-/g, '')
  return dow !== 0 && dow !== 6 && !KR_HOLIDAYS.includes(key)
}
`)
}
