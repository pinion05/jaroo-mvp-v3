import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildTraderHoldingDetailsBySymbol,
  buildTraderHoldersBySymbol,
  evaluateTraderHolding,
  formatTraderAveragePrice,
  formatTraderBadgeText,
  formatTraderKrw,
  formatTraderQuantity,
  formatTraderSignedKrw,
  formatTraderSignedPercent,
  getTraderHoldingTone,
  resolveHoldingSymbol,
  summarizeTraderHoldingValuations,
  toTraderPositions,
} from './trader-holdings'

const ledger = [
  {
    slug: 'chart-cok',
    displayName: '차트콕',
    positions: [
      { symbol: '000660', name: 'SK하이닉스', quantity: 4, avgPriceKrw: 1000, basisKrw: 4000 },
      { symbol: '005930', name: '삼성전자', quantity: 0 }, // 전량 매도 — 보유로 치지 않는다
    ],
    judgments: [{ rationale: '거래 일지는 홈에 필요 없다' }],
  },
  { slug: 'finance-cok', displayName: '재무콕', positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 2 }] },
  { slug: 'news-cok', positions: 'not-an-array' },
  { slug: '', positions: [{ symbol: 5930, quantity: 3 }] }, // 코드가 문자가 아니면 버린다
]

test('toTraderPositions — 수량이 0보다 큰 종목만, 평단·매입원본은 온전한 숫자일 때만, 나머지 필드는 뺀다', () => {
  const result = toTraderPositions(ledger)
  assert.deepEqual(result, [
    {
      slug: 'chart-cok',
      displayName: '차트콕',
      // 원장은 avgPriceKrw 로 내보내지만 포지션 뷰는 averagePriceKrw 로 정규화한다
      positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 4, averagePriceKrw: 1000, basisKrw: 4000 }],
    },
    {
      slug: 'finance-cok',
      displayName: '재무콕',
      // 옛 스냅샷처럼 평단이 없으면 null
      positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 2, averagePriceKrw: null, basisKrw: null }],
    },
    { slug: 'news-cok', displayName: 'news-cok', positions: [] }, // 표시명이 없으면 slug
    { slug: '', displayName: '', positions: [] },
  ])
  assert.equal('judgments' in result[0], false)
})

test('toTraderPositions — 평단이 문자열·음수·무한대면 null 로 내보낸다', () => {
  const [trader] = toTraderPositions([{
    slug: 'a',
    positions: [
      { symbol: '000001', quantity: 1, avgPriceKrw: '3860' },
      { symbol: '000002', quantity: 1, avgPriceKrw: -5 },
      { symbol: '000003', quantity: 1, avgPriceKrw: Number.POSITIVE_INFINITY },
      { symbol: '000004', quantity: 1, avgPriceKrw: 0 },
    ],
  }])
  assert.deepEqual(
    trader.positions.map((position) => [position.symbol, position.averagePriceKrw]),
    [['000001', null], ['000002', null], ['000003', null], ['000004', 0]],
  )
  // 이미 정규화된 포지션 뷰(averagePriceKrw)를 다시 넣어도 그대로 남는다
  const roundTrip = toTraderPositions([{ slug: 'b', positions: [{ symbol: '000005', quantity: 2, averagePriceKrw: 1234.5, basisKrw: 2469 }] }])
  assert.deepEqual(roundTrip[0].positions, [{ symbol: '000005', name: null, quantity: 2, averagePriceKrw: 1234.5, basisKrw: 2469 }])
})

test('buildTraderHoldersBySymbol — 같은 종목을 여러 트레이더가 보유하면 원장 순서로 쌓인다', () => {
  const holders = buildTraderHoldersBySymbol(toTraderPositions(ledger))
  assert.deepEqual(holders.get('000660'), [
    { slug: 'chart-cok', displayName: '차트콕' },
    { slug: 'finance-cok', displayName: '재무콕' },
  ])
  assert.equal(holders.get('005930'), undefined) // 수량 0
  assert.equal(holders.has('5930'), false)
})

test('buildTraderHoldingDetailsBySymbol — 보유 상세(수량·평단·매입원본)를 원장 순서로, 코드 정규화는 배지 맵과 같다', () => {
  const details = buildTraderHoldingDetailsBySymbol(toTraderPositions(ledger))
  assert.deepEqual(details.get('000660'), [
    { slug: 'chart-cok', displayName: '차트콕', quantity: 4, averagePriceKrw: 1000, basisKrw: 4000 },
    { slug: 'finance-cok', displayName: '재무콕', quantity: 2, averagePriceKrw: null, basisKrw: null },
  ])
  assert.equal(details.get('005930'), undefined)

  const padded = buildTraderHoldingDetailsBySymbol([{ slug: 'a', displayName: 'A', positions: [{ symbol: ' 5930 ', name: null, quantity: 1, averagePriceKrw: 1, basisKrw: 1 }] }])
  assert.deepEqual(padded.get('5930'), [{ slug: 'a', displayName: 'A', quantity: 1, averagePriceKrw: 1, basisKrw: 1 }])
})

test('resolveHoldingSymbol — identifierCode 를 먼저, 없으면 code. 앞뒤 공백·대소문자는 무시한다', () => {
  assert.equal(resolveHoldingSymbol({ code: ' 005930 ' }), '005930')
  assert.equal(resolveHoldingSymbol({ code: '005930', identifierCode: '000660' }), '000660')
  assert.equal(resolveHoldingSymbol({ code: ' aapl ' }), 'AAPL')
  assert.equal(resolveHoldingSymbol({}), '')
})

test('formatTraderBadgeText — 한 명은 이름 + 보유, 여러 명은 첫 이름 + 외 n명, 없으면 null', () => {
  assert.equal(formatTraderBadgeText([{ slug: 'a', displayName: '차트콕' }]), '차트콕 보유')
  assert.equal(
    formatTraderBadgeText([
      { slug: 'a', displayName: '재무콕' },
      { slug: 'b', displayName: '뉴스콕' },
    ]),
    '재무콕 외 1명',
  )
  assert.equal(formatTraderBadgeText([]), null)
})

test('evaluateTraderHolding — 현재가 기준 평가액·평가손익·수익률(평단 대비)', () => {
  const holding = { slug: 'chart-cok', displayName: '차트콕', quantity: 103, averagePriceKrw: 3860, basisKrw: 397580 }
  const valuation = evaluateTraderHolding(holding, 4005)
  assert.ok(valuation)
  assert.equal(valuation.valuationKrw, 4005 * 103)
  assert.equal(valuation.profitKrw, (4005 - 3860) * 103)
  assert.ok(Math.abs(valuation.profitRate - 3.756476683937824) < 1e-9)
  assert.deepEqual(evaluateTraderHolding({ ...holding, averagePriceKrw: 4100 }, 4005), {
    valuationKrw: 4005 * 103,
    profitKrw: -95 * 103,
    profitRate: (4005 / 4100 - 1) * 100,
  })
})

test('evaluateTraderHolding — 현재가·평단·수량이 없거나 0 이하이면 계산하지 않는다', () => {
  const holding = { slug: 'a', displayName: 'A', quantity: 1, averagePriceKrw: 1000, basisKrw: 1000 }
  for (const price of [null, undefined, 0, -1, Number.NaN]) {
    assert.equal(evaluateTraderHolding(holding, price), null, `currentPriceKrw=${String(price)}`)
  }
  assert.equal(evaluateTraderHolding({ ...holding, averagePriceKrw: null }, 1100), null)
  assert.equal(evaluateTraderHolding({ ...holding, averagePriceKrw: 0 }, 1100), null)
  assert.equal(evaluateTraderHolding({ ...holding, quantity: 0 }, 1100), null)
})

test('summarizeTraderHoldingValuations — 전부 평가되면 합계, 하나라도 못 보면 null(부분 합계를 합계라 하지 않는다)', () => {
  const first = { valuationKrw: 100, profitKrw: 10, profitRate: 10 }
  const second = { valuationKrw: 250, profitKrw: -50, profitRate: -20 }
  assert.deepEqual(summarizeTraderHoldingValuations([first, second]), { valuationKrw: 350 })
  assert.deepEqual(summarizeTraderHoldingValuations([first, null]), { valuationKrw: null })
  assert.deepEqual(summarizeTraderHoldingValuations([]), { valuationKrw: null })
})

test('getTraderHoldingTone — 표시되는 소수 둘째 자리 기준으로 판정, 0 은 neutral', () => {
  assert.equal(getTraderHoldingTone(0.01), 'gain')
  assert.equal(getTraderHoldingTone(-0.01), 'loss')
  assert.equal(getTraderHoldingTone(0.004), 'neutral') // '0%' 로 표시된다
  assert.equal(getTraderHoldingTone(-0.004), 'neutral')
  assert.equal(getTraderHoldingTone(0), 'neutral')
})

test('formatTrader* — 원화 정수·평단 소수 둘째 자리·수익률 소수 둘째 자리, 반올림해 0 이면 부호 없이', () => {
  assert.equal(formatTraderKrw(4005 * 103), '412,515원')
  assert.equal(formatTraderKrw(397580.4), '397,580원')
  assert.equal(formatTraderAveragePrice(3860), '3,860원')
  assert.equal(formatTraderAveragePrice(2746.62), '2,746.62원')
  assert.equal(formatTraderQuantity(103), '103주')
  assert.equal(formatTraderSignedKrw(14995), '+14,995원')
  assert.equal(formatTraderSignedKrw(-9785), '−9,785원') // 딥스캔 머리와 같은 U+2212
  assert.equal(formatTraderSignedKrw(0), '0원')
  assert.equal(formatTraderSignedKrw(-0.3), '0원') // 반올림해 0 이면 '−0원' 이 되지 않는다
  assert.equal(formatTraderSignedPercent(3.756476683937824), '+3.76%')
  assert.equal(formatTraderSignedPercent(-2.344), '-2.34%')
  assert.equal(formatTraderSignedPercent(12), '+12%')
  assert.equal(formatTraderSignedPercent(0), '0%')
  assert.equal(formatTraderSignedPercent(-0.001), '0%')
  assert.equal(formatTraderSignedPercent(-0.004), '0%')
  assert.equal(formatTraderSignedPercent(0.006), '+0.01%')
})
