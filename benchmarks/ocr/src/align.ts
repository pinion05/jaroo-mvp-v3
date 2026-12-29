// 예측 행 ↔ 정답 행 1:1 배정. 식별자(코드/티커/해석 결과) 일치 > 종목명 유사도(자모 기반).
import { normalizeStockName, parseOcrNumber, parseOcrProfitRate, type OcrRow } from '@/lib/screenshot-ocr'

import type { GroundTruthRow } from './types'

export type AlignVia = 'code' | 'ticker' | 'resolved-code' | 'resolved-ticker' | 'name' | 'none'

export type RowPair = {
  truthIndex: number
  predIndex: number
  score: number
  via: AlignVia
  nameSimilarity: number
}

/** 이름만으로 배정을 허용하는 최소 유사도. 그 아래는 "다른 종목"으로 본다(누락+허위 행). */
export const NAME_MATCH_THRESHOLD = 0.7

const CHO = ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']
const JUNG = ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅘ', 'ㅙ', 'ㅚ', 'ㅛ', 'ㅜ', 'ㅝ', 'ㅞ', 'ㅟ', 'ㅠ', 'ㅡ', 'ㅢ', 'ㅣ']
const JONG = ['', 'ㄱ', 'ㄲ', 'ㄳ', 'ㄴ', 'ㄵ', 'ㄶ', 'ㄷ', 'ㄹ', 'ㄺ', 'ㄻ', 'ㄼ', 'ㄽ', 'ㄾ', 'ㄿ', 'ㅀ', 'ㅁ', 'ㅂ', 'ㅄ', 'ㅅ', 'ㅆ', 'ㅇ', 'ㅈ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ']

/** 한글 음절을 자모로 분해 — 글자 하나만 틀린 OCR 오독("삼성전지")도 정확히 측정하기 위해서다. */
export function decomposeHangul(value: string) {
  let out = ''
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0
    if (code >= 0xac00 && code <= 0xd7a3) {
      const index = code - 0xac00
      out += CHO[Math.floor(index / 588)] + JUNG[Math.floor((index % 588) / 28)] + JONG[index % 28]
    } else {
      out += ch
    }
  }
  return out
}

function levenshtein(a: string, b: string) {
  if (a === b) {
    return 0
  }
  const rows = a.length + 1
  const cols = b.length + 1
  const matrix = Array.from({ length: rows }, () => Array<number>(cols).fill(0))
  for (let i = 0; i < rows; i += 1) matrix[i][0] = i
  for (let j = 0; j < cols; j += 1) matrix[0][j] = j
  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1
      matrix[i][j] = Math.min(matrix[i - 1][j] + 1, matrix[i][j - 1] + 1, matrix[i - 1][j - 1] + cost)
    }
  }
  return matrix[rows - 1][cols - 1]
}

/** 0~1. 프로덕션 정규화 후 완전 일치면 1, 아니면 자모 단위 레벴슈타인 유사도. */
export function nameSimilarity(truthName: string, predName: string) {
  const left = normalizeStockName(truthName)
  const right = normalizeStockName(predName)
  if (!left || !right) {
    return 0
  }
  if (left === right) {
    return 1
  }
  const leftJamo = decomposeHangul(left)
  const rightJamo = decomposeHangul(right)
  const distance = levenshtein(leftJamo, rightJamo)
  return 1 - distance / Math.max(leftJamo.length, rightJamo.length)
}

function normalizeIdentifier(value: string | undefined) {
  const normalized = value?.trim().replace(/\s+/g, '').toUpperCase()
  return normalized || null
}

function truthNameScore(truth: GroundTruthRow, predName: string) {
  const names = [truth.name, ...(truth.nameAlternates ?? [])].filter(Boolean)
  let best = 0
  for (const name of names) best = Math.max(best, nameSimilarity(name, predName))
  return best
}

/** 동명 중복 행(계좌별 삼성전자 등) 배정 보조 — 수량·수익률까지 맞는 쪽을 우선한다. */
function rowAffinity(truth: GroundTruthRow, pred: OcrRow) {
  let bonus = 0
  if (truth.quantityVisible !== false) {
    const tQty = parseOcrNumber(truth.quantity)
    const pQty = parseOcrNumber(pred.quantity ?? '')
    if (tQty !== null && pQty !== null && tQty === pQty) bonus += 0.02
  }
  const tRate = parseOcrProfitRate(truth.profitRate)
  const pRate = parseOcrProfitRate(pred.profitRate ?? '')
  if (tRate !== null && pRate !== null && Math.abs(tRate - pRate) <= 0.005) bonus += 0.01
  return bonus
}

function identifierMatch(truth: GroundTruthRow, pred: OcrRow): { score: number; via: AlignVia } | null {
  const truthCode = normalizeIdentifier(truth.code)
  const predCode = normalizeIdentifier(pred.code)
  if (truthCode && predCode) {
    return truthCode === predCode ? { score: 1, via: 'code' } : null
  }
  const truthTicker = normalizeIdentifier(truth.ticker)
  const predTicker = normalizeIdentifier(pred.ticker)
  if (truthTicker && predTicker) {
    return truthTicker === predTicker ? { score: 1, via: 'ticker' } : null
  }
  const predResolvedCode = normalizeIdentifier(pred.resolvedCode)
  if (truthCode && predResolvedCode && truthCode === predResolvedCode) {
    return { score: 1, via: 'resolved-code' }
  }
  const predResolvedTicker = normalizeIdentifier(pred.resolvedTicker)
  if (truthTicker && predResolvedTicker && truthTicker === predResolvedTicker) {
    return { score: 1, via: 'resolved-ticker' }
  }
  return null
}

export function alignRows(truthRows: GroundTruthRow[], predRows: OcrRow[]) {
  const candidates: Array<{ truthIndex: number; predIndex: number; score: number; via: AlignVia; nameSimilarity: number }> = []

  truthRows.forEach((truth, truthIndex) => {
    predRows.forEach((pred, predIndex) => {
      const nameScore = truthNameScore(truth, pred.name)
      const identifier = identifierMatch(truth, pred)
      const affinity = rowAffinity(truth, pred)
      if (identifier) {
        candidates.push({ truthIndex, predIndex, score: identifier.score + affinity, via: identifier.via, nameSimilarity: nameScore })
        return
      }
      if (nameScore >= NAME_MATCH_THRESHOLD) {
        candidates.push({ truthIndex, predIndex, score: nameScore + affinity, via: 'name', nameSimilarity: nameScore })
      }
    })
  })

  candidates.sort((left, right) => right.score - left.score || left.truthIndex - right.truthIndex || left.predIndex - right.predIndex)

  const takenTruth = new Set<number>()
  const takenPred = new Set<number>()
  const pairs: RowPair[] = []
  for (const candidate of candidates) {
    if (takenTruth.has(candidate.truthIndex) || takenPred.has(candidate.predIndex)) {
      continue
    }
    takenTruth.add(candidate.truthIndex)
    takenPred.add(candidate.predIndex)
    pairs.push(candidate)
  }
  pairs.sort((left, right) => left.truthIndex - right.truthIndex)

  const missed = truthRows.map((_, index) => index).filter((index) => !takenTruth.has(index))
  const hallucinated = predRows.map((_, index) => index).filter((index) => !takenPred.has(index))

  return { pairs, missed, hallucinated }
}
