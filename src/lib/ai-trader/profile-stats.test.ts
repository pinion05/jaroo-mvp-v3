import test from 'node:test'
import assert from 'node:assert/strict'

import { buildTraderProfile, groupJudgmentsByDay } from './profile-stats'
import type { LedgerJudgment, LedgerTrader, NewsReaction } from './profile-types'

// 2026-12 달력 — 12-01(화) 12-07(월) 12-14(월) 12-15(화) 12-16(수) 12-17(목) 12-18(금) 12-21(월) 12-22(화)
const kst = (date: string, hm = '10:00'): string => `${date}T${hm}:00+09:00`

/** 발화한 규칙 — run-turn-live.mjs 의 fact.rule 모양({ id, label, keep, draw, action }) */
const rule = (id: string, draw: string, label?: string): Record<string, unknown> => ({
  id,
  label: label ?? `${id} 라벨`,
  keep: 1,
  draw,
  action: null,
})

function buy(at: string, symbol: string, quantity: number, priceKrw: number, extra: Partial<LedgerJudgment> = {}): LedgerJudgment {
  return {
    at,
    decision: 'buy',
    symbol,
    quantity,
    priceKrw,
    orderStatus: 'filled',
    reasonCode: 'persona_buy_new',
    rationale: `${symbol} 매수`,
    ...extra,
  }
}

function sell(at: string, symbol: string, quantity: number, priceKrw: number, extra: Partial<LedgerJudgment> = {}): LedgerJudgment {
  return {
    at,
    decision: 'sell',
    symbol,
    quantity,
    priceKrw,
    orderStatus: 'filled',
    reasonCode: 'persona_sell_existing',
    rationale: `${symbol} 매도`,
    ...extra,
  }
}

function hold(at: string, extra: Partial<LedgerJudgment> = {}): LedgerJudgment {
  return { at, decision: 'hold', rationale: '관망한다', ...extra }
}

function trader(slug: string, extra: Partial<LedgerTrader> = {}): LedgerTrader {
  return { slug, displayName: slug, initialCashKrw: 1_000_000, positions: [], judgments: [], ...extra }
}

test('부분 매도 포함 — FIFO 로 짝지어 승패·평균 보유일·최대 손익을 재구성한다', () => {
  const judgments: LedgerJudgment[] = [
    buy(kst('2026-12-14'), 'A', 10, 1000, { rationale: '분할 매수로 시작' }),
    sell(kst('2026-12-16'), 'A', 4, 1100, { rationale: '1차 익절' }),
    sell(kst('2026-12-18'), 'A', 6, 900, { rationale: '손절 마무리' }),
    buy(kst('2026-12-21'), 'A', 5, 1000),
  ]
  const profile = buildTraderProfile(
    trader('p-topsungi', { judgments, positions: [{ symbol: 'A', name: '에이', quantity: 5, avgPriceKrw: 1000 }] }),
    { today: '2026-12-22' },
  )

  assert.deepEqual(profile.trades.map((t) => t.side), ['buy', 'sell', 'sell', 'buy'])
  const [firstBuy, partialSell, restSell] = profile.trades
  assert.equal(firstBuy.entryReason, '분할 매수로 시작')
  assert.equal(firstBuy.realizedPnlKrw, null)
  assert.equal(partialSell.date, '2026-12-16')
  assert.equal(partialSell.amountKrw, 4400)
  assert.equal(partialSell.realizedPnlKrw, 400)
  assert.equal(partialSell.realizedPnlPct, 10)
  assert.equal(partialSell.holdTradingDays, 2) // 15(화)·16(수)
  assert.equal(partialSell.entryReason, '분할 매수로 시작')
  assert.equal(partialSell.reason, '1차 익절')
  assert.equal(restSell.realizedPnlKrw, -600)
  assert.equal(restSell.realizedPnlPct, -10)
  assert.equal(restSell.holdTradingDays, 4) // 남은 6주는 12-14 로트 — 15(화)·16(수)·17(목)·18(금)

  assert.equal(profile.record.buys, 2)
  assert.equal(profile.record.sells, 2)
  assert.equal(profile.record.wins, 1)
  assert.equal(profile.record.losses, 1)
  assert.equal(profile.record.winRate, 50)
  assert.equal(profile.record.avgWinPct, 10)
  assert.equal(profile.record.avgLossPct, -10)
  assert.equal(profile.record.avgHoldTradingDays, 3) // 매도 보유일 2·4 의 평균
  assert.deepEqual(profile.record.biggestWin, partialSell)
  assert.deepEqual(profile.record.biggestLoss, restSell)
  assert.equal(profile.performance.realizedPnlKrw, -200)

  // 전량 매도 뒤 다시 산 날이 openedAt — 12-21(월) → 12-22(화) 보유 1거래일
  assert.equal(profile.holdings[0].openedAt, '2026-12-21')
  assert.equal(profile.holdings[0].holdTradingDays, 1)
})

test('로그 창 이전 진입 매도 — 짝지을 매수가 없으면 실현손익·보유일·진입 이유가 null 이고 승패에서 빠진다', () => {
  const judgments = [
    sell(kst('2026-12-14'), 'B', 5, 1000), // 매수 로그 없음
    buy(kst('2026-12-15'), 'C', 3, 2000),
    sell(kst('2026-12-16'), 'C', 3, 2200),
  ]
  const profile = buildTraderProfile(
    trader('p-topsungi', { judgments, positions: [{ symbol: 'B', quantity: 5, avgPriceKrw: 900 }] }),
    { today: '2026-12-16' },
  )
  assert.deepEqual(profile.trades.map((t) => t.side), ['sell', 'buy', 'sell'])
  const [orphanSell, , scoredSell] = profile.trades
  assert.equal(orphanSell.side, 'sell')
  assert.equal(orphanSell.realizedPnlKrw, null)
  assert.equal(orphanSell.realizedPnlPct, null)
  assert.equal(orphanSell.holdTradingDays, null)
  assert.equal(orphanSell.entryReason, null)
  assert.equal(orphanSell.reason, 'B 매도')
  assert.equal(scoredSell.realizedPnlKrw, 600)
  assert.equal(scoredSell.realizedPnlPct, 10)
  assert.equal(scoredSell.holdTradingDays, 1)
  assert.equal(scoredSell.entryReason, 'C 매수')

  assert.equal(profile.record.sells, 2)
  assert.equal(profile.record.wins, 1)
  assert.equal(profile.record.losses, 0)
  assert.equal(profile.record.winRate, 100)
  assert.equal(profile.record.avgHoldTradingDays, 1)
  assert.equal(profile.performance.realizedPnlKrw, 600)
  // 로그 창 이전부터 들고 있던 B — openedAt 을 알 수 없다
  assert.equal(profile.holdings[0].openedAt, null)
  assert.equal(profile.holdings[0].holdTradingDays, null)
})

test('rule 성적 — fired·kept·missed·forced 와 카드에 선언된 확률, forced 는 kept 에도 포함, fired 많은 순', () => {
  const judgments: LedgerJudgment[] = [
    sell(kst('2026-12-14', '10:00'), 'A', 1, 1000, { fact: { rule: rule('stop', 'kept', '손절') } }),
    sell(kst('2026-12-14', '11:00'), 'B', 1, 1000, { fact: { rule: rule('stop', 'kept', '손절') } }),
    hold(kst('2026-12-15', '10:00'), { fact: { rule: rule('stop', 'wavered', '손절') } }),
    sell(kst('2026-12-15', '11:00'), 'C', 1, 1000, { fact: { rule: rule('forcedLiquidation', 'forced', '멘탈 붕괴 손절') } }),
    buy(kst('2026-12-16', '10:00'), 'D', 1, 1000, { fact: { rule: rule('overshoot', 'wavered', '물타기 한도 초과') } }),
    sell(kst('2026-12-16', '11:00'), 'E', 1, 1000, { fact: { rule: rule('badDisclosure', 'forced', '악재 공시') } }),
    hold(kst('2026-12-17', '10:00'), { fact: { rule: rule('thesisBroken', 'kept') } }),
    hold(kst('2026-12-17', '11:00'), { fact: { deepscan: { used: true } } }), // rule 없음 — 성적에서 제외
    hold(kst('2026-12-17', '12:00'), { fact: { rule: { keep: 1 } } }), // id 없음 — 제외
    hold(kst('2026-12-17', '13:00'), { fact: null }),
  ]
  const profile = buildTraderProfile(trader('p-kalgachi', { judgments }))
  assert.deepEqual(profile.reportCard.rules, [
    { id: 'stop', label: '손절', fired: 3, kept: 2, missed: 1, forced: 0, keepPct: 66.7, declaredKeepPct: 80 },
    { id: 'forcedLiquidation', label: '멘탈 붕괴 손절', fired: 1, kept: 1, missed: 0, forced: 1, keepPct: 100, declaredKeepPct: 100 },
    { id: 'overshoot', label: '물타기 한도 초과', fired: 1, kept: 0, missed: 1, forced: 0, keepPct: 0, declaredKeepPct: null },
    { id: 'badDisclosure', label: '악재 공시', fired: 1, kept: 1, missed: 0, forced: 1, keepPct: 100, declaredKeepPct: 100 },
    { id: 'thesisBroken', label: 'thesisBroken 라벨', fired: 1, kept: 1, missed: 0, forced: 0, keepPct: 100, declaredKeepPct: 80 },
  ])
  assert.equal(profile.record.forcedLiquidations, 1)
  // forcedBy = `${id}:${draw}`
  assert.deepEqual(profile.trades.map((t) => t.forcedBy), [
    'stop:kept',
    'stop:kept',
    'forcedLiquidation:forced',
    'overshoot:wavered',
    'badDisclosure:forced',
  ])
})

test('본전 — arrivals(발화)·exited(kept 매도 체결)·stayed(wavered) 와 선언 탈출 확률; sticky 는 arrivals 에만', () => {
  const judgments = [
    hold(kst('2026-12-14'), { fact: { rule: rule('breakeven', 'wavered', '본전') } }),
    hold(kst('2026-12-15'), { fact: { rule: rule('breakeven', 'sticky', '본전') } }),
    sell(kst('2026-12-16'), 'A', 2, 1000, { fact: { rule: rule('breakeven', 'kept', '본전') } }),
    sell(kst('2026-12-17'), 'A', 1, 1000, { orderStatus: 'failed', fact: { rule: rule('breakeven', 'kept', '본전') } }),
  ]
  const profile = buildTraderProfile(trader('p-jupjupi', { judgments }))
  assert.deepEqual(profile.reportCard.breakeven, { arrivals: 4, exited: 1, stayed: 1, exitPct: 50, declaredExitPct: 90 })
  // 팔기로 했지만 주문이 실패한 날 — trades 에는 없다
  assert.equal(profile.trades.length, 1)
  // 칼같이는 본전 탈출 확률 선언이 없다 → null
  assert.equal(buildTraderProfile(trader('p-kalgachi', { judgments })).reportCard.breakeven.declaredExitPct, null)
})

test('물타기 — persona_buy_existing 매수 체결 수·overshoot 매수 체결 수·선언 한도(avgDownMax)', () => {
  const judgments = [
    buy(kst('2026-12-14'), 'A', 1, 1000),
    buy(kst('2026-12-15'), 'A', 1, 900, { reasonCode: 'persona_buy_existing', fact: { rule: rule('avgDown', 'kept', '물타기') } }),
    buy(kst('2026-12-16'), 'A', 1, 800, { reasonCode: 'persona_buy_existing', fact: { rule: rule('overshoot', 'kept', '물타기 한도 초과') } }),
    buy(kst('2026-12-17'), 'A', 1, 700, { reasonCode: 'persona_buy_existing', orderStatus: 'skipped' }),
  ]
  const profile = buildTraderProfile(trader('p-geurimi', { judgments }))
  assert.deepEqual(profile.reportCard.avgDown, { count: 2, declaredMax: 4, overshoots: 1 })
  const byId = Object.fromEntries(profile.reportCard.rules.map((r) => [r.id, r]))
  assert.deepEqual(byId.avgDown, { id: 'avgDown', label: '물타기', fired: 1, kept: 1, missed: 0, forced: 0, keepPct: 100, declaredKeepPct: 30 })
  assert.equal(byId.overshoot.declaredKeepPct, null)
})

test('딥스캔 — 서로 다른 (종목, KST 날짜) 수·최근 30일(today 옵션)·순간 목록(날짜 내림차순)', () => {
  const used = (tier: string, jongsu?: Record<string, unknown>): Record<string, unknown> => ({
    deepscan: { used: true, tier, jongsu: jongsu ?? null },
  })
  const judgments = [
    hold(kst('2026-11-10'), { symbol: 'A', fact: used('often') }),
    hold(kst('2026-12-01', '10:00'), { symbol: 'A', fact: used('often') }),
    hold(kst('2026-12-01', '11:00'), { symbol: 'A', fact: used('often') }), // 같은 날 같은 종목 — 새로운 사용 아님
    buy(kst('2026-12-10'), 'B', 1, 1000, {
      symbolName: '비',
      fact: { ...used('sometimes', { targetPrice: 1200, heroScore: 7, deadlineDate: '2026-12-31', setAt: '2026-12-10' }), heroScore: 7 },
    }),
    hold('2026-12-15T15:30:00Z', { symbol: 'C', fact: used('rare') }), // KST 로는 12-16 00:30
    hold(kst('2026-12-16', '12:00'), { symbol: 'D', fact: { deepscan: { used: false } } }),
  ]
  const base = trader('p-dobogi', { judgments })
  const ds = buildTraderProfile(base, { today: '2026-12-16' }).reportCard.deepscan
  assert.equal(ds.tier, 'often')
  assert.equal(ds.uses, 4)
  assert.equal(ds.uses30d, 3) // 11-10 은 30일 밖
  assert.deepEqual(
    ds.moments.map((m) => [m.date, m.symbol]),
    [
      ['2026-12-16', 'C'],
      ['2026-12-10', 'B'],
      ['2026-12-01', 'A'],
      ['2026-12-01', 'A'],
      ['2026-11-10', 'A'],
    ],
  )
  // 같은 날이면 늦은 시각이 먼저
  assert.deepEqual(ds.moments.slice(2, 4).map((m) => m.at), [kst('2026-12-01', '11:00'), kst('2026-12-01', '10:00')])
  assert.deepEqual(ds.moments[0], {
    at: '2026-12-15T15:30:00Z',
    date: '2026-12-16',
    symbol: 'C',
    name: 'C',
    heroScore: null,
    tier: 'rare',
    jongsu: null,
  })
  assert.deepEqual(ds.moments[1], {
    at: kst('2026-12-10'),
    date: '2026-12-10',
    symbol: 'B',
    name: '비',
    heroScore: 7,
    tier: 'sometimes',
    jongsu: { targetPrice: 1200, deadlineDate: '2026-12-31' },
  })
  // today 옵션이 우선한다 — 12-05 기준이면 11-10 도 30일 안(cutoff 11-05)
  assert.equal(buildTraderProfile(base, { today: '2026-12-05' }).reportCard.deepscan.uses30d, 4)
  // 창이 12-01 을 지나면 12-10·12-16 만 남는다
  assert.equal(buildTraderProfile(base, { today: '2027-01-05' }).reportCard.deepscan.uses30d, 2)
  // today 가 없으면 마지막 로그 날짜(12-16)가 기준
  assert.equal(buildTraderProfile(base).reportCard.deepscan.uses30d, 3)
})

test('타임라인 — KST 날짜 내림차순·요일·요약줄, 그날 첫 체결의 rationale 앞 80자', () => {
  const longRationale = '가'.repeat(100)
  const judgments: LedgerJudgment[] = [
    hold(kst('2026-12-16', '10:00'), { rationale: '더 지켜본다' }),
    { at: '2026-12-15T15:30:00Z', decision: 'buy', symbol: 'A', quantity: 1, priceKrw: 1000, orderStatus: 'filled', rationale: longRationale }, // KST 12-16 00:30
    { at: kst('2026-12-16', '11:00'), decision: 'sell', symbol: 'A', quantity: 1, priceKrw: 1000, orderStatus: 'failed', rationale: '주문 실패' },
    { at: kst('2026-12-14'), decision: 'buy', symbol: 'B', quantity: 1, priceKrw: 1000, orderStatus: 'skipped' },
    { decision: 'hold', rationale: '시각이 없는 로그' },
    { at: kst('2026-12-18', '09:00'), decision: 'buy', symbol: 'B', quantity: 1, priceKrw: 1000, order: { orderStatus: 'filled' }, rationale: 'B 매수' },
  ]
  const profile = buildTraderProfile(trader('p-topsungi', { judgments }))
  assert.deepEqual(profile.timeline.map((g) => g.date), ['2026-12-18', '2026-12-16', '2026-12-14'])
  const [fri, wed, mon] = profile.timeline
  assert.equal(fri.weekday, '금요일')
  assert.equal(fri.filledBuys, 1)
  assert.equal(fri.summary, '매수 1')
  assert.equal(fri.headline, 'B 매수')
  assert.equal(wed.weekday, '수요일')
  assert.equal(wed.filledBuys, 1)
  assert.equal(wed.holds, 1)
  assert.equal(wed.failed, 1)
  assert.equal(wed.summary, '매수 1 · 관망 1 · 실패 1')
  assert.equal(wed.headline, '가'.repeat(80))
  // 날 안에서는 시간 오름차순
  assert.deepEqual(wed.items.map((j) => j.at), ['2026-12-15T15:30:00Z', kst('2026-12-16', '10:00'), kst('2026-12-16', '11:00')])
  assert.equal(mon.weekday, '월요일')
  assert.equal(mon.failed, 1)
  assert.equal(mon.summary, '실패 1')
  assert.equal(mon.headline, null)

  // groupJudgmentsByDay 단독 — 날 안의 순서는 입력 순서를 지키고, 시각 없는 로그는 뺀다
  const groups = groupJudgmentsByDay([judgments[0], judgments[1], judgments[4]])
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].items.map((j) => j.decision), ['hold', 'buy'])
  assert.equal(groups[0].headline, '가'.repeat(80))
})

test('보유 평가 — 모든 보유에 시세가 있으면 live, 하나라도 없으면 cost; 시세 없는 종목의 손익은 null', () => {
  const base = trader('p-topsungi', {
    account: { cashKrw: 5000, initialCashKrw: 20000, createdAt: kst('2026-12-01', '09:00') },
    positions: [
      { symbol: 'A', name: '에이', quantity: 10, avgPriceKrw: 1000 },
      { symbol: 'B', quantity: 5, avgPriceKrw: 2000 },
      { symbol: 'C', quantity: 0, avgPriceKrw: 500 }, // 전량 매도 잔재 — 보유가 아니다
    ],
  })
  const cost = buildTraderProfile(base, { quotes: { A: { price: 1100 } }, today: '2026-12-16' })
  assert.equal(cost.performance.valuationNote, 'cost')
  assert.equal(cost.holdings.length, 2)
  assert.deepEqual(cost.holdings[0], {
    symbol: 'A',
    name: '에이',
    quantity: 10,
    avgPriceKrw: 1000,
    currentPriceKrw: 1100,
    pnlPct: 10,
    pnlKrw: 1000,
    openedAt: null,
    holdTradingDays: null,
  })
  assert.deepEqual(cost.holdings[1], {
    symbol: 'B',
    name: 'B',
    quantity: 5,
    avgPriceKrw: 2000,
    currentPriceKrw: null,
    pnlPct: null,
    pnlKrw: null,
    openedAt: null,
    holdTradingDays: null,
  })
  // equity = 현금 5000 + A 시세 11000 + B 평단 10000, 수익률 (26000/20000 − 1)×100
  assert.deepEqual(cost.performance, {
    initialCashKrw: 20000,
    cashKrw: 5000,
    investedBasisKrw: 20000,
    equityKrw: 26000,
    totalReturnPct: 30,
    realizedPnlKrw: 0,
    unrealizedPnlKrw: 1000,
    unrealizedPct: 5,
    valuationNote: 'cost',
    tradingDays: 11, // 12-02 ~ 12-16 평일
  })
  assert.equal(cost.startedAt, kst('2026-12-01', '09:00'))

  const live = buildTraderProfile(base, { quotes: { A: { price: 1100 }, B: { price: 2200 } } })
  assert.equal(live.performance.valuationNote, 'live')
  assert.equal(live.performance.equityKrw, 27000)
  assert.equal(live.performance.totalReturnPct, 35)
  assert.equal(live.performance.unrealizedPnlKrw, 2000)
  assert.equal(live.performance.unrealizedPct, 10)
  assert.equal(live.holdings[1].pnlPct, 10)
  assert.equal(live.holdings[1].pnlKrw, 1000)

  // 0 원 시세는 시세가 아니다
  assert.equal(buildTraderProfile(base, { quotes: { A: { price: 0 }, B: { price: 2200 } } }).performance.valuationNote, 'cost')
})

test('라이벌 — RIVAL_PAIRS 짝을 allTraders 에서 찾아 평단 평가 수익률; 없으면 null', () => {
  const jupjupi = trader('p-jupjupi', {
    initialCashKrw: 1_000_000,
    account: { cashKrw: 900_000 },
    positions: [{ symbol: 'X', quantity: 1, avgPriceKrw: 150_000 }],
  })
  const profile = buildTraderProfile(trader('p-topsungi'), { allTraders: [jupjupi, trader('p-topsungi')] })
  assert.equal(profile.rivals.length, 1)
  assert.equal(profile.rivals[0].slug, 'p-jupjupi')
  assert.equal(profile.rivals[0].name, '줍줍이')
  assert.equal(profile.rivals[0].emoji, '🧺')
  assert.equal(profile.rivals[0].type, '세일형')
  assert.equal(typeof profile.rivals[0].tagline, 'string')
  assert.equal(profile.rivals[0].totalReturnPct, 5) // (900000 + 150000) / 1000000 − 1
  // 원장에 없으면 null, 있어도 초기 자금이 0 이면 null
  assert.equal(buildTraderProfile(trader('p-topsungi')).rivals[0].totalReturnPct, null)
  assert.equal(buildTraderProfile(trader('p-topsungi'), { allTraders: [trader('p-jupjupi', { initialCashKrw: 0 })] }).rivals[0].totalReturnPct, null)
  // 짝이 없는 다람이
  assert.deepEqual(buildTraderProfile(trader('p-darami')).rivals, [])
})

test('데모 캐릭터(slug 가 PERSONA_AGENTS_INFO 에 없음)는 Error 를 던진다', () => {
  assert.throws(() => buildTraderProfile(trader('chart-cok')), /persona agent 없음: chart-cok/)
})

test('기준일·시작일 — today 옵션이 우선, 없으면 마지막 로그 날짜; 시작일은 account.createdAt, 없으면 첫 로그', () => {
  const withAccount = buildTraderProfile(
    trader('p-topsungi', { account: { cashKrw: 1_000_000, createdAt: kst('2026-12-01', '09:00') }, judgments: [hold(kst('2026-12-02'))] }),
    { today: '2026-12-07' },
  )
  assert.equal(withAccount.agent.slug, 'p-topsungi')
  assert.equal(withAccount.startedAt, kst('2026-12-01', '09:00'))
  assert.equal(withAccount.performance.tradingDays, 4) // 12-02·03·04·07

  const logsOnly = buildTraderProfile(trader('p-topsungi', { judgments: [hold(kst('2026-12-04')), hold(kst('2026-12-02'))] }))
  assert.equal(logsOnly.startedAt, kst('2026-12-02'))
  assert.equal(logsOnly.performance.tradingDays, 2) // 12-03·04 — 기준일은 마지막 로그 12-04

  const empty = buildTraderProfile(trader('p-topsungi', { initialCashKrw: 0 }))
  assert.equal(empty.startedAt, null)
  assert.equal(empty.performance.tradingDays, 0)
  assert.equal(empty.performance.totalReturnPct, null)
  assert.equal(empty.performance.valuationNote, 'live')
  assert.equal(empty.performance.unrealizedPnlKrw, null)
  assert.deepEqual(empty.trades, [])
  assert.deepEqual(empty.timeline, [])
  assert.deepEqual(empty.holdings, [])
  assert.deepEqual(empty.newsReactions, [])
  assert.equal(empty.todayWord, null)
  assert.deepEqual(empty.record, {
    buys: 0,
    sells: 0,
    wins: 0,
    losses: 0,
    winRate: null,
    avgWinPct: null,
    avgLossPct: null,
    avgHoldTradingDays: null,
    biggestWin: null,
    biggestLoss: null,
    forcedLiquidations: 0,
  })
  assert.deepEqual(empty.reportCard.breakeven, { arrivals: 0, exited: 0, stayed: 0, exitPct: null, declaredExitPct: 100 })
})

test('오늘의 한마디는 statusMessage.text 가 있을 때만, newsReactions 는 옵션 그대로', () => {
  const word = buildTraderProfile(trader('p-topsungi', { statusMessage: { text: '오늘은 관망', at: kst('2026-12-16', '09:00') } }))
  assert.deepEqual(word.todayWord, { text: '오늘은 관망', at: kst('2026-12-16', '09:00') })
  assert.equal(buildTraderProfile(trader('p-topsungi', { statusMessage: { text: '   ', fallback: true } })).todayWord, null)
  assert.equal(buildTraderProfile(trader('p-topsungi', { statusMessage: null })).todayWord, null)

  const reactions: NewsReaction[] = [
    { id: 'n1', headline: ' headlines', source: '자루', at: kst('2026-12-16'), reactions: [] },
  ]
  assert.equal(buildTraderProfile(trader('p-topsungi'), { newsReactions: reactions }).newsReactions, reactions)
})
