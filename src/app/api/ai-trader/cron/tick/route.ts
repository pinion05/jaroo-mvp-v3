import { timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'

import { runAiTraderDailyTurns } from '@/lib/ai-trader/turn-scheduler'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function secretsMatch(a: string, b: string): boolean {
  const aBuf = Buffer.from(a)
  const bBuf = Buffer.from(b)
  if (aBuf.length !== bBuf.length) return false
  return timingSafeEqual(aBuf, bBuf)
}

// AI 트레이더 일일 턴 수동·외부 트리거 엔드포인트.
//   Authorization: Bearer $AI_TRADER_CRON_SECRET
// 상시 스케줄러(src/instrumentation.ts)가 실행하는 것과 같은 루틴을 즉시 돌린다 —
// 게이트(휴장 판정·스크리너 오늘 갱신)는 동일하게 적용된다.
//   ?force=1  당일 판단 로그가 이미 있어도 재실행한다(시드 직후 실측 검증용).
export async function POST(request: NextRequest) {
  const secret = process.env.AI_TRADER_CRON_SECRET?.trim()
  if (!secret) {
    return NextResponse.json({ ok: false, error: 'ai-trader-cron-not-configured' }, { status: 503 })
  }
  const authorization = request.headers.get('authorization') ?? ''
  if (!secretsMatch(authorization, `Bearer ${secret}`)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }
  const force = request.nextUrl.searchParams.get('force') === '1'
  try {
    const summary = await runAiTraderDailyTurns({ force })
    return NextResponse.json({ ok: true, summary })
  } catch (error) {
    console.error('[ai-trader-cron] tick failed', error)
    return NextResponse.json(
      { ok: false, error: 'ai-trader-cron-failed', message: error instanceof Error ? error.message : '실행 실패' },
      { status: 500 },
    )
  }
}
