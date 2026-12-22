import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { getSupabaseAnonKey, getSupabaseUrl } from './config'
import { hardenSessionCookieOptions } from './session-cookie'

// 로그인 없이는 접근할 수 없는 앱 경로.
// 홈/스크린샷/OCR/병합/ETF/쉐어카드는 게스트 체험 funnel(둘러보기 → 스크린샷 맛보기)로 개방.
// 마이페이지(계정·크레딧·구독)와 딥스캔(유료 가치 동작),
// 결제 결과 페이지(/payments/* — 주문은 로그인 사용자만 만들 수 있으므로)만 로그인 게이트.
// /debug/*(briefing·deepscan·recovery-card 하네스)는 2026-12-22 보안 정리(#402)로 추가 —
// 유료 크롤러 데이터를 그대로 보여주는 내부 확인 화면이라 게스트에 열 뚫어둘 이유가 없다.
const PROTECTED_APP_PATHS = ['/mypage', '/deepscan', '/payments', '/debug']

function isProtectedAppPath(pathname: string): boolean {
  return PROTECTED_APP_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  )
}

/** 보호 경로 리다이렉트의 next 값 — 원래 경로를 쿼리까지 통째로 보존한다.
 *  예전 구현은 pathname만 실어 ?code= 같은 딥링크 쿼리를 버렸다(로그인 후
 *  /deepscan?code=530092 링크가 /deepscan으로 죽는 문제). 소비자(login 페이지의
 *  same-origin 검증, OAuth 콜백의 safeOAuthNext — pathname+search+hash 보존)는
 *  모두 쿼리 포함 값을 이미 지원한다. */
export function buildLoginRedirectNext(pathname: string, search: string): string {
  const normalizedSearch = search.startsWith('?') ? search : ''
  return normalizedSearch ? `${pathname}${normalizedSearch}` : pathname
}

export async function updateSupabaseSession(request: NextRequest) {
  const url = getSupabaseUrl()
  const anonKey = getSupabaseAnonKey()

  if (!url || !anonKey) {
    return NextResponse.next({ request })
  }

  let response = NextResponse.next({ request })
  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll()
      },
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
        response = NextResponse.next({ request })
        // 세션 리프레시가 여기(미들웨어)에서 쿠키를 다시 구을 때가 운영에서
        // httpOnly=false 쿠키로 덮어써지던 지점이었다(TC-BBS-001/002). 발급·삭제
        // 모두 session-cookie.ts 의 강화 속성(httpOnly·Secure·SameSite·30일 슬라이딩)을
        // 따른다. 삭제(maxAge=0)도 httpOnly 로 굽는다 — 그래야 httpOnly 쿠키가 폐기된다.
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, hardenSessionCookieOptions(options ?? {})),
        )
      },
    },
  })

  const { data } = await supabase.auth.getUser()

  // 보호 경로에 게스트면 로그인 페이지로 보낸다. 원래 경로(쿼리 포함)는 next
  // 파라미터로 보존 — 로그인 성공 후 그 경로로 돌아온다.
  if (!data.user && isProtectedAppPath(request.nextUrl.pathname)) {
    const redirectUrl = request.nextUrl.clone()
    redirectUrl.pathname = '/login'
    redirectUrl.search = ''
    redirectUrl.searchParams.set('next', buildLoginRedirectNext(request.nextUrl.pathname, request.nextUrl.search))
    return NextResponse.redirect(redirectUrl)
  }

  return response
}
