// 종목 해석(resolve) 단계 — 프로덕션 /api/instruments/resolve와 같은 조합(티커맵 → 로컬 유니버스)을 그대로 호출한다.
import { enrichOcrRowsViaTickerMap } from '@/lib/ticker-map-resolver'
import { enrichResolveRowsWithVisibleInstrumentInfo } from '@/app/api/instruments/resolve/route'
import { sanitizeOcrRows, type OcrRow } from '@/lib/screenshot-ocr'

type ResolvedFields = Pick<OcrRow, 'resolvedName' | 'resolvedCode' | 'resolvedTicker' | 'resolvedMarket' | 'resolvedMarketTone' | 'resolvedKind'>

// 해석은 행마다 독립·결정적이다(티커맵 퍼지 검색 + 로컬 유니버스 검색). 같은 (name/code/ticker/기존 해석) 행이 모델들 사이에서
// 반복되므로 행 단위로 메모한다 — 단일 스레드 JS 에서 unresolved 이름당 수십~백 ms 가 880요청에서 수십 분으로 불어나는 것을 막는다.
const rowResolutionCache = new Map<string, ResolvedFields>()

function rowKey(row: OcrRow, tickerMap: boolean) {
  return [
    tickerMap ? 'T' : 'N',
    row.name,
    row.code ?? '',
    row.ticker ?? '',
    row.resolvedName ?? '',
    row.resolvedCode ?? '',
    row.resolvedTicker ?? '',
    row.resolvedMarket ?? '',
    row.resolvedMarketTone ?? '',
    row.resolvedKind ?? '',
  ].join('\u0001')
}

function pickResolved(row: OcrRow): ResolvedFields {
  const out: ResolvedFields = {}
  for (const key of ['resolvedName', 'resolvedCode', 'resolvedTicker', 'resolvedMarket', 'resolvedMarketTone', 'resolvedKind'] as const) {
    if (row[key] !== undefined) (out as Record<string, unknown>)[key] = row[key]
  }
  return out
}

async function resolveUniqueRows(uniqueRows: OcrRow[], options: { tickerMap: boolean }): Promise<OcrRow[]> {
  const out: OcrRow[] = []
  for (const row of uniqueRows) {
    try {
      const base = sanitizeOcrRows([row])
      const withTickerMap = options.tickerMap ? await enrichOcrRowsViaTickerMap(base) : base
      out.push(enrichResolveRowsWithVisibleInstrumentInfo(withTickerMap)[0] ?? base[0] ?? row)
    } catch (error) {
      // 프로덕션 리졸버(ko-fuzzy-resolver)는 일부 이상한 문자열에서 예외를 던진다(RangeError 등) — 벤치마크 실행이 죽지 않게 행 단위로 격리.
      console.warn(`[resolve] row failed: ${error instanceof Error ? error.message : String(error)} :: ${JSON.stringify(row.name).slice(0, 80)}`)
      out.push(row)
    }
  }
  return out
}

export async function resolveRowsLikeProduction(rows: OcrRow[], options: { tickerMap: boolean }) {
  const base = sanitizeOcrRows(rows)
  const keys = base.map((row) => rowKey(row, options.tickerMap))
  const missing = new Map<string, OcrRow>()
  base.forEach((row, index) => {
    if (!rowResolutionCache.has(keys[index]) && !missing.has(keys[index])) {
      missing.set(keys[index], row)
    }
  })
  if (missing.size > 0) {
    const uniqueRows = [...missing.values()]
    const resolvedUnique = await resolveUniqueRows(uniqueRows, options)
    const uniqueKeys = [...missing.keys()]
    uniqueKeys.forEach((key, index) => {
      rowResolutionCache.set(key, pickResolved(resolvedUnique[index] ?? uniqueRows[index]))
    })
  }
  return base.map((row, index) => ({ ...row, ...(rowResolutionCache.get(keys[index]) ?? {}) }))
}
