import test from 'node:test'
import assert from 'node:assert/strict'

import {
  APPLIED_HOME_PORTFOLIO_STORAGE_KEY,
  DEEPSCAN_TARGET_STORAGE_KEY,
  buildAppliedHomePortfolioRowsFromPortfolioItems,
  buildHomeHoldingsFromOcrRows,
  buildHomeHoldingsFromPortfolioItems,
  buildHomeMarketScore,
  buildPortfolioItemsFromAppliedHomePortfolioRows,
  homeHoldings,
  persistAppliedHomePortfolio,
  persistDeepScanTarget,
  readAppliedHomePortfolio,
  resolveDeepScanTargetServerSnapshot,
  resolveDeepScanTargetSession,
} from './jaroo-home-data'

function installWindowMock() {
  const storage = new Map<string, string>()

  const windowMock = {
    sessionStorage: {
      getItem(key: string) {
        return storage.has(key) ? storage.get(key) ?? null : null
      },
      setItem(key: string, value: string) {
        storage.set(key, value)
      },
      removeItem(key: string) {
        storage.delete(key)
      },
      clear() {
        storage.clear()
      },
    },
    dispatchEvent() {
      return true
    },
  }

  const originalWindow = globalThis.window
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    writable: true,
    value: windowMock,
  })

  return () => {
    if (typeof originalWindow === 'undefined') {
      // @ts-expect-error test cleanup for missing browser globals
      delete globalThis.window
      return
    }

    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      writable: true,
      value: originalWindow,
    })
  }
}

test('applied home portfolio handoff는 OCR evaluationAmount/profitRate를 보존해 홈 실데이터로 표시한다', () => {
  const restoreWindow = installWindowMock()

  try {
    const ocrRow = {
      name: '마이크로소프트',
      quantity: '3주',
      profitRate: '+18.4%',
      evaluationAmount: '$3,450.00',
      averagePrice: '$972.11',
      resolvedName: 'Microsoft Corporation',
      resolvedTicker: 'MSFT',
      resolvedCode: 'US5949181045',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
    } as Parameters<typeof persistAppliedHomePortfolio>[0]['rows'][number] & {
      profitRate: string
      evaluationAmount: string
    }

    const persisted = persistAppliedHomePortfolio({
      broker: '테스트증권',
      rows: [ocrRow],
    })

    assert.equal(persisted, true)

    const rawSession = window.sessionStorage.getItem(APPLIED_HOME_PORTFOLIO_STORAGE_KEY)
    const parsedSession = rawSession ? JSON.parse(rawSession) : null
    const persistedRow = parsedSession?.rows?.[0] as Record<string, unknown> | undefined
    const session = readAppliedHomePortfolio()
    const [holding] = buildHomeHoldingsFromOcrRows(session?.rows ?? [])

    assert.equal(persistedRow?.evaluationAmount, '$3,450.00')
    assert.equal(persistedRow?.profitRate, '+18.4%')
    assert.equal(session?.rows[0]?.averagePrice, '$972.11')
    assert.equal(session?.rows[0]?.evaluationAmount, '$3,450.00')
    assert.equal(session?.rows[0]?.profitRate, '+18.4%')
    assert.equal(holding?.averagePrice, '$972.11')
    assert.equal(holding?.evaluationAmount, '$3,450')
    assert.equal(holding?.change, '+18.4%')
    assert.equal(holding?.pnl, '+$533.67')
    assert.equal(holding?.metaLine, '티커 MSFT · 종목코드 US5949181045 · 평단 $972.11 · 평가금액 $3,450 · 현재가 $1,150')
    assert.equal(holding?.metrics.some((metric) => metric.label === '수익률' && metric.value === '+18.4%'), true)
    assert.equal(holding?.metrics.some((metric) => metric.label === '평가 금액' && metric.value === '$3,450'), true)
  } finally {
    restoreWindow()
  }
})

test('persistAppliedHomePortfolio는 averagePrice가 비어 있어도 OCR profit/evaluation을 홈에 표시한다', () => {
  const restoreWindow = installWindowMock()

  try {
    const ocrRow = {
      name: '삼성전자',
      quantity: '10주',
      averagePrice: '   ',
      profitRate: '-23.4%',
      evaluationAmount: '766,000원',
      resolvedName: '삼성전자',
      resolvedCode: '005930',
      resolvedMarket: 'KOSPI',
      resolvedMarketTone: 'kospi',
      resolvedKind: 'stock',
    } as Parameters<typeof persistAppliedHomePortfolio>[0]['rows'][number] & {
      profitRate: string
      evaluationAmount: string
    }

    const persisted = persistAppliedHomePortfolio({
      broker: '테스트증권',
      rows: [ocrRow],
    })

    assert.equal(persisted, true)

    const rawSession = window.sessionStorage.getItem(APPLIED_HOME_PORTFOLIO_STORAGE_KEY)
    const parsedSession = rawSession ? JSON.parse(rawSession) : null
    const persistedRow = parsedSession?.rows?.[0] as Record<string, unknown> | undefined
    const session = readAppliedHomePortfolio()
    const [holding] = buildHomeHoldingsFromOcrRows(session?.rows ?? [])

    assert.equal(persistedRow?.evaluationAmount, '766,000원')
    assert.equal(persistedRow?.profitRate, '-23.4%')
    assert.equal(persistedRow?.averagePrice, '')
    assert.equal(session?.rows[0]?.averagePrice, '')
    assert.equal(holding?.averagePrice, '-')
    assert.equal(holding?.evaluationAmount, '766,000원')
    assert.equal(holding?.change, '-23.4%')
    assert.equal(holding?.pnl, '-')
    assert.equal(holding?.centerScore, '-23.4%')
    assert.equal(holding?.metaLine, '종목코드 005930 · 평단 - · 평가금액 766,000원 · 현재가 76,600원')
    assert.deepEqual(holding?.metrics, [
      { label: '보유 수량', value: '10주', tone: 'neutral' },
      { label: '수익률', value: '-23.4%', tone: 'danger' },
      { label: '평가 금액', value: '766,000원', tone: 'neutral' },
      { label: '현재가', value: '76,600원', tone: 'neutral' },
    ])
  } finally {
    restoreWindow()
  }
})

test('readAppliedHomePortfolio는 raw storage OCR profit/evaluation을 유지하되 평단은 재계산하지 않는다', () => {
  const restoreWindow = installWindowMock()

  try {
    window.sessionStorage.setItem(
      APPLIED_HOME_PORTFOLIO_STORAGE_KEY,
      JSON.stringify({
        broker: '테스트증권',
        rows: [{
          name: '삼성전자',
          quantity: '10주',
          averagePrice: ' ',
          profitRate: '-23.4%',
          evaluationAmount: '766,000원',
          resolvedCode: '005930',
          resolvedMarket: 'KOSPI',
          resolvedMarketTone: 'kospi',
          resolvedKind: 'stock',
        }],
      }),
    )

    const session = readAppliedHomePortfolio()
    const [holding] = buildHomeHoldingsFromOcrRows(session?.rows ?? [])

    assert.equal(session?.rows[0]?.averagePrice, '')
    assert.equal(session?.rows[0]?.evaluationAmount, '766,000원')
    assert.equal(session?.rows[0]?.profitRate, '-23.4%')
    assert.equal(holding?.averagePrice, '-')
    assert.equal(holding?.change, '-23.4%')
    assert.equal(holding?.pnl, '-')
    assert.equal(holding?.metaLine, '종목코드 005930 · 평단 - · 평가금액 766,000원 · 현재가 76,600원')
  } finally {
    restoreWindow()
  }
})

test('home holdings builder는 applied row의 OCR evaluation/profit를 실데이터 fallback으로 사용한다', () => {
  const leakedAppliedRow = {
    name: '삼성전자',
    quantity: '10주',
    averagePrice: '80,000원',
    resolvedName: '삼성전자',
    resolvedCode: '005930',
    resolvedMarket: 'KOSPI',
    resolvedMarketTone: 'kospi',
    resolvedKind: 'stock',
    evaluationAmount: '999,999원',
    profitRate: '+24.9%',
  } as Parameters<typeof buildHomeHoldingsFromOcrRows>[0][number] & {
    evaluationAmount: string
    profitRate: string
  }

  const [holding] = buildHomeHoldingsFromOcrRows([leakedAppliedRow])

  assert.equal(holding?.averagePrice, '80,000원')
  assert.equal(holding?.evaluationAmount, '999,999원')
  assert.equal(holding?.change, '+24.9%')
  assert.equal(holding?.pnl, '+199,999원')
  assert.equal(holding?.centerScore, '+24.9%')
  assert.equal(holding?.heatmapChange, undefined)
  assert.equal(holding?.metaLine, '종목코드 005930 · 평단 80,000원 · 평가금액 999,999원 · 현재가 100,000원')
  assert.deepEqual(holding?.metrics, [
    { label: '보유 수량', value: '10주', tone: 'neutral' },
    { label: '수익률', value: '+24.9%', tone: 'positive' },
    { label: '평가 금액', value: '999,999원', tone: 'neutral' },
    { label: '현재가', value: '100,000원', tone: 'neutral' },
  ])
})

test('home holdings builder preserves portfolio-store live quote fields on remount', () => {
  const [holding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: '삼성전자',
      code: '005930',
      market: 'KOSPI',
      marketTone: 'kospi',
      kind: 'stock',
      quantity: 10,
      averagePrice: 80000,
      averagePriceCurrency: 'KRW',
      currentPrice: 85200,
      currentPriceCurrency: 'KRW',
      currentProfitRate: 6.5,
      evaluationAmount: undefined,
      identifierLabel: '005930',
    },
  ])

  assert.equal(holding?.averagePrice, '80,000원')
  assert.equal(holding?.evaluationAmount, '852,000원')
  assert.equal(holding?.change, '+6.5%')
  assert.equal(holding?.pnl, '+52,000원')
  assert.equal(holding?.badge, '수익 중')
  assert.match(holding?.metaLine ?? '', /현재가 85,200원/)
  assert.deepEqual(holding?.metrics, [
    { label: '보유 수량', value: '10주', tone: 'neutral' },
    { label: '수익률', value: '+6.5%', tone: 'positive' },
    { label: '평가 금액', value: '852,000원', tone: 'neutral' },
    { label: '현재가', value: '85,200원', tone: 'neutral' },
  ])
})

test('home holdings builder preserves fractional US share quantities', () => {
  const holdings = buildHomeHoldingsFromPortfolioItems([
    {
      name: 'Cloudflare, Inc.',
      ticker: 'NET',
      market: 'US',
      marketTone: 'nasdaq',
      kind: 'stock',
      quantity: 0.5,
      averagePrice: 281953.9823,
      averagePriceCurrency: 'KRW',
      currentPrice: 236.13,
      currentPriceCurrency: 'USD',
      currentProfitRate: 27.5,
      evaluationAmount: 140976.99115,
      identifierLabel: 'NET',
    },
    {
      name: 'Arista Networks, Inc.',
      ticker: 'ANET',
      market: 'US',
      marketTone: 'nasdaq',
      kind: 'stock',
      quantity: 0.320765,
      averagePrice: 125281.1449,
      averagePriceCurrency: 'KRW',
      currentPrice: 152.16,
      currentPriceCurrency: 'USD',
      currentProfitRate: 55,
      evaluationAmount: 40137,
      identifierLabel: 'ANET',
    },
    {
      name: 'BERKSHIRE HATHAWAY INC',
      ticker: 'BRK-A',
      market: 'US',
      marketTone: 'nasdaq',
      kind: 'stock',
      quantity: 0.000005,
      averagePrice: 993726937.2694,
      averagePriceCurrency: 'KRW',
      currentPrice: 729862,
      currentPriceCurrency: 'USD',
      currentProfitRate: 8.4,
      evaluationAmount: 4968.6347,
      identifierLabel: 'BRK-A',
    },
  ])

  assert.equal(holdings[0]?.shares, '0.5주')
  assert.equal(holdings[1]?.shares, '0.320765주')
  assert.equal(holdings[2]?.shares, '0.000005주')
})

test('persistDeepScanTarget keeps fractional share quantities for reload handoff', () => {
  const restoreWindow = installWindowMock()

  try {
    const [holding] = buildHomeHoldingsFromPortfolioItems([
      {
        name: 'Cloudflare, Inc.',
        ticker: 'NET',
        market: 'US',
        marketTone: 'nasdaq',
        kind: 'stock',
        quantity: 0.5,
        averagePrice: 281953.9823,
        averagePriceCurrency: 'KRW',
        currentPrice: 236.13,
        currentPriceCurrency: 'USD',
        currentProfitRate: 27.5,
        evaluationAmount: 140976.99115,
        identifierLabel: 'NET',
      },
    ])

    assert.ok(holding)
    assert.equal(persistDeepScanTarget(holding), true)

    const session = resolveDeepScanTargetSession()

    assert.equal(session.holding.shares, '0.5주')
    assert.equal(session.viewModel.holding.shares, '0.5주')
  } finally {
    restoreWindow()
  }
})

test('resolveDeepScanTargetSession repairs stale rounded target shares from applied portfolio', () => {
  const restoreWindow = installWindowMock()

  try {
    const [staleHolding] = buildHomeHoldingsFromPortfolioItems([
      {
        name: 'Cloudflare, Inc.',
        ticker: 'NET',
        market: 'US',
        marketTone: 'nasdaq',
        kind: 'stock',
        quantity: 1,
        averagePrice: 281953.9823,
        averagePriceCurrency: 'KRW',
        currentPrice: 236.13,
        currentPriceCurrency: 'USD',
        currentProfitRate: 27.5,
        evaluationAmount: 140976.99115,
        identifierLabel: 'NET',
      },
    ])

    const staleSession = {
      holding: staleHolding,
      viewModel: { holding: staleHolding },
      selectedAt: '2026-06-10T00:00:00.000Z',
    }
    window.sessionStorage.setItem(DEEPSCAN_TARGET_STORAGE_KEY, JSON.stringify(staleSession))
    window.sessionStorage.setItem(APPLIED_HOME_PORTFOLIO_STORAGE_KEY, JSON.stringify({
      broker: 'OCR 적용 포트폴리오',
      rows: [
        {
          name: 'Cloudflare, Inc.',
          quantity: '0.5주',
          profitRate: '+18,367 (13.0%)',
          evaluationAmount: '159,304원',
          averagePrice: '281,953.9823',
          averagePriceCurrency: 'KRW',
          ticker: 'NET',
          resolvedName: 'Cloudflare, Inc.',
          resolvedTicker: 'NET',
          resolvedMarket: 'US',
          resolvedMarketTone: 'nasdaq',
          resolvedKind: 'stock',
        },
      ],
    }))

    const session = resolveDeepScanTargetSession()

    assert.equal(session.holding.shares, '0.5주')
    assert.equal(session.holding.metrics.find((metric) => metric.label === '보유 수량')?.value, '0.5주')
    assert.equal(session.selectedAt, '2026-06-10T00:00:00.000Z')
  } finally {
    restoreWindow()
  }
})

test('home holdings builder converts KRW cost basis before calculating US live quote pnl on remount', () => {
  const [holding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: 'Tesla, Inc.',
      ticker: 'TSLA',
      market: 'NASDAQ',
      marketTone: 'nasdaq',
      kind: 'stock',
      quantity: 10,
      averagePrice: 140000,
      averagePriceCurrency: 'KRW',
      currentPrice: 120,
      currentPriceCurrency: 'USD',
      currentProfitRate: 20,
      usdKrwRate: 1400,
      evaluationAmount: 1_400_000,
      identifierLabel: 'TSLA',
    },
  ])

  assert.equal(holding?.averagePrice, '140,000원')
  assert.equal(holding?.evaluationAmount, '$1,200')
  assert.equal(holding?.change, '+20.0%')
  assert.equal(holding?.pnl, '+$200.00')
  assert.equal(holding?.badge, '수익 중')
  assert.match(holding?.metaLine ?? '', /현재가 \$120/)
})

test('home holdings builder derives US live quote pnl from current profit rate when FX is unavailable on remount', () => {
  const [holding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: 'KKR & Co. Inc.',
      ticker: 'KKR',
      market: 'NYSE',
      marketTone: 'nasdaq',
      kind: 'stock',
      quantity: 2,
      averagePrice: 131834.7717,
      averagePriceCurrency: 'KRW',
      currentPrice: 95.84,
      currentPriceCurrency: 'USD',
      currentProfitRate: 10.7,
      evaluationAmount: 263669.5434,
      identifierLabel: 'KKR',
    },
  ])

  assert.equal(holding?.evaluationAmount, '$191.68')
  assert.equal(holding?.change, '+10.7%')
  assert.match(holding?.pnl ?? '', /^\+\$18\./)
  assert.doesNotMatch(holding?.pnl ?? '', /263/)
})

test('applied home portfolio rows can rehydrate the in-memory portfolio store shape', () => {
  const restoredItems = buildPortfolioItemsFromAppliedHomePortfolioRows([
    {
      name: '마이크로소프트',
      quantity: '3주',
      profitRate: '+18.3%',
      evaluationAmount: '$3,450.33',
      averagePrice: '$972.11',
      averagePriceCurrency: 'USD',
      resolvedName: 'Microsoft Corporation',
      resolvedTicker: 'MSFT',
      resolvedCode: 'US5949181045',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
      currentPrice: 1150,
      currentPriceCurrency: 'USD',
      currentProfitRate: 18.3,
    },
  ])

  assert.deepEqual(restoredItems, [
    {
      code: 'US5949181045',
      ticker: 'MSFT',
      market: 'NASDAQ',
      marketTone: 'nasdaq',
      kind: 'stock',
      name: 'Microsoft Corporation',
      quantity: 3,
      averagePrice: 972.11,
      averagePriceCurrency: 'USD',
      currentPrice: 1150,
      currentPriceCurrency: 'USD',
      currentProfitRate: 18.3,
      snapshotProfitRate: 18.3,
      evaluationAmount: 3450.33,
      identifierLabel: 'MSFT · US5949181045',
    },
  ])
})

test('portfolio items can be persisted again after removing one holding', () => {
  const persistedRows = buildAppliedHomePortfolioRowsFromPortfolioItems([
    {
      name: '삼성전자',
      code: '005930',
      market: 'KOSPI',
      marketTone: 'kospi',
      kind: 'stock',
      quantity: 10,
      averagePrice: 70000,
      averagePriceCurrency: 'KRW',
      currentPrice: 73500,
      currentPriceCurrency: 'KRW',
      currentProfitRate: 5,
      evaluationAmount: 735000,
    },
  ])

  assert.equal(persistedRows.length, 1)
  assert.equal(persistedRows[0]?.name, '삼성전자')
  assert.equal(persistedRows[0]?.quantity, '10주')
  assert.equal(persistedRows[0]?.averagePrice, '70,000원')
  assert.equal(persistedRows[0]?.currentPrice, 73500)
  assert.deepEqual(buildAppliedHomePortfolioRowsFromPortfolioItems([]), [])
})

test('applied home portfolio handoff는 미국 종목 OCR 평단의 KRW 통화 맥락을 보존한다', () => {
  const restoreWindow = installWindowMock()

  try {
    const ocrRow = {
      name: '페이팔',
      quantity: '46.934557주',
      profitRate: '-15.5%',
      evaluationAmount: '3,156,013원',
      averagePrice: '79,577.3278',
      resolvedName: 'PayPal Holdings, Inc.',
      resolvedTicker: 'PYPL',
      resolvedCode: 'US70450Y1038',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
    } as Parameters<typeof persistAppliedHomePortfolio>[0]['rows'][number] & {
      profitRate: string
      evaluationAmount: string
    }

    const persisted = persistAppliedHomePortfolio({
      broker: '테스트증권',
      rows: [ocrRow],
    })

    assert.equal(persisted, true)

    const session = readAppliedHomePortfolio()
    const [holding] = buildHomeHoldingsFromOcrRows(session?.rows ?? [])

    assert.equal(session?.rows[0]?.averagePriceCurrency, 'KRW')
    assert.equal(holding?.averagePriceCurrency, 'KRW')
    assert.equal(holding?.averagePrice, '79,577원')
    assert.equal(holding?.evaluationAmount, '3,156,013원')
    assert.equal(holding?.change, '-15.5%')
    assert.equal(holding?.badge, '손실 중')
    assert.equal(holding?.badgeTone, 'red')
    assert.equal(holding?.metaLine, '티커 PYPL · 종목코드 US70450Y1038 · 평단 79,577원 · 평가금액 3,156,013원 · 현재가 67,243원')
  } finally {
    restoreWindow()
  }
})

test('applied home portfolio handoff는 미국 종목의 명시되지 않은 달러 평단을 원화 평가금액만으로 KRW 처리하지 않는다', () => {
  const restoreWindow = installWindowMock()

  try {
    const ocrRow = {
      name: '테슬라',
      quantity: '10주',
      profitRate: '+20.0%',
      evaluationAmount: '4,200,000원',
      averagePrice: '300.50',
      resolvedName: 'Tesla, Inc.',
      resolvedTicker: 'TSLA',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
    } as Parameters<typeof persistAppliedHomePortfolio>[0]['rows'][number] & {
      profitRate: string
      evaluationAmount: string
    }

    const persisted = persistAppliedHomePortfolio({
      broker: '테스트증권',
      rows: [ocrRow],
    })

    assert.equal(persisted, true)

    const session = readAppliedHomePortfolio()
    const [portfolioItem] = buildPortfolioItemsFromAppliedHomePortfolioRows(session?.rows ?? [])
    const [holding] = buildHomeHoldingsFromOcrRows(session?.rows ?? [])

    assert.equal(session?.rows[0]?.averagePriceCurrency, undefined)
    assert.equal(portfolioItem?.averagePriceCurrency, undefined)
    assert.equal(holding?.averagePriceCurrency, undefined)
    assert.equal(holding?.averagePrice, '300.5')
  } finally {
    restoreWindow()
  }
})

test('deepscan server snapshot helper는 storage가 있어도 placeholder를 유지하고 client snapshot은 session target을 읽는다', () => {
  const restoreWindow = installWindowMock()

  try {
    const persisted = persistDeepScanTarget(homeHoldings[0])

    assert.equal(persisted, true)

    const serverSnapshot = resolveDeepScanTargetServerSnapshot()
    const clientSnapshot = resolveDeepScanTargetSession()

    assert.equal(serverSnapshot.holding.name, '종목 미선택')
    assert.equal(serverSnapshot.viewModel.holding.name, '종목 미선택')
    assert.equal(clientSnapshot.holding.name, homeHoldings[0].name)
    assert.equal(clientSnapshot.viewModel.holding.name, homeHoldings[0].name)
  } finally {
    restoreWindow()
  }
})

test('deepscan client snapshot은 explicit target이 없으면 applied home portfolio의 기본 종목으로 fallback한다', () => {
  const restoreWindow = installWindowMock()

  try {
    const persisted = persistAppliedHomePortfolio({
      broker: '테스트증권',
      rows: [
        {
          name: '삼성전자',
          quantity: '10주',
          profitRate: '+5%',
          evaluationAmount: '800,000원',
          averagePrice: '80,000원',
          resolvedName: '삼성전자',
          resolvedCode: '005930',
          resolvedMarket: 'KOSPI',
          resolvedMarketTone: 'kospi',
          resolvedKind: 'stock',
        },
      ],
    })

    assert.equal(persisted, true)

    const snapshot = resolveDeepScanTargetSession()

    assert.equal(snapshot.holding.name, '삼성전자')
    assert.equal(snapshot.holding.code, '005930')
    assert.equal(snapshot.viewModel.holding.name, '삼성전자')
  } finally {
    restoreWindow()
  }
})

test('home holdings builder maps manual KR/US market selections to home market tones', () => {
  const [krHolding, usHolding] = buildHomeHoldingsFromOcrRows([
    {
      name: '삼성전자',
      quantity: '10주',
      profitRate: '+5%',
      evaluationAmount: '800,000원',
      averagePrice: '80,000원',
      resolvedName: '삼성전자',
      resolvedCode: '005930',
      resolvedMarket: 'KR',
      resolvedKind: 'stock',
    },
    {
      name: '팔란티어',
      quantity: '3주',
      profitRate: '+6.5%',
      evaluationAmount: '$285.00',
      averagePrice: '$95.00',
      resolvedName: 'Palantir Technologies Inc.',
      resolvedTicker: 'PLTR',
      resolvedMarket: 'US',
      resolvedKind: 'stock',
    },
  ])

  assert.equal(krHolding?.market, 'KR')
  assert.equal(krHolding?.marketTone, 'kospi')
  assert.equal(usHolding?.market, 'US')
  assert.equal(usHolding?.marketTone, 'nasdaq')
})

test('ETF and ETN home actions route to /etf, stocks keep /deepscan', () => {
  const [etfHolding, etnHolding, stockHolding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: 'KODEX 200',
      code: '069500',
      market: 'ETF',
      marketTone: 'etf',
      kind: 'etf',
      quantity: 100,
      averagePrice: 101400,
      averagePriceCurrency: 'KRW',
    },
    {
      name: '삼성 인버스 코스피 200 선물 ETN',
      code: '530092',
      market: 'ETN',
      marketTone: 'etf',
      kind: 'etf',
      quantity: 10,
      averagePrice: 12000,
      averagePriceCurrency: 'KRW',
    },
    {
      name: '삼성전자',
      code: '005930',
      market: 'KOSPI',
      marketTone: 'kospi',
      kind: 'stock',
      quantity: 10,
      averagePrice: 60000,
      averagePriceCurrency: 'KRW',
    },
  ])

  assert.equal(etfHolding?.actionLabel, 'ETF 분석')
  assert.equal(etfHolding?.actionHref, '/etf')
  assert.equal(etnHolding?.actionLabel, 'ETF 분석')
  assert.equal(etnHolding?.actionHref, '/etf')
  // 게스트 픽스처 ETF 카드(KODEX 200)도 같은 액션으로 /etf에 들어간다
  assert.equal(homeHoldings.find((holding) => holding.market === 'ETF')?.actionHref, '/etf')
  assert.equal(stockHolding?.actionHref, '/deepscan')
  assert.equal(stockHolding?.actionLabel, '딥스캔 분석')
  assert.equal(stockHolding?.actionSubLabel, '세 팀이 분석해요')
})

test('home market score uses market indicators instead of portfolio PnL heuristics', () => {
  const [holding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: '삼성전자',
      code: '005930',
      market: 'KOSPI',
      marketTone: 'kospi',
      kind: 'stock',
      quantity: 10,
      averagePrice: 80000,
      averagePriceCurrency: 'KRW',
      currentPrice: 85200,
      currentPriceCurrency: 'KRW',
      currentProfitRate: 6.5,
      evaluationAmount: undefined,
      identifierLabel: '005930',
    },
  ])

  const marketScore = buildHomeMarketScore([holding], {
    marketSignalStatus: 'success',
    marketSignals: {
      usdKrw: { rate: 1476.45, changePercent: 0.26, timestamp: '2026-04-29T04:50:00.000Z' },
      indicators: {
        usVix: { value: 18.5, changePercent: -1.2, asOf: '04/29' },
        vkospi: { value: 17.1, changePercent: -0.4, asOf: '15:30 장마감' },
        adr: {
          kospi: { value: 102, change: 1.2, asOf: '2026-04-29' },
          kosdaq: { value: 88, change: -0.8, asOf: '2026-04-29' },
        },
      },
    },
  })

  assert.equal(marketScore.status, 'ready')
  assert.match(marketScore.score, /^\d+$/)
  assert.equal(marketScore.label, '중립')
  assert.equal(marketScore.sourceLabel, '출처: US VIX + VKOSPI + ADR + USD/KRW')
  assert.equal(marketScore.updatedLabel, '방금 갱신')
  assert.match(marketScore.description, /VIX 18.5/)
  assert.match(marketScore.description, /환율 1,476원/)
  assert.deepEqual(marketScore.details, [
    { label: 'US VIX', value: '18.5', meta: '-1.20%' },
    { label: 'VKOSPI', value: '17.1', meta: '-0.40%' },
    { label: 'KOSPI ADR', value: '102.00', meta: '+1.20' },
    { label: 'KOSDAQ ADR', value: '88.00', meta: '-0.80' },
    { label: 'USD/KRW', value: '1,476원', meta: '+0.26%' },
  ])
})



test('home market score renders partial OCI indicators when VKOSPI source is blocked', () => {
  const marketScore = buildHomeMarketScore(homeHoldings, {
    marketSignalStatus: 'success',
    marketSignals: {
      usdKrw: { rate: 1476.45, changePercent: 0.26, timestamp: '2026-04-29T04:50:00.000Z' },
      indicators: {
        usVix: { value: 18.5, changePercent: -1.2, asOf: '04/29' },
        vkospi: null,
        adr: {
          kospi: { value: 102, change: 1.2, asOf: '2026-04-29' },
          kosdaq: { value: 88, change: -0.8, asOf: '2026-04-29' },
        },
      },
    },
  })

  assert.equal(marketScore.status, 'ready')
  assert.equal(marketScore.sourceLabel, '출처: US VIX + ADR + USD/KRW')
  assert.match(marketScore.description, /일부 시장지표/)
  assert.match(marketScore.description, /VKOSPI는 원천 차단으로 제외/)
  assert.equal(marketScore.details.some((detail) => detail.label === 'VKOSPI'), false)
})

test('DB 재접속과 DeepScan session이 촬영 당시 수익률을 live 수익률과 별도로 보존한다', () => {
  const restoreWindow = installWindowMock()

  try {
    const [item] = buildPortfolioItemsFromAppliedHomePortfolioRows([
      {
        name: 'SOOP',
        quantity: '3주',
        profitRate: '',
        evaluationAmount: '181,137원',
        averagePrice: '64,800원',
        resolvedName: 'SOOP',
        resolvedCode: '067160',
        resolvedMarket: 'KOSDAQ',
        resolvedMarketTone: 'kosdaq',
        resolvedKind: 'stock',
      },
    ])

    assert.ok(item)
    assert.equal(Number(item.snapshotProfitRate?.toFixed(1)), -6.8)

    const [holding] = buildHomeHoldingsFromPortfolioItems([
      {
        ...item,
        currentPrice: 47100,
        currentPriceCurrency: 'KRW',
        currentProfitRate: -27.3,
      },
    ])

    assert.ok(holding)
    assert.equal(Number(holding.snapshotProfitRate?.toFixed(1)), -6.8)
    assert.equal(holding.change, '-27.3%')
    assert.equal(persistDeepScanTarget(holding), true)

    const session = resolveDeepScanTargetSession()
    assert.equal(Number(session.holding.snapshotProfitRate?.toFixed(1)), -6.8)
    assert.equal(session.holding.change, '-27.3%')
  } finally {
    restoreWindow()
  }
})

test('통화를 증명할 수 없는 미국 DB 행은 촬영 수익률을 잘못 역산하지 않는다', () => {
  const [ambiguousItem] = buildPortfolioItemsFromAppliedHomePortfolioRows([
    {
      name: '미국 종목',
      quantity: '10주',
      profitRate: '',
      evaluationAmount: '1811370',
      averagePrice: '195',
      averagePriceCurrency: 'USD',
      resolvedName: 'US Stock',
      resolvedTicker: 'TEST',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
    },
  ])
  const [explicitItem] = buildPortfolioItemsFromAppliedHomePortfolioRows([
    {
      name: '미국 종목',
      quantity: '10주',
      profitRate: '-6.8%',
      evaluationAmount: '1,811,370원',
      averagePrice: '$195',
      averagePriceCurrency: 'USD',
      resolvedName: 'US Stock',
      resolvedTicker: 'TEST',
      resolvedMarket: 'NASDAQ',
      resolvedMarketTone: 'nasdaq',
      resolvedKind: 'stock',
    },
  ])

  assert.equal(ambiguousItem?.snapshotProfitRate, undefined)
  assert.equal(explicitItem?.snapshotProfitRate, -6.8)

  const [ambiguousHolding] = buildHomeHoldingsFromPortfolioItems([
    {
      ...ambiguousItem,
      currentPrice: 150,
      currentPriceCurrency: 'USD',
      currentProfitRate: -23.1,
    },
  ])
  assert.equal(ambiguousHolding?.snapshotProfitRate, undefined)
})

test('home market score has loading, missing, and error fallback states', () => {
  const loadingScore = buildHomeMarketScore(homeHoldings, { marketSignalStatus: 'loading' })
  const missingScore = buildHomeMarketScore([], { marketSignalStatus: 'idle' })
  const errorScore = buildHomeMarketScore(homeHoldings, { marketSignalStatus: 'error' })

  assert.deepEqual(
    {
      score: loadingScore.score,
      status: loadingScore.status,
      label: loadingScore.label,
      updatedLabel: loadingScore.updatedLabel,
    },
    { score: '-', status: 'loading', label: '계산 중', updatedLabel: '불러오는 중' },
  )
  assert.equal(missingScore.status, 'fallback')
  assert.equal(missingScore.sourceLabel, '출처: 시장지표 필요')
  assert.equal(errorScore.status, 'error')
  assert.equal(errorScore.label, '대체')
  assert.equal(errorScore.tone, 'red')
  assert.match(errorScore.description, /시장지표를 불러오지 못해/)
})

// ── kind 'etn' 전파(유니버스 ETN 전종의 웹 측 앵커) ──

test('inferHoldingKind는 ETN 이름을 etf보다 먼저 etn으로 분류한다 — sol 오분류 방어', () => {
  const items = buildPortfolioItemsFromAppliedHomePortfolioRows([
    // 실측 오분류 2건 중 1건: ETF 정규식 'sol'에 걸리는 ETN 이름
    { name: '하나 Solactive US Tech Top 10 ETN(H)', quantity: '10주', profitRate: '+1.0%', evaluationAmount: '1,000,000원', averagePrice: '100,000원' },
    { name: '삼성 인버스 코스피 200 선물 ETN', quantity: '10주', profitRate: '+1.0%', evaluationAmount: '1,000,000원', averagePrice: '100,000원' },
    { name: 'KODEX 200', quantity: '10주', profitRate: '+1.0%', evaluationAmount: '1,000,000원', averagePrice: '100,000원' },
    { name: '삼성전자', quantity: '10주', profitRate: '+1.0%', evaluationAmount: '1,000,000원', averagePrice: '100,000원' },
  ])

  assert.equal(items[0]?.kind, 'etn')
  assert.equal(items[1]?.kind, 'etn')
  assert.equal(items[2]?.kind, 'etf')
  assert.equal(items[3]?.kind, 'stock')
})

test('sanitize 왕복 경로는 resolvedKind etn을 보존하고 marketTone etf와 합산된다', () => {
  const [item] = buildPortfolioItemsFromAppliedHomePortfolioRows([
    {
      name: '삼성 인버스 코스피 200 선물 ETN',
      quantity: '10주',
      profitRate: '+15.8%',
      evaluationAmount: '34,750원',
      averagePrice: '3,000원',
      resolvedCode: '530092',
      resolvedMarket: 'KOSPI',
      resolvedMarketTone: 'etf',
      resolvedKind: 'etn',
    },
  ])

  // kind 보존(848 sanitize 화이트리스트) + tone 정합(1029 병기)
  assert.equal(item?.kind, 'etn')
  assert.equal(item?.marketTone, 'etf')

  // 포트폴리오 아이템 → applied row 왕복도 etn을 유지한다
  const [roundTripRow] = buildAppliedHomePortfolioRowsFromPortfolioItems([item!])
  assert.equal(roundTripRow?.resolvedKind, 'etn')
})

test('미해결 market 폴백은 kind etn 행에 ETN 라벨을 붙인다(OCR 대신)', () => {
  // 홈 카드 빌드(buildHomeHoldingsFromOcrRows의 market 폴백) — 포트폴리오 아이템의
  // market은 resolvedMarket 원본만 실으므로 ETN 라벨 폴백은 홀딩 파이프라인에서 주장.
  const [holding] = buildHomeHoldingsFromOcrRows([
    { name: '삼성 인버스 코스피 200 선물 ETN', quantity: '10주', profitRate: '+1.0%', evaluationAmount: '34,750원', averagePrice: '3,000원' },
  ])

  assert.equal(holding?.market, 'ETN')
  assert.equal(holding?.marketTone, 'etf')
  assert.equal(holding?.kind, 'etn')
})

test('홈 카드 파이프라인은 ETN 보유에 전용 의견 문구를 내리고 /deepscan으로 라우팅한다', () => {
  const [holding] = buildHomeHoldingsFromPortfolioItems([
    {
      name: '삼성 인버스 코스피 200 선물 ETN',
      code: '530092',
      market: 'ETN',
      marketTone: 'etf',
      kind: 'etn',
      quantity: 10,
      averagePrice: 3000,
    },
  ])

  // buildOpinionText('etn' 전용 분기) — 비익스포트라 파이프라인 결과로 간접 주장
  assert.match(holding?.opinionText ?? '', /ETN을 OCR에서 읽어/)
  assert.doesNotMatch(holding?.opinionText ?? '', /ETF를 OCR에서 읽어/)
  // 카드 빌드는 ETN을 else(stock) 분기로 둔다 — /deepscan 라우팅 보장
  assert.equal(holding?.kind, 'etn')
  assert.equal(holding?.actionHref, '/deepscan')
  assert.equal(holding?.actionLabel, '딥스캔 분석')
})

test('유니버스 ETN 454종 이름 전부가 kind etn으로 분류된다(스모크)', async () => {
  const { loadInstrumentUniverse } = await import('./instrument-universe-data')
  const universe = loadInstrumentUniverse()
  const etnNames = (universe as Array<{ name: string; market: string; kind: string }>)
    .filter((row) => row.market === 'ETN')
    .map((row) => row.name)

  assert.equal(etnNames.length, 454)

  const items = buildPortfolioItemsFromAppliedHomePortfolioRows(
    etnNames.map((name) => ({ name, quantity: '1주', profitRate: '+1.0%', evaluationAmount: '1,000원', averagePrice: '1,000원' })),
  )

  const misclassified = items.filter((item) => item.kind !== 'etn')
  assert.deepEqual(
    misclassified.map((item) => item.name),
    [],
    '유니버스 ETN 이름 전부가 etn으로 분류돼야 한다',
  )
})
