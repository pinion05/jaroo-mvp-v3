import test from 'node:test'
import assert from 'node:assert/strict'

import {
  collectLedgerQuoteSymbols,
  isSameSymbolSet,
  readCachedLedgerQuoteSymbols,
  writeCachedLedgerQuoteSymbols,
} from './ledger-quote-symbols'

function memoryStorage() {
  const map = new Map<string, string>()
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
  }
}

test('collectLedgerQuoteSymbols — 전체 트레이더 보유 종목 합집합을 정렬·중복 제거로 묶는다', () => {
  const symbols = collectLedgerQuoteSymbols([
    { positions: [{ symbol: '005930' }, { symbol: '000660' }] },
    { positions: [{ symbol: '000660' }, { symbol: '  ' }, { symbol: 'AAPL' }] },
    { positions: null },
    {},
  ])
  assert.deepEqual(symbols, ['005930', '000660', 'AAPL'].sort())
  assert.deepEqual(collectLedgerQuoteSymbols([]), [])
})

test('isSameSymbolSet — 순서와 무관하게 같은 집합인지만 본다', () => {
  assert.equal(isSameSymbolSet(['a', 'b'], ['b', 'a']), true)
  assert.equal(isSameSymbolSet(['a'], ['a', 'a', 'b']), false)
  assert.equal(isSameSymbolSet([], []), true)
  assert.equal(isSameSymbolSet(['a'], ['b']), false)
})

test('ledger quote symbols cache — 쓴 목록을 다시 읽고, 없거나 오염된 값은 빈 목록이다', () => {
  const storage = memoryStorage()
  assert.deepEqual(readCachedLedgerQuoteSymbols(storage), [])

  writeCachedLedgerQuoteSymbols(['005930', '000660'], storage)
  assert.deepEqual(readCachedLedgerQuoteSymbols(storage), ['005930', '000660'])

  // 오염: JSON 아님 / 배열 아님 / 형식 안 맞는 항목 혼재
  storage.setItem('jaroo.aiTraderLedger.quoteSymbols.v1', '{nope')
  assert.deepEqual(readCachedLedgerQuoteSymbols(storage), [])
  storage.setItem('jaroo.aiTraderLedger.quoteSymbols.v1', '{"codes":[]}')
  assert.deepEqual(readCachedLedgerQuoteSymbols(storage), [])
  storage.setItem('jaroo.aiTraderLedger.quoteSymbols.v1', JSON.stringify(['005930', 7, '<script>', 'AAPL']))
  assert.deepEqual(readCachedLedgerQuoteSymbols(storage), ['005930', 'AAPL'])
})

test('ledger quote symbols cache — 저장소가 없거나 던져도 조용히 넘어간다', () => {
  assert.deepEqual(readCachedLedgerQuoteSymbols(null), [])
  assert.doesNotThrow(() => writeCachedLedgerQuoteSymbols(['005930'], null))

  const throwing = {
    getItem: () => {
      throw new Error('SecurityError')
    },
    setItem: () => {
      throw new Error('QuotaExceededError')
    },
  }
  assert.deepEqual(readCachedLedgerQuoteSymbols(throwing), [])
  assert.doesNotThrow(() => writeCachedLedgerQuoteSymbols(['005930'], throwing))
})
