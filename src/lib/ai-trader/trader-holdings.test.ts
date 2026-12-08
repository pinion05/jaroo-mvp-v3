import test from 'node:test'
import assert from 'node:assert/strict'

import {
  buildTraderHoldersBySymbol,
  formatTraderBadgeText,
  resolveHoldingSymbol,
  toTraderPositions,
} from './trader-holdings'

const ledger = [
  {
    slug: 'chart-cok',
    displayName: '차트콕',
    positions: [
      { symbol: '000660', name: 'SK하이닉스', quantity: 4 },
      { symbol: '005930', name: '삼성전자', quantity: 0 }, // 전량 매도 — 보유로 치지 않는다
    ],
    judgments: [{ rationale: '거래 일지는 홈에 필요 없다' }],
  },
  { slug: 'finance-cok', displayName: '재무콕', positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 2 }] },
  { slug: 'news-cok', positions: 'not-an-array' },
  { slug: '', positions: [{ symbol: 5930, quantity: 3 }] }, // 코드가 문자가 아니면 버린다
]

test('toTraderPositions — 수량이 0보다 큰 종목만, 거래 일지 등 나머지 필드는 뺀다', () => {
  const result = toTraderPositions(ledger)
  assert.deepEqual(result, [
    { slug: 'chart-cok', displayName: '차트콕', positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 4 }] },
    { slug: 'finance-cok', displayName: '재무콕', positions: [{ symbol: '000660', name: 'SK하이닉스', quantity: 2 }] },
    { slug: 'news-cok', displayName: 'news-cok', positions: [] }, // 표시명이 없으면 slug
    { slug: '', displayName: '', positions: [] },
  ])
  assert.equal('judgments' in result[0], false)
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
