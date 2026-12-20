// 시안 3(선수 기록카드) 표시 헬퍼 — 금액·수익률 포맷은 trader-holdings 의 포맷터를 그대로 쓰고,
// 여기는 날짜·요일·시각·정수 퍼센트·보유일·부호 톤처럼 이 페이지에서만 필요한 것만 둔다.
import { formatTraderSignedPercent } from '@/lib/ai-trader/trader-holdings'

/** '2026-12-18' → '12/18'. 그 외 모양이면 그대로 돌려준다. null 은 '—'. */
export function shortDate(date: string | null | undefined): string {
  if (!date) return '—'
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date)
  return m ? `${m[2]}/${m[3]}` : date
}

/** '목요일' → '목' */
export function shortWeekday(weekday: string): string {
  return weekday.length > 1 && weekday.endsWith('요일') ? weekday.slice(0, -2) : weekday
}

/** KST ISO('2026-12-18T09:05:00+09:00') → '09:05'. 시각이 없으면 빈 문자열. */
export function shortTime(at: string | null | undefined): string {
  if (!at) return ''
  const m = /T(\d{2}):(\d{2})/.exec(at)
  return m ? `${m[1]}:${m[2]}` : ''
}

/** 0~100 스케일 퍼센트 → '30%'. null 은 '—'. */
export function pct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : `${Math.round(value)}%`
}

/** 수익률(±) → '+12.34%'. null 은 '—'. */
export function signedPct(value: number | null | undefined): string {
  return value === null || value === undefined ? '—' : formatTraderSignedPercent(value)
}

/** 보유 거래일 → '4일' / '4.2일'. null 은 '—'. */
export function days(value: number | null | undefined): string {
  if (value === null || value === undefined) return '—'
  const r = Math.round(value * 10) / 10
  return `${Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1)}일`
}

/** 부호 톤 — 플러스는 profit, 마이너스는 loss, 0·null 은 본문색. */
export function toneClass(value: number | null | undefined): string {
  if (!value) return 'text-[#0F1419]'
  return value > 0 ? 'text-[color:var(--jaroo-profit)]' : 'text-[color:var(--jaroo-loss)]'
}

/** 0~100 바깥 값 잘라내기(바 높이·마커 위치용). */
export function clampPct(value: number): number {
  return Math.min(100, Math.max(0, value))
}
