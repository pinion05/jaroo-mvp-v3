// /api/deepscan/slim 의 순수 부분(상류 경로 해석·레이트리밋) — route.ts 는 next/server·server-only 를 끌어와
// 노드 테스트에서 import할 수 없으므로 순수 로직은 전부 여기 둔다(ocr/shared.ts 와 같은 분리).
// /api/deepscan/slim 가드(상수·레이트리밋) — 라우트 핸들러와 분리해 노드 테스트에서 직접 import한다.
// 2026-12-22 보안 정리(#402): 이 라우트는 유료 위세리포트/FnGuide 크롤러 데이터를 그대로 중계하지만
// 인증이 없었다(코드 감사 B2 'slim 사건' — etf/profile 는 그 교훈으로 IP 레이트리밋을 먼저 달았다).
// 세션 인증 + 유저별 슬라이딩 윈도 레이트리밋으로 무인증 크롤러 릴레이를 막는다.

// 화면 진입당 1회 호출 기준 — 탐색·재시도 여유. OCR(10)보다 넉넉한 건 읽기 전용이기 때문.
export const DEEPSCAN_SLIM_RATE_LIMIT_MAX = 60
export const DEEPSCAN_SLIM_RATE_LIMIT_WINDOW_MS = 5 * 60_000

// 인메모리 슬라이딩 윈도 — 단일 인스턴스 운영 가정(OCR·etf/profile과 동일).
const rateBuckets = new Map<string, number[]>()

export function isDeepScanSlimRateLimited(userId: string, now = Date.now()): boolean {
  const windowStart = now - DEEPSCAN_SLIM_RATE_LIMIT_WINDOW_MS
  const stamps = (rateBuckets.get(userId) ?? []).filter((stamp) => stamp > windowStart)
  if (stamps.length >= DEEPSCAN_SLIM_RATE_LIMIT_MAX) {
    rateBuckets.set(userId, stamps)
    return true
  }
  stamps.push(now)
  rateBuckets.set(userId, stamps)
  return false
}

const KR_SUMMARY_SLIM_VERSION = 'v1.1'
const KR_CANONICAL_SLIM_VERSION = 'v1.2'

export function resolveKrDeepScanSlimVersion(version: string | null | undefined) {
  const normalizedVersion = version?.trim().toLowerCase()
  return normalizedVersion === KR_CANONICAL_SLIM_VERSION || normalizedVersion === '1.2'
    ? KR_CANONICAL_SLIM_VERSION
    : KR_SUMMARY_SLIM_VERSION
}

export function resolveDeepScanSlimUpstreamPath(searchParams: URLSearchParams) {
  const market = searchParams.get('market')?.trim().toUpperCase()
  const code = searchParams.get('code')?.trim()
  const ticker = searchParams.get('ticker')?.trim().toUpperCase()
  const version = searchParams.get('version')?.trim().toLowerCase()

  if (market === 'KR' && code) {
    const krVersion = resolveKrDeepScanSlimVersion(version)
    return `/api/major/wisereport-fnguide/kr/companies/${encodeURIComponent(code)}/slim/${krVersion}`
  }

  if (market === 'US' && ticker) {
    return `/api/major/wisereport-global/us/companies/${encodeURIComponent(ticker)}/slim/v1.1`
  }

  throw new Error('invalid deepscan slim query')
}
