// 종목 유니버스(instrument-universe.json) 로더.
// JSON 을 TS 모듈로 정적 import 하면 2만여 항목 리터럴 타입을 tsc 가 추론하느라 Next 빌드(heap 768MB)가
// 메모리 초과로 죽는다(2026-12-23). 그래서 런타임에 fs 로 한 번 읽어 캐시한다.
// Docker runner 는 /app/src/lib/data 를 복사해 둔다(Dockerfile). cwd 가 다르면 JAROO_INSTRUMENT_UNIVERSE_PATH 로 지정.
import fs from 'node:fs'
import path from 'node:path'

export type InstrumentKind = 'stock' | 'etf' | 'etn'
export type InstrumentMarketTone = 'kospi' | 'kosdaq' | 'nasdaq' | 'etf'
export type InstrumentLocale = 'KR' | 'US'

export type InstrumentUniverseEntry = {
  name: string
  code?: string
  ticker?: string
  market: string
  marketTone: InstrumentMarketTone
  kind: InstrumentKind
  locale: InstrumentLocale
  aliases?: string[]
}

let cachedUniverse: InstrumentUniverseEntry[] | null = null

function resolveUniversePath() {
  const candidates = [
    process.env.JAROO_INSTRUMENT_UNIVERSE_PATH,
    path.join(process.cwd(), 'src/lib/data/instrument-universe.json'),
    path.join(process.cwd(), '..', 'src/lib/data/instrument-universe.json'),
    path.join(process.cwd(), '..', '..', 'src/lib/data/instrument-universe.json'),
  ].filter((value): value is string => Boolean(value))

  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }

  throw new Error(`instrument-universe.json 을 찾을 수 없습니다 (cwd=${process.cwd()})`)
}

export function loadInstrumentUniverse(): InstrumentUniverseEntry[] {
  if (!cachedUniverse) {
    const filePath = resolveUniversePath()
    cachedUniverse = JSON.parse(fs.readFileSync(filePath, 'utf8')) as InstrumentUniverseEntry[]
  }
  return cachedUniverse
}
