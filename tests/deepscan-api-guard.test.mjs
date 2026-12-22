import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

function read(relativePath) {
  return fs.readFileSync(path.join(__dirname, '..', relativePath), 'utf8')
}

// 2026-12-22 보안 정리(#402): /debug 하네스 3개는 보호 경로 목록에 없었고,
// /api/deepscan/slim 은 유료 크롤러 데이터를 무인증으로 중계했으며,
// briefing-snapshot 은 레이트리밋이 없었다. 각 가드가 상류 호출 앞에서 실행되는지를 소스로 검증한다.

test('/debug/* 가 로그인 보호 경로에 포함된다', () => {
  const proxy = read('src/lib/supabase/proxy.ts')
  assert.match(proxy, /const PROTECTED_APP_PATHS = \[[^\]]*'\/debug'[^\]]*\]/)
})

test('slim shared: 유저별 레이트리밋 상수가 정의된다', () => {
  const shared = read('src/app/api/deepscan/slim/shared.ts')
  assert.match(shared, /DEEPSCAN_SLIM_RATE_LIMIT_MAX = 60/)
  assert.match(shared, /DEEPSCAN_SLIM_RATE_LIMIT_WINDOW_MS = 5 \* 60_000/)
  assert.match(shared, /export function isDeepScanSlimRateLimited/)
})

test('slim 라우트: 세션 인증(401/503)·레이트리밋(429)이 크롤러 호출 앞에 배선된다', () => {
  const route = read('src/app/api/deepscan/slim/route.ts')
  const get = route.slice(route.indexOf('export async function GET'))
  const authAt = get.indexOf("resolveApiUserId('deepscan-slim')")
  const rateAt = get.indexOf('isDeepScanSlimRateLimited(auth.userId)')
  const upstreamAt = get.indexOf('fetch(upstreamUrl')
  assert.ok(authAt >= 0 && rateAt > authAt && upstreamAt > rateAt, '인증 → 레이트리밋 → 상류 순서여야 한다')
  assert.match(get, /status: 503/)
  assert.match(get, /status: 401/)
  assert.match(get, /status: 429/)
  assert.match(get, /NO_STORE_PRIVATE_HEADERS/)
  assert.match(get, /'cache-control': 'no-store, private'/)
})

test('briefing-snapshot: IP 레이트리밋이 캐시·상류 호출보다 먼저 실행된다', () => {
  const route = read('src/app/api/deepscan/briefing-snapshot/route.ts')
  assert.match(route, /BRIEFING_SNAPSHOT_RATE_LIMIT_MAX = 30/)
  assert.match(route, /BRIEFING_SNAPSHOT_RATE_LIMIT_WINDOW_MS = 5 \* 60_000/)
  const handler = route.slice(route.indexOf('export async function handleBriefingSnapshotRequest'))
  const rateAt = handler.indexOf('isBriefingSnapshotRateLimited(resolveBriefingSnapshotClientKey(request)')
  const cacheAt = handler.indexOf('briefingSnapshotCache.get(')
  const upstreamAt = handler.indexOf('buildBriefingSnapshotData(')
  assert.ok(rateAt >= 0 && cacheAt > rateAt && upstreamAt > rateAt, '레이트리밋이 캐시·상류보다 앞이어야 한다')
  assert.match(handler, /jsonError\(429, 'rate-limited'/)
})
