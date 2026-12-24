// 로컬 실측 스크립트 — 스케줄러 모듈(runAiTraderDailyTurns)을 사본 원장(스크래치 인스턴스)로 검증한다.
// 사용(스크래치 인스턴스 3141/3142 기동 후):
//   AITRADER_URL=http://127.0.0.1:3142 PAPER_TRADE_URL=http://127.0.0.1:3141 \
//   OPENGATEWAY_API_KEY=... npx tsx scripts/ai-trader/test-scheduler-local.ts
import { runAiTraderDailyTurns } from '../../src/lib/ai-trader/turn-scheduler'

async function main() {
  console.log('=== TEST 1: force 실행(스크래치 원장 3141/3142, chart 소스) ===')
  const forced = await runAiTraderDailyTurns({ force: true, sources: ['chart'] })
  console.log('kind:', forced.kind, '| ran:', forced.ran, '| skipped:', forced.skipped, '| failed:', JSON.stringify(forced.failed))
  for (const line of forced.lines) console.log('  line:', line)

  console.log('=== TEST 2: force 없이 재실행(당일 가드 → nothing-to-do 기대) ===')
  const guarded = await runAiTraderDailyTurns({ sources: ['chart'] })
  console.log('kind:', guarded.kind, '| ran:', guarded.ran, '| skipped:', guarded.skipped, '| lines:', guarded.lines.length)
}

void main()
