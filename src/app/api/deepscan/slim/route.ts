import { NextRequest, NextResponse } from 'next/server'

import { buildCrawlerUrl, getCrawlerBaseUrl } from '@/lib/crawler-api'
import { NO_STORE_PRIVATE_HEADERS, resolveApiUserId } from '@/lib/supabase/api-auth'

import { isDeepScanSlimRateLimited, resolveDeepScanSlimUpstreamPath } from './shared'

export { resolveDeepScanSlimUpstreamPath, resolveKrDeepScanSlimVersion } from './shared'

export async function GET(request: NextRequest) {
  // 가드 순서: 세션(401/503) → 유저별 레이트리밋(429) → 상류 중계. 전부 크롤러 호출 앞에서 실행된다.
  const auth = await resolveApiUserId('deepscan-slim')
  if (auth.status === 'unavailable') {
    return NextResponse.json(
      { ok: false, data: null, count: 0, error: { message: '로그인 상태를 확인할 수 없어요. 잠시 후 다시 시도해주세요.' } },
      { status: 503, headers: NO_STORE_PRIVATE_HEADERS },
    )
  }
  if (auth.status === 'unauthorized') {
    return NextResponse.json(
      { ok: false, data: null, count: 0, error: { message: '로그인 후 종목 요약을 볼 수 있어요.' } },
      { status: 401, headers: NO_STORE_PRIVATE_HEADERS },
    )
  }
  if (isDeepScanSlimRateLimited(auth.userId)) {
    return NextResponse.json(
      { ok: false, data: null, count: 0, error: { message: '요청이 잠시 많아요. 몇 분 뒤에 다시 시도해주세요.' } },
      { status: 429, headers: NO_STORE_PRIVATE_HEADERS },
    )
  }

  try {
    const upstreamPath = resolveDeepScanSlimUpstreamPath(request.nextUrl.searchParams)
    const upstreamUrl = buildCrawlerUrl(getCrawlerBaseUrl(), upstreamPath)
    const response = await fetch(upstreamUrl, { cache: 'no-store' })
    const body = await response.text()

    return new NextResponse(body, {
      status: response.status,
      headers: {
        'content-type': response.headers.get('content-type') ?? 'application/json; charset=utf-8',
        // 로그인 사용자 전용 유료 데이터 — 공유 캐시에 남기지 않는다.
        'cache-control': 'no-store, private',
      },
    })
  } catch (error) {
    return NextResponse.json(
      {
        ok: false,
        data: null,
        count: 0,
        error: {
          message: error instanceof Error ? error.message : 'crawler proxy failed',
        },
      },
      { status: 400 },
    )
  }
}
