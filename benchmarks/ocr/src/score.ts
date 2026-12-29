// 행·샘플·집계 채점. 숫자 파싱은 프로덕션 파서(parseOcrNumber·parseOcrProfitRate)를 그대로 쓴다.
import { normalizeStockName, parseOcrNumber, parseOcrProfitRate, type OcrRow } from '@/lib/screenshot-ocr'

import { alignRows, type AlignVia } from './align'
import type { Aggregate, FailureTag, GroundTruthRow, RequestRecord, RowScore, SampleScore } from './types'

/** 수익률 허용 오차(백분율 포인트). "+12.4%" vs "12.40%"은 같다. */
export const RATE_TOLERANCE_PP = 0.005
/** 평단 허용 상대 오차(0.1%). 반올림 차이는 허용, 끝자리 하나 잘못 읽은(71,500→71,600) 건 실패. */
export const AVG_PRICE_RELATIVE_TOLERANCE = 0.001

function sameNumber(left: number | null, right: number | null) {
  if (left === null || right === null) {
    return null
  }
  return Math.abs(left - right) <= 1e-9 * Math.max(1, Math.abs(left), Math.abs(right))
}

function withinRelative(value: number | null, expected: number | null, tolerance: number) {
  if (value === null || expected === null) {
    return null
  }
  return Math.abs(value - expected) <= tolerance * Math.max(Math.abs(expected), 1e-9)
}

function matchesAnyDistractor(value: number | null, distractors: string[] | undefined) {
  if (value === null || !distractors?.length) {
    return false
  }
  return distractors.some((distractor) => sameNumber(value, parseOcrNumber(distractor)) === true)
}

function isAveragePriceVisible(truth: GroundTruthRow) {
  return truth.averagePriceVisible ?? (truth.averagePrice !== undefined && parseOcrNumber(truth.averagePrice ?? '') !== null)
}

/** 실제 캡처의 말줄임(… / ...) 정답 이름은 예측이 그 접두어로 시작해도(또는 정확히 같아도) 일치로 본다. */
function nameMatches(truth: GroundTruthRow, predName: string) {
  const predNorm = normalizeStockName(predName)
  if (!predNorm) return false
  const candidates = [truth.name, ...(truth.nameAlternates ?? [])].filter(Boolean)
  for (const raw of candidates) {
    const truncated = /(?:…|\.\.\.)\s*$/.test(raw)
    const norm = normalizeStockName(raw)
    if (norm && norm === predNorm) return true
    if (truncated) {
      const stem = normalizeStockName(raw.replace(/(?:…|\.\.\.)+\s*$/, ''))
      if (stem && (predNorm === stem || predNorm.startsWith(stem))) return true
    }
  }
  return false
}

export function scoreRow(truth: GroundTruthRow, pred: OcrRow | null, via: AlignVia, similarity: number): RowScore {
  const tags: FailureTag[] = []
  const nameExact = pred ? nameMatches(truth, pred.name) : false

  const quantityVisible = truth.quantityVisible !== false
  const truthQuantity = quantityVisible ? parseOcrNumber(truth.quantity) : null
  const predQuantity = pred ? parseOcrNumber(pred.quantity ?? '') : null
  const quantityCorrect = pred && quantityVisible ? sameNumber(predQuantity, truthQuantity) : null
  const quantityFromDistractor = pred ? matchesAnyDistractor(predQuantity, truth.distractors?.quantity) : false

  const truthRate = parseOcrProfitRate(truth.profitRate)
  const rateCandidates = [truth.profitRate, ...(truth.profitRateAlternates ?? [])]
    .map((rate) => parseOcrProfitRate(rate))
    .filter((rate): rate is number => rate !== null)
  const predRate = pred ? parseOcrProfitRate(pred.profitRate ?? '') : null
  const profitRateCorrect = pred && rateCandidates.length > 0
    ? predRate !== null && rateCandidates.some((candidate) => Math.abs(predRate - candidate) <= RATE_TOLERANCE_PP)
    : null
  const signCorrect = pred && truthRate !== null && truthRate !== 0
    ? predRate !== null && Math.sign(predRate) === Math.sign(truthRate)
    : null

  const averagePriceVisible = isAveragePriceVisible(truth)
  const truthAveragePrice = parseOcrNumber(truth.averagePrice ?? '')
  const predAveragePrice = pred ? parseOcrNumber(pred.averagePrice ?? '') : null
  const averagePriceCorrect = pred && averagePriceVisible
    ? withinRelative(predAveragePrice, truthAveragePrice, AVG_PRICE_RELATIVE_TOLERANCE)
    : null
  const averagePriceFromDistractor = pred && matchesAnyDistractor(predAveragePrice, truth.distractors?.averagePrice)

  const codeCorrect = pred && truth.codeVisible && truth.code
    ? (pred.code ?? '').trim().replace(/\s+/g, '').toUpperCase() === truth.code.toUpperCase()
    : null
  const codeScored: boolean | null = truth.codeVisible && truth.code ? Boolean(codeCorrect) : null

  const hasTruthIdentifier = Boolean(truth.code || truth.ticker)
  const resolvedAny = pred ? Boolean(pred.resolvedCode?.trim() || pred.resolvedTicker?.trim() || pred.resolvedName?.trim()) : false
  const resolvedCorrect = pred && hasTruthIdentifier
    ? Boolean(
        (truth.code && (pred.resolvedCode ?? '').toUpperCase() === truth.code.toUpperCase())
        || (truth.ticker && (pred.resolvedTicker ?? '').toUpperCase() === truth.ticker.toUpperCase()),
      )
    : null

  if (!pred) {
    tags.push('MISSED_ROW')
  } else {
    if (!nameExact) {
      tags.push('NAME_WRONG')
    }
    if (quantityCorrect === false) {
      // 수량 오인 태그는 행당 한 번만 — 평단도 미끼 숫자에서 왔으면 아래에서 같은 태그를 다시 넣지 않는다(중복 집계 방지).
      if (!tags.includes('QTY_FROM_DISTRACTOR')) tags.push(quantityFromDistractor ? 'QTY_FROM_DISTRACTOR' : 'QTY_WRONG')
    }
    if (profitRateCorrect === false && signCorrect === false) {
      tags.push('SIGN_FLIPPED')
    } else if (profitRateCorrect === false) {
      tags.push('RATE_WRONG')
    }
    if (averagePriceCorrect === false) {
      if (averagePriceFromDistractor) {
        if (!tags.includes('QTY_FROM_DISTRACTOR')) tags.push('QTY_FROM_DISTRACTOR')
      } else {
        tags.push('AVG_PRICE_WRONG')
      }
    }
    if (codeCorrect === false) {
      tags.push('CODE_WRONG')
    }
    if (hasTruthIdentifier && !resolvedAny) {
      tags.push('UNRESOLVED')
    } else if (resolvedCorrect === false) {
      tags.push('WRONG_RESOLUTION')
    }
  }

  const rowCorrect = Boolean(
    pred
    && nameExact
    && quantityCorrect !== false
    && profitRateCorrect !== false
    && !(averagePriceVisible && averagePriceCorrect === false),
  )

  return {
    truthIndex: 0,
    predIndex: pred ? 0 : null,
    via,
    nameSimilarity: similarity,
    nameExact,
    quantityCorrect,
    quantityFromDistractor,
    profitRateCorrect,
    signCorrect,
    averagePriceCorrect,
    codeCorrect: codeScored,
    resolvedAny,
    resolvedCorrect,
    rowCorrect,
    tags,
  }
}

function ratio(numerator: number, denominator: number) {
  return denominator > 0 ? numerator / denominator : null
}

export function aggregate(items: SampleScore[]): Aggregate {
  const summary: Aggregate = {
    samples: items.length,
    requestErrors: 0,
    truthRows: 0,
    predRows: 0,
    matched: 0,
    missed: 0,
    hallucinated: 0,
    rowRecall: null,
    rowPrecision: null,
    nameAccuracy: null,
    quantityAccuracy: null,
    profitRateAccuracy: null,
    signAccuracy: null,
    averagePriceAccuracy: null,
    codeAccuracy: null,
    resolutionRate: null,
    resolutionAccuracy: null,
    rowAccuracy: null,
    perfectSamples: 0,
    avgLatencyMs: null,
    totalCost: null,
    tagCounts: {},
  }
  const counters = {
    name: 0, quantity: 0, quantityDen: 0, rate: 0, rateDen: 0, sign: 0, signDen: 0, avg: 0, avgDen: 0, code: 0, codeDen: 0,
    resolvedAny: 0, resolvedCorrect: 0, resolvable: 0, rowCorrect: 0,
    latencySum: 0, latencyCount: 0, cost: 0, costCount: 0,
  }

  for (const item of items) {
    summary.truthRows += item.truthRows.length
    summary.predRows += item.resolved.length
    summary.missed += item.rowScores.filter((row) => row.tags.includes('MISSED_ROW')).length
    summary.hallucinated += item.rowScores.filter((row) => row.truthIndex < 0 && row.predIndex !== null).length
    if (item.request.status === 'error') {
      summary.requestErrors += 1
    } else if (item.request.latencyMs > 0) {
      counters.latencySum += item.request.latencyMs
      counters.latencyCount += 1
    }
    if (typeof item.request.usage?.cost === 'number') {
      counters.cost += item.request.usage.cost
      counters.costCount += 1
    }
    let perfect = item.request.status === 'ok'
    for (const row of item.rowScores) {
      for (const tag of row.tags) {
        summary.tagCounts[tag] = (summary.tagCounts[tag] ?? 0) + 1
      }
      if (row.predIndex === null || row.truthIndex < 0) {
        perfect = false
        continue
      }
      summary.matched += 1
      if (row.nameExact) counters.name += 1
      // 필드별 정확도는 "그 필드를 채점한 행"만 분모로 한다(화면에 없어 채점 제외된 수량·평단·코드는 분모에서 빠짐).
      if (row.quantityCorrect !== null) { counters.quantityDen += 1; if (row.quantityCorrect) counters.quantity += 1 }
      if (row.profitRateCorrect !== null) { counters.rateDen += 1; if (row.profitRateCorrect) counters.rate += 1 }
      if (row.signCorrect !== null) { counters.signDen += 1; if (row.signCorrect) counters.sign += 1 }
      if (row.averagePriceCorrect !== null) { counters.avgDen += 1; if (row.averagePriceCorrect) counters.avg += 1 }
      if (row.codeCorrect !== null) { counters.codeDen += 1; if (row.codeCorrect) counters.code += 1 }
      if (row.resolvedCorrect !== null) {
        counters.resolvable += 1
        if (row.resolvedAny) counters.resolvedAny += 1
        if (row.resolvedCorrect) counters.resolvedCorrect += 1
      }
      if (row.rowCorrect) counters.rowCorrect += 1
      else perfect = false
    }
    if (perfect) summary.perfectSamples += 1
  }

  summary.rowRecall = ratio(summary.matched, summary.truthRows)
  summary.rowPrecision = ratio(summary.matched, summary.predRows)
  summary.nameAccuracy = ratio(counters.name, summary.matched)
  summary.quantityAccuracy = ratio(counters.quantity, counters.quantityDen)
  summary.profitRateAccuracy = ratio(counters.rate, counters.rateDen)
  summary.signAccuracy = ratio(counters.sign, counters.signDen)
  summary.averagePriceAccuracy = ratio(counters.avg, counters.avgDen)
  summary.codeAccuracy = ratio(counters.code, counters.codeDen)
  summary.resolutionRate = ratio(counters.resolvedAny, counters.resolvable)
  summary.resolutionAccuracy = ratio(counters.resolvedCorrect, counters.resolvable)
  summary.rowAccuracy = ratio(counters.rowCorrect, summary.matched)
  summary.avgLatencyMs = counters.latencyCount > 0 ? Math.round(counters.latencySum / counters.latencyCount) : null
  summary.totalCost = counters.costCount > 0 ? counters.cost : null
  return summary
}

export function scoreSample(input: {
  sampleId: string
  broker: string
  synthetic: boolean
  model: string
  repeat?: number
  request: RequestRecord
  truthRows: GroundTruthRow[]
  rows: OcrRow[]
  resolved: OcrRow[]
}): SampleScore {
  const { pairs, hallucinated } = alignRows(input.truthRows, input.resolved)
  const pairByTruth = new Map(pairs.map((pair) => [pair.truthIndex, pair]))
  const rowScores: RowScore[] = []

  input.truthRows.forEach((truth, truthIndex) => {
    const pair = pairByTruth.get(truthIndex)
    const pred = pair ? input.resolved[pair.predIndex] ?? null : null
    const score = scoreRow(truth, pred, pair?.via ?? 'none', pair?.nameSimilarity ?? 0)
    rowScores.push({ ...score, truthIndex, predIndex: pair?.predIndex ?? null })
  })

  for (const predIndex of hallucinated) {
    rowScores.push({
      truthIndex: -1,
      predIndex,
      via: 'none',
      nameSimilarity: 0,
      nameExact: false,
      quantityCorrect: null,
      quantityFromDistractor: false,
      profitRateCorrect: null,
      signCorrect: null,
      averagePriceCorrect: null,
      codeCorrect: null,
      resolvedAny: Boolean(input.resolved[predIndex]?.resolvedCode || input.resolved[predIndex]?.resolvedTicker),
      resolvedCorrect: null,
      rowCorrect: false,
      tags: ['HALLUCINATED_ROW'],
    })
  }

  const partial = {
    sampleId: input.sampleId,
    broker: input.broker,
    synthetic: input.synthetic,
    model: input.model,
    repeat: input.repeat,
    request: input.request,
    pairs,
    truthRows: input.truthRows,
    rows: input.rows,
    resolved: input.resolved,
    rowScores,
    summary: {} as Aggregate,
  }
  return { ...partial, summary: aggregate([partial as SampleScore]) }
}
