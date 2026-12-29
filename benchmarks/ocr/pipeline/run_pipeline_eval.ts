// 풀 파이프라인 평가 — OCR 결과(저장된 모델 응답 rows)를 실제 앱 파이프라인(프로덕션 코드, origin/master)에 통과시켜
// 최종 포트폴리오 저장 스키마까지 도달하는지 측정한다. API 재호출 없음(비용 0).
//   OCR rows → buildOcrSourceRows → toReviewRow → /api/instruments/resolve(POST 핸들러) → applyInstrumentResolutionResult
//   → aggregateResolvedOcrReviewRows → fillMissingAveragePricesFromQuotes(quote 스텁) → markMissingAveragePriceErrors
//   → buildMergeRowsFromReviewRows → buildAppliedPortfolioFromMergeRows → planPortfolioMerge(기존 빈) → mapAppliedRowsToSaveRows
//   → getPortfolioRowsValidationError → buildPortfolioItemsFromAppliedHomePortfolioRows/buildHomeHoldingsFromPortfolioItems
import fs from 'node:fs'
import path from 'node:path'

import { POST as resolvePost } from '@/app/api/instruments/resolve/route'
import {
  buildOcrSourceRows,
  parseOcrNumber,
  parseOcrProfitRate,
  sanitizeOcrInstrumentCandidateLists,
  sanitizeOcrRows,
  type OcrInstrumentCandidate,
  type OcrRow,
} from '@/lib/screenshot-ocr'
import {
  applyInstrumentResolutionFailure,
  applyInstrumentResolutionResult,
  applyReviewCandidate,
  getRowsNeedingInstrumentResolution,
  mergeResolvedRowsWithExistingReviewRows,
  toReviewRow,
  type ResolvedInstrumentRowsResult,
} from '@/lib/ocr-review-resolution'
import { aggregateResolvedOcrReviewRows, type AggregatedOcrReviewRow } from '@/lib/ocr-review-aggregation'
import {
  buildAppliedPortfolioFromMergeRows,
  buildMergeRowsFromReviewRows,
  fillMissingAveragePricesFromQuotes,
  markMissingAveragePriceErrors,
} from '@/lib/ocr-portfolio-apply'
import { planPortfolioMerge } from '@/lib/portfolio-merge'
import { buildPortfolioItemsFromAppliedHomePortfolioRows, buildHomeHoldingsFromPortfolioItems } from '@/lib/jaroo-home-data'
import { mapAppliedRowsToSaveRows } from '@/lib/portfolio-sync'
import { getPortfolioRowsValidationError } from '@/lib/portfolio-validation'
import type { OcrReviewRow, MergeRow } from '@/lib/workflow-types'

import { alignRows } from '../src/align'
import type { GroundTruthRow, RunResult, SampleScore } from '../src/types'

const argv = process.argv.slice(2)
const argOf = (name: string, def: string) => { const i = argv.indexOf(`--${name}`); return i >= 0 && argv[i + 1] ? argv[i + 1] : def }
const RESULTS = path.resolve(argOf('results', '/home/pinion/jaroo-mvp-v3/artifacts/ocr-bench/adversarial-v1-full/results.json'))
const DATASET = path.resolve(argOf('dataset', '/home/pinion/jaroo-mvp-v3/benchmarks/ocr/dataset/adversarial-v1'))
const OUT = path.resolve(argOf('out', '/home/pinion/jaroo-mvp-v3/artifacts/ocr-bench/adversarial-v1-pipeline'))

const TAGS = [
  'OCR_MISSED', 'UNRESOLVED', 'AVG_PRICE_MISSING', 'NORMALIZE_FAILED', 'UPSTREAM_INCOMPLETE',
  'WRONG_IDENTITY', 'QTY_WRONG', 'RATE_WRONG', 'AVG_PRICE_WRONG', 'EXTRA_FINAL_ROW', 'DROPPED_OTHER',
] as const
type Tag = (typeof TAGS)[number]

type TruthRow = GroundTruthRow & { averagePriceVisible?: boolean; codeVisible?: boolean }
type ModelItem = SampleScore

function truthAverage(t: TruthRow, isReal = false): number | null {
  if (t.averagePrice) return parseOcrNumber(t.averagePrice)
  // 합성 평단 미표시 화면(agent-a): ① volume_* 는 distractor.averagePrice[0]=매입금액(avg*qty), ② table 은 distractor.quantity 마지막=평단
  const amt = t.distractors?.averagePrice?.[0]
  const qty = parseOcrNumber(t.quantity)
  const amtVal = amt ? parseOcrNumber(amt) : null
  if (amtVal !== null && qty !== null && qty > 0) return amtVal / qty
  if (!isReal) {
    const q = t.distractors?.quantity
    if (q && q.length > 0) return parseOcrNumber(q[q.length - 1])
  }
  return null
}

type ExpectedRow = TruthRow & { __sourceIndex: number }

// 파이프라인 종단 채점용 "기대 최종 보유" 목록.
//  - quantityVisible=false 행은 자동 적용 불가(수량 미표시) → 제외
//  - 코드/티커 없는 행은 종목 식별 정답이 없어 제외
//  - 같은 코드/티커의 여러 행은 프로덕션 집계처럼 합산(수량 합, 평단 가중평균 정수반올림, 수익률 원금가중 1자리)
function buildExpectedHoldings(truthRows: TruthRow[], isReal: boolean): { expected: ExpectedRow[]; noQty: number; noId: number } {
  const groups = new Map<string, Array<{ t: TruthRow; idx: number }>>()
  const out: ExpectedRow[] = []
  let noQty = 0
  let noId = 0
  truthRows.forEach((t, idx) => {
    if (t.quantityVisible === false) { noQty += 1; return }
    const id = t.code ? `c:${t.code.toUpperCase()}` : t.ticker ? `t:${t.ticker.toUpperCase()}` : ''
    if (!id) { noId += 1; return }
    if (!groups.has(id)) groups.set(id, [])
    groups.get(id)!.push({ t, idx })
  })
  for (const members of groups.values()) {
    if (members.length === 1) { out.push({ ...members[0].t, __sourceIndex: members[0].idx }); continue }
    const qtyOf = (m: { t: TruthRow }) => parseOcrNumber(m.t.quantity) ?? 0
    const avgOf = (m: { t: TruthRow }) => parseOcrNumber(m.t.averagePrice ?? '') ?? truthAverage(m.t, isReal) ?? 0
    const totalQty = members.reduce((sum, m) => sum + qtyOf(m), 0)
    const totalPrincipal = members.reduce((sum, m) => sum + qtyOf(m) * avgOf(m), 0)
    const totalProfit = members.reduce((sum, m) => sum + qtyOf(m) * avgOf(m) * ((parseOcrProfitRate(m.t.profitRate) ?? 0) / 100), 0)
    const weightedAvg = totalQty > 0 ? totalPrincipal / totalQty : 0
    const rate = totalPrincipal > 0 ? (totalProfit / totalPrincipal) * 100 : 0
    const base = members[0].t
    out.push({
      ...base,
      quantity: String(totalQty),
      averagePrice: base.averagePrice !== undefined ? String(Math.round(weightedAvg)) : undefined,
      profitRate: `${rate >= 0 ? '+' : ''}${rate.toFixed(1)}`,
      profitRateAlternates: undefined,
      nameAlternates: undefined,
      __sourceIndex: members[0].idx,
    } as ExpectedRow)
  }
  return { expected: out, noQty, noId }
}

function buildQuoteMaps(expectedRows: ExpectedRow[], isReal: boolean) {
  const codes = new Map<string, number>()
  const tickers = new Map<string, number>()
  for (const t of expectedRows) {
    const avg = truthAverage(t, isReal)
    const rate = parseOcrProfitRate(t.profitRate) ?? 0
    // 평단이 화면에 없어 정답 평단을 모르는 실제 캡처 행은 임의 시세(평단 비교 제외, 행 생존 여부만 본다)
    const price = avg !== null ? avg * (1 + rate / 100) : t.code ? 50000 : 100
    if (t.code) codes.set(t.code.toUpperCase(), price)
    if (t.ticker) tickers.set(t.ticker.toUpperCase(), price)
  }
  return { codes, tickers }
}

function makeQuoteFetch(quotes: { codes: Map<string, number>; tickers: Map<string, number> }): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://x')
    const codes = (url.searchParams.get('codes') ?? '').split(',').filter(Boolean)
    const tickers = (url.searchParams.get('tickers') ?? '').split(',').filter(Boolean)
    const items = [
      ...codes.map((code) => {
        const p = quotes.codes.get(code.toUpperCase())
        return p != null ? { market: 'KR', code, price: p, status: 'ok' } : { market: 'KR', code, status: 'error' }
      }),
      ...tickers.map((ticker) => {
        const p = quotes.tickers.get(ticker.toUpperCase())
        return p != null ? { market: 'US', ticker, price: p, status: 'ok' } : { market: 'US', ticker, status: 'error' }
      }),
    ]
    return new Response(JSON.stringify({ data: { items } }), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

// 행 단위로 프로덕션 /api/instruments/resolve POST 핸들러를 호출하고 결과를 캐시(같은 name/code/ticker → 같은 결과; 핸들러는 행 독립).
// --resolve-cache <file> 로 사전 계산 캐시(resolve_shard.mts 병렬 산출)를 받으면 route 호출 없이 그대로 사용한다.
type ResolvedEntry = { enriched: Partial<OcrRow>; candidates: OcrInstrumentCandidate[] }
const resolveRowCache = new Map<string, ResolvedEntry>()
const rowCacheKey = (r: OcrRow) => `${r.name}\u0001${r.code ?? ''}\u0001${r.ticker ?? ''}`
let resolveCalls = 0
const RESOLVE_CACHE_FILE = argOf('resolve-cache', '')
if (RESOLVE_CACHE_FILE && fs.existsSync(RESOLVE_CACHE_FILE)) {
  const raw = JSON.parse(fs.readFileSync(RESOLVE_CACHE_FILE, 'utf8')) as Record<string, { resolved: Partial<OcrRow>; candidates: OcrInstrumentCandidate[] }>
  for (const [k, v] of Object.entries(raw)) resolveRowCache.set(k, { enriched: v.resolved ?? {}, candidates: v.candidates ?? [] })
  console.log(`loaded resolve cache: ${resolveRowCache.size} rows`)
}

async function resolveViaRoute(rows: OcrRow[]) {
  const keys = rows.map((r) => rowCacheKey(r))
  const missing = new Map<string, OcrRow>()
  rows.forEach((r, i) => { if (!resolveRowCache.has(keys[i]) && !missing.has(keys[i])) missing.set(keys[i], r) })
  if (missing.size > 0) {
    const list = [...missing.entries()]
    for (let i = 0; i < list.length; i += 20) {
      const chunk = list.slice(i, i + 20)
      const res = await resolvePost(new Request('http://localhost/api/instruments/resolve', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ rows: chunk.map(([, r]) => r) }),
      }))
      resolveCalls += 1
      const payload = await res.json() as { rows?: unknown; candidates?: unknown; error?: string }
      if (!res.ok || !Array.isArray(payload?.rows) || payload.rows.length !== chunk.length) {
        throw new Error(`resolve route error: ${res.status} ${payload?.error ?? ''}`)
      }
      const enriched = sanitizeOcrRows(payload.rows)
      const candidates = sanitizeOcrInstrumentCandidateLists(payload.candidates)
      chunk.forEach(([key], j) => {
        const e = enriched[j]
        resolveRowCache.set(key, {
          enriched: { resolvedName: e.resolvedName, resolvedCode: e.resolvedCode, resolvedTicker: e.resolvedTicker, resolvedMarket: e.resolvedMarket, resolvedMarketTone: e.resolvedMarketTone, resolvedKind: e.resolvedKind },
          candidates: candidates[j] ?? [],
        })
      })
    }
  }
  return keys.map((k) => resolveRowCache.get(k)!)
}

type SampleResult = {
  sampleId: string
  broker: string
  model: string
  ocrStatus: string
  ocrError?: string
  ocrRows: number
  truthRows: number
  ocrMatched: number
  stages: {
    sourceRows: number
    resolvedReady: number
    unresolvedDropped: number
    aggregatedRows: number
    mergeReady: number
    mergeErrors: Record<string, number>
    normalizedItems: number
    finalRows: number
    validationError: string
    derivedAvgFilled: number
    excludedNoQty: number
    excludedNoId: number
    /** 최종 행 중 한국 코드+미국 티커가 함께 있는 행(리졸버 하이브리드 손상). */
    hybridRows: number
  }
  matched: number
  extra: number
  rowCorrect: number
  identityCorrect: number
  qtyCorrect: number
  rateCorrect: number
  avgCorrect: number
  samplePerfect: boolean
  failureTags: Partial<Record<Tag, number>>
  missedDetails: Array<{ truthIndex: number; name: string; tag: Tag; stageNote?: string }>
  extraRows: Array<{ name: string; code?: string; ticker?: string }>
}

function truthOf(rows: TruthRow[], index: number) { return rows[index] }

async function runOne(item: ModelItem, truthRows: TruthRow[], sampleId: string): Promise<SampleResult> {
  const isReal = sampleId.startsWith('real-')
  const ocrRows = item.rows // /api/ocr 응답 rows (sanitizeOcrRows 적용된 상태)
  const ocrAlign = alignRows(truthRows, ocrRows)
  const ocrPredByTruth = new Map(ocrAlign.pairs.map((p) => [p.truthIndex, p.predIndex]))
  const { expected: expectedRows, noQty: excludedNoQty, noId: excludedNoId } = buildExpectedHoldings(truthRows, isReal)
  const tags: Partial<Record<Tag, number>> = {}
  const addTag = (t: Tag) => { tags[t] = (tags[t] ?? 0) + 1 }

  const uploads = [{ id: 'u1', fileName: `${sampleId}.png`, imageDataUrl: 'data:image/png;base64,AAAA' }]
  const sourceRows = buildOcrSourceRows(uploads, { u1: ocrRows })
  const merged = mergeResolvedRowsWithExistingReviewRows(sourceRows, [], {})
  const unresolvedRows = getRowsNeedingInstrumentResolution(sourceRows, merged.rows, merged.candidatesByRowId)

  let rowsAfterResolve: OcrReviewRow[] = merged.rows
  let candidatesByRowId = merged.candidatesByRowId
  let resolveFailed = false
  if (unresolvedRows.length > 0) {
    try {
      const resolved = await resolveViaRoute(unresolvedRows)
      const resultRows = unresolvedRows.map((row, i) => ({ ...row, ...resolved[i].enriched }))
      const result: ResolvedInstrumentRowsResult = {
        rows: resultRows,
        candidatesByRowId: Object.fromEntries(unresolvedRows.map((row, i) => [row.id, resolved[i].candidates])),
      }
      rowsAfterResolve = applyInstrumentResolutionResult(merged.rows, result, merged.candidatesByRowId)
      candidatesByRowId = { ...merged.candidatesByRowId, ...result.candidatesByRowId }
    } catch {
      resolveFailed = true
      rowsAfterResolve = applyInstrumentResolutionFailure(merged.rows)
    }
  }

  const previewRows = rowsAfterResolve.map((row) =>
    applyReviewCandidate(row, candidatesByRowId[row.id]?.find((c) => c.id === row.selectedCandidateId)),
  )
  const rowsReadyForApply = previewRows.filter((row) => row.resolutionState === 'resolved')
  const aggregatedRows = aggregateResolvedOcrReviewRows(rowsReadyForApply)
  const quoteFetch = makeQuoteFetch(buildQuoteMaps(expectedRows, isReal))
  const filledRows = await fillMissingAveragePricesFromQuotes(aggregatedRows, quoteFetch)
  const derivedAvgFilled = filledRows.filter((r, i) => r.averagePrice !== aggregatedRows[i].averagePrice).length
  const mergeRows = markMissingAveragePriceErrors(buildMergeRowsFromReviewRows(filledRows))
  const incoming = buildAppliedPortfolioFromMergeRows(mergeRows)
  const plan = planPortfolioMerge([], incoming.persistedRows, {})
  const mergedItems = buildPortfolioItemsFromAppliedHomePortfolioRows(plan.rows)
  const homeHoldings = buildHomeHoldingsFromPortfolioItems(mergedItems)
  const saveRows = mapAppliedRowsToSaveRows(plan.rows)
  const validationError = getPortfolioRowsValidationError(saveRows)

  // 최종 적용 행 → 정답 행 정렬 (alignRows: 코드/티커 > 이름 유사도)
  // 식별자는 "실제로 해석된 종목" 기준이다. 리졸버가 다른 종목(예: 미국 티커)으로 붙였는데 OCR 이 읽은 원본 코드가 남아 있으면
  // 그 원본 코드로 정답 처리되는 일이 없도록, 해석 결과가 있으면 원본 code/ticker 는 배정에 쓰지 않는다.
  const finalAsOcr: OcrRow[] = plan.rows.map((f) => {
    const resolvedAny = Boolean(f.resolvedCode?.trim() || f.resolvedTicker?.trim())
    return {
    name: f.resolvedName?.trim() || f.name?.trim() || '',
    code: resolvedAny ? (f.resolvedCode?.trim() || '') : (f.code?.trim() || ''),
    ticker: resolvedAny ? (f.resolvedTicker?.trim() || '') : (f.ticker?.trim() || ''),
    quantity: f.quantity,
    profitRate: f.profitRate,
    averagePrice: f.averagePrice,
    evaluationAmount: f.evaluationAmount ?? '',
    resolvedName: f.resolvedName,
    resolvedCode: f.resolvedCode,
    resolvedTicker: f.resolvedTicker,
    } })
  const finalAlign = alignRows(expectedRows, finalAsOcr)
  const pairByTruth = new Map(finalAlign.pairs.map((p) => [p.truthIndex, p]))
  const finalRowByPred = new Map(finalAlign.hallucinated.map((idx) => [idx, plan.rows[idx]]))

  // 단계 체인 인덱스
  const reviewById = new Map(rowsAfterResolve.map((r) => [r.id, r]))
  const aggBySourceId = new Map<string, AggregatedOcrReviewRow>()
  aggregatedRows.forEach((a) => (a.sourceRowIds ?? []).forEach((id) => aggBySourceId.set(id, a)))
  const mergeBySourceId = new Map<string, MergeRow>()
  mergeRows.forEach((m) => { if (m.sourceRowId) mergeBySourceId.set(m.sourceRowId, m) })
  const normalizedNames = new Set(incoming.normalizedItems.map((n) => `${(n.code ?? '').toUpperCase()}|${(n.ticker ?? '').toUpperCase()}|${n.name ?? ''}`))

  let matched = 0, rowCorrect = 0, identityCorrect = 0, qtyCorrect = 0, rateCorrect = 0, avgCorrect = 0
  const missedDetails: SampleResult['missedDetails'] = []
  let extraFinal = 0

  for (let ti = 0; ti < expectedRows.length; ti += 1) {
    const t = expectedRows[ti]
    const sourceTruthIndex = t.__sourceIndex
    const pair = pairByTruth.get(ti)
    if (pair) {
      matched += 1
      const f = plan.rows[pair.predIndex]
      const truthCode = t.code?.toUpperCase() ?? ''
      const truthTicker = t.ticker?.toUpperCase() ?? ''
      const finalCode = ((f.resolvedCode?.trim() || f.resolvedTicker?.trim()) ? (f.resolvedCode?.trim() ?? '') : (f.code?.trim() ?? '')).toUpperCase()
      const finalTicker = ((f.resolvedCode?.trim() || f.resolvedTicker?.trim()) ? (f.resolvedTicker?.trim() ?? '') : (f.ticker?.trim() ?? '')).toUpperCase()
      // 한국 코드와 미국 티커가 한 행에 함께 있으면(리졸버가 이름_lookup 실패 행을 미국 퍼지 티커로 삼킨 경우) 오해석이다.
      const identityOk = truthCode
        ? finalCode === truthCode && !finalTicker
        : truthTicker ? finalTicker === truthTicker && !finalCode : true
      const qtyOk = parseOcrNumber(f.quantity) === parseOcrNumber(t.quantity)
      const rateCandidates = [t.profitRate, ...(t.profitRateAlternates ?? [])]
        .map((rate) => parseOcrProfitRate(rate))
        .filter((rate): rate is number => rate !== null)
      const fRate = parseOcrProfitRate(f.profitRate)
      const rateOk = fRate !== null && rateCandidates.some((candidate) => Math.abs(candidate - fRate) <= 0.005)
      const tAvg = truthAverage(t, isReal)
      const fAvg = parseOcrNumber(f.averagePrice)
      const avgOk = tAvg === null
        ? fAvg !== null && fAvg > 0 // 평단을 알 수 없는 실제 캡처: 값 존재만 확인
        : fAvg !== null && Math.abs(fAvg - tAvg) <= 0.005 * Math.max(Math.abs(tAvg), 1e-9)
      if (identityOk) identityCorrect += 1
      if (qtyOk) qtyCorrect += 1
      if (rateOk) rateCorrect += 1
      if (avgOk) avgCorrect += 1
      if (identityOk && qtyOk && rateOk && avgOk) rowCorrect += 1
      else {
        if (!identityOk) addTag('WRONG_IDENTITY')
        if (!qtyOk) addTag('QTY_WRONG')
        if (!rateOk) addTag('RATE_WRONG')
        if (!avgOk) addTag('AVG_PRICE_WRONG')
        const bad: Tag = !identityOk ? 'WRONG_IDENTITY' : !qtyOk ? 'QTY_WRONG' : !rateOk ? 'RATE_WRONG' : 'AVG_PRICE_WRONG'
        missedDetails.push({ truthIndex: ti, name: t.name, tag: bad, stageNote: `final=${f.resolvedName ?? f.name} code=${finalCode || finalTicker} qty=${f.quantity} rate=${f.profitRate} avg=${f.averagePrice}` })
      }
      continue
    }
    // 정답 행이 최종 포트폴리오에 없음 — 어느 단계에서 떨어졌나
    const ocrPredIndex = ocrPredByTruth.get(sourceTruthIndex)
    if (ocrPredIndex === undefined) {
      addTag('OCR_MISSED')
      missedDetails.push({ truthIndex: ti, name: t.name, tag: 'OCR_MISSED' })
      continue
    }
    const id = `u1:${ocrPredIndex}`
    const reviewRow = reviewById.get(id)
    if (!reviewRow || reviewRow.resolutionState !== 'resolved') {
      addTag('UNRESOLVED')
      missedDetails.push({ truthIndex: ti, name: t.name, tag: 'UNRESOLVED', stageNote: `ocrName=${ocrRows[ocrPredIndex]?.name} resolvedCode=${reviewRow?.resolvedCode ?? '-'}` })
      continue
    }
    // 해석은 됐지만 정답과 다른 종목으로 해석된 경우
    const rCode = (reviewRow.resolvedCode ?? '').toUpperCase(); const rTicker = (reviewRow.resolvedTicker ?? '').toUpperCase()
    const identityOk = (t.code && rCode === t.code.toUpperCase()) || (t.ticker && rTicker === t.ticker.toUpperCase())
    const agg = aggBySourceId.get(id)
    if (!agg) { addTag('DROPPED_OTHER'); missedDetails.push({ truthIndex: ti, name: t.name, tag: 'DROPPED_OTHER', stageNote: 'no agg' }); continue }
    const merge = mergeBySourceId.get(agg.id)
    if (!merge) { addTag('DROPPED_OTHER'); missedDetails.push({ truthIndex: ti, name: t.name, tag: 'DROPPED_OTHER', stageNote: 'no merge' }); continue }
    if (merge.status === 'error') {
      const tag: Tag = merge.errorCode === 'merge-average-price-missing' ? 'AVG_PRICE_MISSING' : merge.errorCode === 'merge-normalization-failed' ? 'NORMALIZE_FAILED' : 'UPSTREAM_INCOMPLETE'
      addTag(tag)
      missedDetails.push({ truthIndex: ti, name: t.name, tag, stageNote: `ocrName=${ocrRows[ocrPredIndex]?.name} errorCode=${merge.errorCode ?? ''}` })
      continue
    }
    if (!identityOk) {
      addTag('WRONG_IDENTITY')
      missedDetails.push({ truthIndex: ti, name: t.name, tag: 'WRONG_IDENTITY', stageNote: `resolved=${reviewRow.resolvedName ?? ''}(${rCode || rTicker})` })
      continue
    }
    const key = `${(merge.code ?? '').toUpperCase()}|${(merge.ticker ?? '').toUpperCase()}|${merge.displayName ?? ''}`
    if (!normalizedNames.has(key)) {
      addTag('NORMALIZE_FAILED')
      missedDetails.push({ truthIndex: ti, name: t.name, tag: 'NORMALIZE_FAILED', stageNote: `mergeRow=${merge.displayName} qty=${merge.quantityText} avg=${merge.averagePriceText}` })
      continue
    }
    addTag('DROPPED_OTHER')
    missedDetails.push({ truthIndex: ti, name: t.name, tag: 'DROPPED_OTHER', stageNote: `mergeRow=${merge.displayName} finalCount=${plan.rows.length}` })
  }

  for (const [idx] of finalRowByPred) {
    const f = plan.rows[idx]
    extraFinal += 1
    addTag('EXTRA_FINAL_ROW')
  }

  const mergeErrors: Record<string, number> = {}
  for (const m of mergeRows) if (m.status === 'error') mergeErrors[m.errorCode ?? 'unknown'] = (mergeErrors[m.errorCode ?? 'unknown'] ?? 0) + 1

  const okPairsCount = finalAlign.pairs.filter((p) => {
    const t = expectedRows[p.truthIndex]; const f = plan.rows[p.predIndex]
    const truthCode = t.code?.toUpperCase() ?? ''; const truthTicker = t.ticker?.toUpperCase() ?? ''
    const finalCode = ((f.resolvedCode?.trim() || f.resolvedTicker?.trim()) ? (f.resolvedCode?.trim() ?? '') : (f.code?.trim() ?? '')).toUpperCase(); const finalTicker = ((f.resolvedCode?.trim() || f.resolvedTicker?.trim()) ? (f.resolvedTicker?.trim() ?? '') : (f.ticker?.trim() ?? '')).toUpperCase()
    const identityOk = truthCode ? finalCode === truthCode : truthTicker ? finalTicker === truthTicker : true
    // rowCorrect 는 아래에서 재계산하지 않고 위 루프 값을 사용
    return identityOk
  }).length

  const ocrMatchedExpected = expectedRows.filter((t) => ocrPredByTruth.has(t.__sourceIndex)).length
  return {
    sampleId, broker: item.broker, model: item.model, ocrStatus: item.request.status, ocrError: item.request.error,
    ocrRows: ocrRows.length, truthRows: expectedRows.length, ocrMatched: ocrMatchedExpected,
    stages: {
      sourceRows: sourceRows.length,
      resolvedReady: rowsReadyForApply.length,
      unresolvedDropped: rowsAfterResolve.filter((r) => r.resolutionState !== 'resolved').length,
      aggregatedRows: aggregatedRows.length,
      mergeReady: mergeRows.filter((m) => m.status !== 'error').length,
      mergeErrors,
      normalizedItems: incoming.normalizedItems.length,
      finalRows: plan.rows.length,
      validationError,
      derivedAvgFilled,
      excludedNoQty,
      excludedNoId,
      hybridRows: plan.rows.filter((f) => Boolean(f.resolvedCode?.trim() || f.code?.trim()) && Boolean(f.resolvedTicker?.trim() || f.ticker?.trim())).length,
    },
    matched, extra: extraFinal, rowCorrect, identityCorrect, qtyCorrect, rateCorrect, avgCorrect,
    samplePerfect: rowCorrect === expectedRows.length && extraFinal === 0 && validationError === '' && expectedRows.length > 0,
    failureTags: tags, missedDetails,
    extraRows: finalAlign.hallucinated.map((i) => ({ name: plan.rows[i].resolvedName ?? plan.rows[i].name, code: plan.rows[i].resolvedCode ?? plan.rows[i].code, ticker: plan.rows[i].resolvedTicker ?? plan.rows[i].ticker })),
  }
}

async function main() {
  const results = JSON.parse(fs.readFileSync(RESULTS, 'utf8')) as RunResult
  // 정답 메타
  const truthById = new Map<string, { rows: TruthRow[]; broker: string }>()
  for (const dir of fs.readdirSync(DATASET, { withFileTypes: true })) {
    if (!dir.isDirectory()) continue
    const walk = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(path.join(d, e.name)) : e.name.endsWith('.json') && e.name !== 'manifest.json' ? [path.join(d, e.name)] : [])
    for (const f of walk(path.join(DATASET, dir.name))) {
      const t = JSON.parse(fs.readFileSync(f, 'utf8')) as { id: string; rows: TruthRow[]; broker: string }
      truthById.set(t.id, { rows: t.rows, broker: t.broker })
    }
  }
  const items = results.items
  const models = results.models
  const out: SampleResult[] = []
  const t0 = Date.now()
  for (const m of models) {
    const mitems = items.filter((it) => it.model === m).sort((a, b) => a.sampleId.localeCompare(b.sampleId))
    for (const it of mitems) {
      const truth = truthById.get(it.sampleId)!
      try {
        out.push(await runOne(it, truth.rows, it.sampleId))
      } catch (e) {
        out.push({
          sampleId: it.sampleId, broker: it.broker, model: m, ocrStatus: it.request.status, ocrError: `pipeline exception: ${e instanceof Error ? e.message : String(e)}`,
          ocrRows: it.rows.length, truthRows: truth.rows.length, ocrMatched: 0,
          stages: { sourceRows: 0, resolvedReady: 0, unresolvedDropped: 0, aggregatedRows: 0, mergeReady: 0, mergeErrors: {}, normalizedItems: 0, finalRows: 0, validationError: 'PIPELINE_EXCEPTION', derivedAvgFilled: 0, excludedNoQty: 0, excludedNoId: 0, hybridRows: 0 },
          matched: 0, extra: 0, rowCorrect: 0, identityCorrect: 0, qtyCorrect: 0, rateCorrect: 0, avgCorrect: 0, samplePerfect: false, failureTags: {}, missedDetails: [], extraRows: [],
        })
      }
    }
    const mine = out.filter((r) => r.model === m)
    const acc = mine.reduce((s, r) => s + r.rowCorrect, 0) / mine.reduce((s, r) => s + r.truthRows, 0)
    console.log(`[${out.length}/${items.length}] ${m} pipelineRowAcc=${(acc * 100).toFixed(1)}% elapsed=${((Date.now() - t0) / 1000).toFixed(0)}s resolveCalls=${resolveCalls}`)
  }
  fs.mkdirSync(OUT, { recursive: true })
  fs.writeFileSync(path.join(OUT, 'pipeline-results.json'), JSON.stringify({ resultsPath: RESULTS, dataset: DATASET, generatedAt: new Date().toISOString(), models, samples: out }, null, 1))

  // 요약
  const agg = models.map((m) => {
    const rows = out.filter((r) => r.model === m)
    const truth = rows.reduce((s, r) => s + r.truthRows, 0)
    const matched = rows.reduce((s, r) => s + r.matched, 0)
    const extra = rows.reduce((s, r) => s + r.extra, 0)
    const rowCorrect = rows.reduce((s, r) => s + r.rowCorrect, 0)
    const identity = rows.reduce((s, r) => s + r.identityCorrect, 0)
    const qty = rows.reduce((s, r) => s + r.qtyCorrect, 0)
    const rate = rows.reduce((s, r) => s + r.rateCorrect, 0)
    const avg = rows.reduce((s, r) => s + r.avgCorrect, 0)
    const perfect = rows.filter((r) => r.samplePerfect).length
    const valFail = rows.filter((r) => r.stages.validationError !== '').length
    const ocrMatched = rows.reduce((s, r) => s + r.ocrMatched, 0)
    const tags: Record<string, number> = {}
    for (const r of rows) for (const [k, v] of Object.entries(r.failureTags)) tags[k] = (tags[k] ?? 0) + (v ?? 0)
    return { model: m, truth, matched, extra, rowCorrect, identity, qty, rate, avg, perfect, valFail, ocrMatched, tags, rows, samples: rows.length, hybrid: rows.reduce((s2, r) => s2 + r.stages.hybridRows, 0) }
  }).sort((a, b) => b.rowCorrect / b.truth - a.rowCorrect / a.truth)

  const pct = (v: number) => `${(v * 100).toFixed(1)}%`
  console.log('\n=== FULL PIPELINE (OCR → resolve → review → merge → quote-fill → save schema) ===')
  console.log('model | pipelineRowAcc | finalRecall | finalPrecision | identity | qty | rate | avg | perfect | valFail | ocrMatched')
  for (const a of agg) {
    console.log(`${a.model} | ${pct(a.rowCorrect / a.truth)} | ${pct(a.matched / a.truth)} | ${pct(a.matched / Math.max(a.matched + a.extra, 1))} | ${pct(a.identity / Math.max(a.matched, 1))} | ${pct(a.qty / Math.max(a.matched, 1))} | ${pct(a.rate / Math.max(a.matched, 1))} | ${pct(a.avg / Math.max(a.matched, 1))} | ${a.perfect}/${a.samples} | ${a.valFail} | ${pct(a.ocrMatched / a.truth)}`)
  }
  // report markdown
  const md: string[] = []
  md.push('# adversarial-v1 풀 파이프라인 평가\n')
  md.push('저장된 모델 응답(22모델×100장)을 **프로덕션 파이프라인(origin/master, 034bfd8)** 에 통과시킨 결과. OpenRouter 재호출 없음.\n')
  md.push('경로: OCR rows → buildOcrSourceRows → toReviewRow → `/api/instruments/resolve` POST 핸들러 → applyInstrumentResolutionResult → aggregateResolvedOcrReviewRows → fillMissingAveragePricesFromQuotes(시세 스텁: 정답 평단·수익률에서 역산한 현재가) → markMissingAveragePriceErrors → buildMergeRowsFromReviewRows → buildAppliedPortfolioFromMergeRows → planPortfolioMerge(기존 포트폴리오 빈 상태) → mapAppliedRowsToSaveRows → getPortfolioRowsValidationError → buildHomeHoldingsFromPortfolioItems. 적용 게이트: resolutionState==="resolved" + 평단 존재 + normalize.\n')
  md.push('| 순위 | 모델 | **종단 정답률** | 최종 재현율 | 최종 정밀도 | ID 정확 | 수량 | 수익률 | 평단 | 완전샘플 | 검증실패 샘플 | OCR 단계 매칭 |')
  md.push('|---|---|---|---|---|---|---|---|---|---|---|---|')
  agg.forEach((a, i) => {
    md.push(`| ${i + 1} | \`${a.model}\` | **${pct(a.rowCorrect / a.truth)}** | ${pct(a.matched / a.truth)} | ${pct(a.matched / Math.max(a.matched + a.extra, 1))} | ${pct(a.identity / Math.max(a.matched, 1))} | ${pct(a.qty / Math.max(a.matched, 1))} | ${pct(a.rate / Math.max(a.matched, 1))} | ${pct(a.avg / Math.max(a.matched, 1))} | ${a.perfect}/${a.samples} | ${a.valFail} | ${pct(a.ocrMatched / a.truth)} |`)
  })
  md.push('\n## 실패 태그 (정답 행 기준, 1142행)')
  md.push('| 모델 | ' + TAGS.join(' | ') + ' |')
  md.push('|---|' + TAGS.map(() => '---').join('|') + '|')
  for (const a of agg) md.push(`| \`${a.model}\` | ` + TAGS.map((t) => a.tags[t] ?? 0).join(' | ') + ' |')
  fs.writeFileSync(path.join(OUT, 'pipeline-report.md'), md.join('\n'))
  fs.writeFileSync(path.join(OUT, 'pipeline-summary.json'), JSON.stringify(agg.map(({ rows, ...rest }) => rest), null, 1))
  console.log('\nhybrid rows (KR code + US ticker in one final row) by model:')
  for (const a of agg) if (a.hybrid > 0) console.log(`  ${a.model}: ${a.hybrid}`)
  console.log('\nwritten', OUT, 'resolveCalls', resolveCalls)
}

main().catch((e) => { console.error(e); process.exit(1) })
