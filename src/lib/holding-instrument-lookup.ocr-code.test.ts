import test from 'node:test'
import assert from 'node:assert/strict'

import { hasVisibleKrCodeWithoutTicker, resolveOcrRowInstrument } from '@/lib/holding-instrument-lookup'
import { toConfirmedHolding } from '@/lib/workflow-types'
import type { OcrReviewRow } from '@/lib/workflow-types'

const row = (overrides: Partial<Parameters<typeof resolveOcrRowInstrument>[0]> = {}) => ({
  name: '',
  code: undefined,
  ticker: undefined,
  resolvedCode: undefined,
  resolvedTicker: undefined,
  ...overrides,
})

test('이름이 유니버스에 없어도 화면의 종목코드가 정확 일치하면 그 종목으로 해석한다(개명 전 이름·약칭)', () => {
  const resolved = resolveOcrRowInstrument(row({ name: 'HT로보틱스', code: '396300' }))
  assert.equal(resolved?.code, '396300')
})

test('동명이인은 화면 코드가 이름 후보 안에 있으면 코드 쪽을 우선한다', () => {
  const resolved = resolveOcrRowInstrument(row({ name: 'F&F', code: '383220' }))
  assert.equal(resolved?.code, '383220')
})

test('이미 확정된 해석이 있으면 화면 코드보다 우선한다', () => {
  const resolved = resolveOcrRowInstrument(row({ name: 'F&F', code: '383220', resolvedCode: '007700' }))
  assert.equal(resolved?.code, '007700')
})

test('한 글자라도 틀린 코드는 근사 매칭하지 않는다 — 이름으로만 해석', () => {
  // 이름으로도 못 찾고 코드도 한 글자 틀리면 해석하지 않는다(근사 매칭 금지)
  assert.equal(resolveOcrRowInstrument(row({ name: '존재하지않는종목명', code: '396301' })), null)
  // 이름이 유니버스에 있으면(BITX 같은 ETF 포함) 잘못 읽은 코드 때문에 엉뚱하게 해석되지 않고 이름대로 간다
  assert.equal(resolveOcrRowInstrument(row({ name: '삼성전자', code: '005931' }))?.code, '005930')
  assert.equal(resolveOcrRowInstrument(row({ name: 'HT로보틱스', code: '396301' }))?.code, '396300')
  assert.equal(resolveOcrRowInstrument(row({ name: 'HT로보틱스', code: '396300' }))?.code, '396300')
})

test('미국 티커도 정확 일치일 때만 쓴다', () => {
  assert.equal(resolveOcrRowInstrument(row({ name: '어드밴스드 마이크로 디바이스', ticker: 'amd' }))?.ticker, 'AMD')
  // AMX 는 실제 티커(America Movil)라 정확 일치하면 해석되는 게 맞다 — 존재하지 않는 티커는 null.
  assert.equal(resolveOcrRowInstrument(row({ name: '어드밴스드 마이크로 디바이스', ticker: 'AMX' }))?.ticker, 'AMX')
  assert.equal(resolveOcrRowInstrument(row({ name: '어드밴스드 마이크로 디바이스', ticker: 'AMDQ' })), null)
})

test('한국식 종목코드가 있고 티커가 없는 행만 미국 퍼지 후보를 막는다', () => {
  assert.equal(hasVisibleKrCodeWithoutTicker({ code: '0205H0', ticker: undefined }), true)
  assert.equal(hasVisibleKrCodeWithoutTicker({ code: '396300', ticker: '' }), true)
  assert.equal(hasVisibleKrCodeWithoutTicker({ code: undefined, ticker: 'AMD' }), false)
  assert.equal(hasVisibleKrCodeWithoutTicker({ code: '', ticker: '' }), false)
  // 티커가 함께 있으면(미국 주식) 막지 않는다
  assert.equal(hasVisibleKrCodeWithoutTicker({ code: '005930', ticker: 'AMD' }), false)
})

test('해석된 행은 해석 결과의 식별자만 쓴다 — OCR 이 넣은 ticker:"KOSDAQ" 같은 값이 섞이지 않는다', () => {
  const base = { id: 'r1', name: '삼표시멘트', quantity: '1주', profitRate: '-27.30%', averagePrice: '7,978', evaluationAmount: '', profitAmount: '', uploadId: 'u1', fileName: 'x.png', uploadIndex: 0, rowIndex: 0, normalizedName: '삼표시멘트', sourceFileName: 'x.png', resolutionState: 'resolved', selectedCandidateId: null, candidates: [] } as unknown as OcrReviewRow
  const resolved = toConfirmedHolding({ ...base, code: '038500', ticker: 'KOSDAQ', resolvedName: '삼표시멘트', resolvedCode: '038500', resolvedMarket: 'KOSDAQ', resolvedMarketTone: 'kosdaq', resolvedKind: 'stock' } as OcrReviewRow)
  assert.equal(resolved.code, '038500')
  assert.equal(resolved.ticker, undefined)

  // 미국 티커로 해석된 행에 OCR 이 한국 코드를 넣어도 코드는 비어야 한다(혼합 행 방지)
  const usResolved = toConfirmedHolding({ ...base, name: 'AMD', code: '005930', ticker: undefined, resolvedName: 'ADVANCED MICRO DEVICES INC', resolvedTicker: 'AMD', resolvedMarket: 'NASDAQ', resolvedMarketTone: 'nasdaq', resolvedKind: 'stock' } as OcrReviewRow)
  assert.equal(usResolved.code, undefined)
  assert.equal(usResolved.ticker, 'AMD')

  // 미해석 행은 종전대로 원본 값을 보존한다
  const unresolved = toConfirmedHolding({ ...base, resolutionState: 'unresolved', code: '038500', ticker: undefined } as OcrReviewRow)
  assert.equal(unresolved.code, '038500')
})
