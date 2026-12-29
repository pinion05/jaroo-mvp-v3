// 유니크 OCR 행을 프로덕션 /api/instruments/resolve POST 핸들러로 해석하는 병렬 워커.
//   tsx resolve_shard.mts --in unique-rows.json --shard i --of N --out cache-i.json
import fs from 'node:fs'
import { POST } from '@/app/api/instruments/resolve/route'
import { sanitizeOcrInstrumentCandidateLists, sanitizeOcrRows, type OcrRow } from '@/lib/screenshot-ocr'

const argv = process.argv.slice(2)
const argOf = (n: string, d: string) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : d }
const list = JSON.parse(fs.readFileSync(argOf('in', ''), 'utf8')) as Array<{ key: string; row: OcrRow }>
const shard = Number(argOf('shard', '0')); const of = Number(argOf('of', '1')); const outFile = argOf('out', '')
const mine = list.filter((_, i) => i % of === shard)
const cache: Record<string, { resolved: Record<string, unknown>; candidates: unknown[] }> = {}
let done = 0
const started = Date.now()
for (const { key, row } of mine) {
  try {
    const res = await POST(new Request('http://localhost/api/instruments/resolve', {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: [row] }),
    }))
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const payload = await res.json() as { rows?: unknown; candidates?: unknown }
    const enriched = sanitizeOcrRows(payload.rows)[0] ?? {}
    const candidates = sanitizeOcrInstrumentCandidateLists(payload.candidates)[0] ?? []
    cache[key] = {
      resolved: {
        resolvedName: enriched.resolvedName, resolvedCode: enriched.resolvedCode, resolvedTicker: enriched.resolvedTicker,
        resolvedMarket: enriched.resolvedMarket, resolvedMarketTone: enriched.resolvedMarketTone, resolvedKind: enriched.resolvedKind,
      },
      candidates,
    }
  } catch (e) {
    cache[key] = { resolved: {}, candidates: [], error: String(e) } as never
  }
  done += 1
  if (done % 50 === 0) console.log(`[shard ${shard}/${of}] ${done}/${mine.length} ${((Date.now() - started) / 1000).toFixed(0)}s`)
}
fs.writeFileSync(outFile, JSON.stringify(cache))
console.log(`[shard ${shard}/${of}] DONE ${mine.length} rows in ${((Date.now() - started) / 1000).toFixed(0)}s`)
