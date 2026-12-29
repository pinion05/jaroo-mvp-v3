import test from 'node:test'
import assert from 'node:assert/strict'

import type { OcrRow } from '@/lib/screenshot-ocr'

import { alignRows, nameSimilarity, NAME_MATCH_THRESHOLD } from '../../benchmarks/ocr/src/align'
import { parseOcrContent } from '../../benchmarks/ocr/src/openrouter'
import { aggregate, scoreRow, scoreSample } from '../../benchmarks/ocr/src/score'
import type { GroundTruthRow } from '../../benchmarks/ocr/src/types'

const truth = (overrides: Partial<GroundTruthRow> = {}): GroundTruthRow => ({
  name: '삼성전자',
  code: '005930',
  quantity: '12',
  profitRate: '+12.4',
  averagePrice: '71500',
  ...overrides,
})

const pred = (overrides: Partial<OcrRow> = {}): OcrRow => ({
  name: '삼성전자',
  quantity: '12',
  profitRate: '+12.4%',
  averagePrice: '',
  evaluationAmount: '',
  ...overrides,
})

const okRequest = { status: 'ok' as const, attempts: 1, latencyMs: 10, cached: false }

test('nameSimilarity: 완전 일치 1, 한 글자 오독은 임계값 위, 다른 종목은 아래', () => {
  assert.equal(nameSimilarity('삼성전자', '삼성전자'), 1)
  assert.equal(nameSimilarity('삼성전자', ' 삼성전자 '), 1)
  const nearMiss = nameSimilarity('삼성전자', '삼성전지')
  assert.ok(nearMiss > NAME_MATCH_THRESHOLD, `한 글자 오독 유사도 ${nearMiss}`)
  assert.ok(nameSimilarity('삼성전자', '현대차') < NAME_MATCH_THRESHOLD)
  assert.equal(nameSimilarity('AAPL', 'aapl'), 1)
})

test('alignRows: 코드 일치가 이름 불일치를 이긴다, resolvedCode로도 배정된다, 나머지는 누락/허위', () => {
  const truthRows = [truth(), truth({ name: 'SK하이닉스', code: '000660', quantity: '7', profitRate: '-3.2' }), truth({ name: '네이버', code: '035420' })]
  const predRows = [
    pred({ name: '삼성전지', code: '005930' }), // 이름 오독, 코드로 배정
    pred({ name: '에스케이하이닉스', quantity: '7', profitRate: '-3.2%', resolvedCode: '000660' }), // 해석 결과로 배정
    pred({ name: '카카오', quantity: '1', profitRate: '+1%' }), // 허위 행
  ]
  const { pairs, missed, hallucinated } = alignRows(truthRows, predRows)
  assert.deepEqual(pairs.map((pair) => [pair.truthIndex, pair.predIndex, pair.via]), [[0, 0, 'code'], [1, 1, 'resolved-code']])
  assert.deepEqual(missed, [2])
  assert.deepEqual(hallucinated, [2])
})

test('alignRows: 한 글자 오독은 이름으로 배정되고 다른 종목은 배정되지 않는다', () => {
  const { pairs, missed, hallucinated } = alignRows([truth()], [pred({ name: '삼성전지' })])
  assert.equal(pairs.length, 1)
  assert.equal(pairs[0].via, 'name')
  assert.equal(missed.length + hallucinated.length, 0)
  const other = alignRows([truth()], [pred({ name: '현대차' })])
  assert.equal(other.pairs.length, 0)
  assert.deepEqual(other.missed, [0])
  assert.deepEqual(other.hallucinated, [0])
})

test('scoreRow: 모두 맞으면 태그 없음, 부호 반전·거래량 오인·해석 실패를 구분한다', () => {
  const perfect = scoreRow(truth(), pred({ quantity: '12주', profitRate: '+12.40%', averagePrice: '71,500', resolvedCode: '005930' }), 'name', 1)
  assert.equal(perfect.rowCorrect, true)
  assert.deepEqual(perfect.tags, [])

  const flipped = scoreRow(truth({ profitRate: '-6.8' }), pred({ profitRate: '+6.8%', resolvedCode: '005930' }), 'name', 1)
  assert.ok(flipped.tags.includes('SIGN_FLIPPED'))
  assert.equal(flipped.rowCorrect, false)

  const volume = scoreRow(truth({ quantity: '10', distractors: { quantity: ['1,200,000'] } }), pred({ quantity: '1,200,000', resolvedCode: '005930' }), 'name', 1)
  assert.deepEqual(volume.tags, ['QTY_FROM_DISTRACTOR'])

  const unresolved = scoreRow(truth(), pred(), 'name', 1)
  assert.deepEqual(unresolved.tags, ['UNRESOLVED'])

  const wrongResolution = scoreRow(truth(), pred({ resolvedCode: '005935' }), 'name', 1)
  assert.deepEqual(wrongResolution.tags, ['WRONG_RESOLUTION'])
})

test('scoreRow: 평단은 화면에 보일 때만 채점한다', () => {
  const hidden = scoreRow(truth({ averagePriceVisible: false }), pred({ averagePrice: '999', resolvedCode: '005930' }), 'name', 1)
  assert.equal(hidden.averagePriceCorrect, null)
  assert.equal(hidden.rowCorrect, true)
  const shown = scoreRow(truth(), pred({ averagePrice: '71,502', resolvedCode: '005930' }), 'name', 1)
  assert.equal(shown.averagePriceCorrect, true)
  assert.ok(scoreRow(truth(), pred({ averagePrice: '71,600', resolvedCode: '005930' }), 'name', 1).tags.includes('AVG_PRICE_WRONG'))
})

test('aggregate: 재현율·정밀도·완전 샘플을 샘플 단위로 모은다', () => {
  const truthRows = [truth(), truth({ name: '네이버', code: '035420', quantity: '3', profitRate: '-2.5' })]
  const rows = [pred({ averagePrice: '71,500', resolvedCode: '005930' }), pred({ name: '카카오', quantity: '1', profitRate: '+1%' })]
  const partial = scoreSample({ sampleId: 's1', broker: 'shinhan', synthetic: true, model: 'm', request: okRequest, truthRows, rows, resolved: rows })
  const summary = aggregate([partial])
  assert.equal(summary.truthRows, 2)
  assert.equal(summary.predRows, 2)
  assert.equal(summary.matched, 1)
  assert.equal(summary.missed, 1)
  assert.equal(summary.hallucinated, 1)
  assert.equal(summary.rowRecall, 0.5)
  assert.equal(summary.rowPrecision, 0.5)
  assert.equal(summary.nameAccuracy, 1)
  // 해석 지표는 배정된 행(식별자 있는 정답)만 분모에 넣는다 — 누락 행은 재현율로 이미 벌점됐다.
  assert.equal(summary.resolutionAccuracy, 1)
  assert.equal(summary.resolutionRate, 1)
  assert.equal(summary.rowAccuracy, 1) // 배정된 1행은 모든 필드 정확
  assert.equal(summary.perfectSamples, 0)
  assert.equal(summary.tagCounts.HALLUCINATED_ROW, 1)
  assert.equal(summary.tagCounts.MISSED_ROW, 1)
})

test('parseOcrContent: 코드펜스 JSON도 프로덕션 추출기로 파싱된다', () => {
  const parsed = parseOcrContent('```json\n{"rows":[{"name":"삼성전자","quantity":"12주","profitRate":"+12.4%","averagePrice":"71,500","code":"005930"}]}\n```')
  assert.ok(!('error' in parsed))
  assert.equal('error' in parsed ? 0 : parsed.rows.length, 1)
  assert.ok('error' in parseOcrContent('not json'))
})

test('실제 캡처 확장: quantityVisible=false 면 수량 채점 제외, nameAlternates·말줄임·profitRateAlternates 허용', () => {
  const noQty = { name: '셀트리온', code: '068270', quantity: '', quantityVisible: false, profitRate: '+114.22', averagePrice: '102736' } as GroundTruthRow
  const ok = scoreRow(noQty, pred({ name: '셀트리온', quantity: '', profitRate: '+114.22%', averagePrice: '102,736' }), 'name', 1)
  assert.equal(ok.quantityCorrect, null)
  assert.equal(ok.rowCorrect, true)

  const aliasTruth = { name: 'AMD(어드밴스드 마이크로 디바이시스)', ticker: 'AMD', nameAlternates: ['AMD'], profitRateAlternates: ['+91.10'], quantity: '61', profitRate: '+100.18', averagePriceVisible: false } as GroundTruthRow
  const altPred = pred({ name: 'AMD', ticker: 'AMD', quantity: '61', profitRate: '+91.10%', code: '' })
  const r = scoreRow(aliasTruth, altPred, 'ticker', 1)
  assert.equal(r.nameExact, true)
  assert.equal(r.profitRateCorrect, true)
  assert.equal(r.rowCorrect, true)

  const trunc = { name: 'KODEX 200타겟위클리커버…', code: '498400', quantity: '1164', profitRate: '+12.46', averagePriceVisible: false } as GroundTruthRow
  assert.equal(scoreRow(trunc, pred({ name: 'KODEX 200타겟위클리커버드콜', quantity: '1164', profitRate: '+12.46%' }), 'name', 0.9).nameExact, true)
  assert.equal(scoreRow(trunc, pred({ name: 'KODEX 200타겟위클리커버', quantity: '1164', profitRate: '+12.46%' }), 'name', 0.9).nameExact, true)
})

test('동명 중복 행(삼성전자 ×3)은 수량·수익률이 맞는 예측과 배정된다', () => {
  const truthRows = [
    truth({ name: '삼성전자', code: '005930', quantity: '994', profitRate: '+191.63', averagePrice: '43525' }),
    truth({ name: '삼성전자', code: '005930', quantity: '541', profitRate: '+185.95', averagePrice: '44415' }),
    truth({ name: '삼성전자', code: '005930', quantity: '315', profitRate: '+185.75', averagePrice: '44415' }),
  ]
  const predRows = [
    pred({ name: '삼성전자', quantity: '315', profitRate: '+185.75%', averagePrice: '44,415', code: '005930' }),
    pred({ name: '삼성전자', quantity: '541', profitRate: '+185.95%', averagePrice: '44,415', code: '005930' }),
    pred({ name: '삼성전자', quantity: '994', profitRate: '+191.63%', averagePrice: '43,525', code: '005930' }),
  ]
  const { pairs } = alignRows(truthRows, predRows)
  assert.deepEqual(pairs.map((p) => [p.truthIndex, p.predIndex]), [[0, 2], [1, 1], [2, 0]])
})

test('수량·평단이 둘 다 미끼 숫자에서 와도 QTY_FROM_DISTRACTOR 는 행당 한 번만 집계된다', () => {
  const t = { name: '삼표시멘트', code: '038500', codeVisible: true, quantity: '1', profitRate: '-27.30', averagePrice: '7,978', distractors: { quantity: ['326,010', '5,800'], averagePrice: ['5,800', '326,010'] } } as GroundTruthRow
  // 거래량을 수량으로, 현재가를 평단으로 오인한 행
  const r = scoreRow(t, pred({ name: '삼표시멘트', code: '038500', quantity: '326,010', profitRate: '-27.30%', averagePrice: '5,800' }), 'code', 1)
  assert.equal(r.tags.filter((tag) => tag === 'QTY_FROM_DISTRACTOR').length, 1)
})
