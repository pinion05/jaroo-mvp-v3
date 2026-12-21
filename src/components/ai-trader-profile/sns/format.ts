// 시안 1 "트레이더 인스타" — KST 날짜·시각 포맷(서버 전용).
// 시각 문자열은 모두 서버에서 Asia/Seoul 로 미리 만들어 props 로 내린다.
// 클라이언트에서 Date 를 렌더하면 시간대·로캘 차이로 하이드레이션이 어긋난다.

const KST = 'Asia/Seoul'

export type KstParts = { date: string; monthDay: string; weekday: string; clock: string }

// hourCycle:'h23' — hour12:false 는 구형 ICU 에서 자정을 '24' 로 찍는다.
const kstDateTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: KST,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  weekday: 'short',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
})

type PartType = Intl.DateTimeFormatPart['type']

/** KST ISO 시각('2026-12-18T16:57:00+09:00') → '12/18 · 금 · 16:57'. 없거나 파싱 불가면 null */
export function kstParts(iso: string | null | undefined): KstParts | null {
  if (!iso) return null
  const ms = Date.parse(iso)
  if (Number.isNaN(ms)) return null
  const parts = kstDateTime.formatToParts(new Date(ms))
  const get = (type: PartType) => parts.find((p) => p.type === type)?.value ?? ''
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    monthDay: `${get('month')}/${get('day')}`,
    weekday: get('weekday').replace('요일', ''),
    clock: `${get('hour')}:${get('minute')}`,
  }
}

/** 'YYYY-MM-DD' → 'MM/DD' */
export const monthDayOf = (date: string): string => date.slice(5).replace('-', '/')

/** '목요일' → '목' (profile-stats 가 주는 weekday 라벨) */
export const weekdayShort = (weekday: string): string => weekday.replace('요일', '')

/** '2026-12-17' + '목요일' → '12/17 목' */
export const dayLabel = (date: string, weekday: string): string => `${monthDayOf(date)} ${weekdayShort(weekday)}`

/** '12/17 목' + '16:45' → '12/17 목 · 16:45' (시각이 없으면 날짜만) */
export const dayTimeLabel = (day: string, clock: string): string => (clock ? `${day} · ${clock}` : day)

/** 백분율(지킴률·탈출률) — null 은 '—'. 소수는 반올림한다(30% / 28.6%). */
export function formatPlainPercent(value: number | null): string {
  if (value === null) return '—'
  const rounded = Math.round(value * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`
}
