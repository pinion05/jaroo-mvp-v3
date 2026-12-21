// 시안 1 — 서버(page.tsx)가 만들어 클라이언트 컴포넌트에 props 로 내리는 직렬화 가능한 모양.
// 숫자·시각은 이미 문자열이다(클라이언트에서 포맷하지 않는다).

export type Tone = 'gain' | 'loss' | 'neutral'
export type Decision = 'buy' | 'sell' | 'hold'
/** 체결 상태 — 매수·매도에만 있다(관망은 주문이 없다) */
export type OrderStatusKind = 'filled' | 'failed' | 'pending'

/** 판단 아이템 한 건 — 한마디 탭(펼침)·일지 탭이 같은 모양을 쓴다 */
export type FeedItem = {
  id: string
  decision: Decision
  name: string
  time: string
  rationale: string
  status: OrderStatusKind | null
  error: string | null
}

/** 한마디 탭의 하루 1건(SNS 게시물) */
export type FeedDay = {
  date: string
  label: string
  isToday: boolean
  headline: string | null
  chips: { decision: Decision; label: string }[]
  items: FeedItem[]
}

/** 일지 탭의 날짜 그룹 */
export type LogDay = { label: string; items: FeedItem[] }

/** 하이라이트 원 1개 */
export type HighlightItem = {
  key: string
  label: string
  emoji: string
  empty: boolean
  title: string
  value: string
  tone: Tone
  meta: string | null
  sub: string | null
}
