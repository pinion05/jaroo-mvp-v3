import test from 'node:test'
import assert from 'node:assert/strict'

import { buildTraderProfile, groupJudgmentsByDay } from './profile-stats'
import type { LedgerJudgment, LedgerOrder, LedgerTrader, NewsReaction } from './profile-types'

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

test('멀티로트 + 부분 매도 — 종목별 이동평균으로 실현손익을 내고(매도 금액의 0.165% 차감) 승패·평균 보유일·최대 손익을 재구성한다', () => {
  const judgments: LedgerJudgment[] = [
    buy(kst('2026-12-14'), 'A', 10, 1000, { rationale: '분할 매수로 시작' }),
    buy(kst('2026-12-15'), 'A', 10, 1200, { reasonCode: 'persona_buy_existing', rationale: '불타기 한 번' }),
    sell(kst('2026-12-16'), 'A', 4, 1300, { rationale: '1차 익절' }),
    sell(kst('2026-12-18'), 'A', 16, 900, { rationale: '손절 마무리' }),
    buy(kst('2026-12-21'), 'A', 5, 1000),
  ]
  const profile = buildTraderProfile(
    trader('p-topsungi', { judgments, positions: [{ symbol: 'A', name: '에이', quantity: 5, avgPriceKrw: 1000 }] }),
    { today: '2026-12-22' },
  )

  assert.deepEqual(profile.trades.map((t) => t.side), ['buy', 'buy', 'sell', 'sell', 'buy'])
  assert.equal(profile.performance.basis, 'journal')
  assert.equal(profile.reportCard.truncated, false)
  const [firstBuy, addOn, partialSell, restSell] = profile.trades
  assert.equal(firstBuy.entryReason, '분할 매수로 시작')
  assert.equal(firstBuy.realizedPnlKrw, null)
  assert.equal(addOn.entryReason, '불타기 한 번')
  // 평단 = (10×1000 + 10×1200) / 20 = 1100 — FIFO 로트가 아니라 종목별 이동평균(paper-trade 엔진과 같은 방식)
  assert.equal(partialSell.date, '2026-12-16')
  assert.equal(partialSell.amountKrw, 5200)
  // (1300 − 1100) × 4 = 800 에서 매도 금액 5200 의 0.165%(수수료+세 근사, 8.58) 를 뺀다 → 791
  assert.equal(partialSell.realizedPnlKrw, 791)
  assert.equal(partialSell.realizedPnlPct, 18) // 791 / (1100 × 4) × 100
  assert.equal(partialSell.holdTradingDays, 2) // 15(화)·16(수) — 포지션을 연 12-14 매수 기준
  assert.equal(partialSell.entryReason, '분할 매수로 시작')
  assert.equal(partialSell.reason, '1차 익절')
  // (900 − 1100) × 16 = −3200 에서 14400 × 0.165%(23.76) 를 뺀다 → −3224
  assert.equal(restSell.realizedPnlKrw, -3224)
  assert.equal(restSell.realizedPnlPct, -18.3) // −3224 / (1100 × 16) × 100
  assert.equal(restSell.holdTradingDays, 4) // 15(화)·16(수)·17(목)·18(금)

  assert.equal(profile.record.buys, 3)
  assert.equal(profile.record.sells, 2)
  assert.equal(profile.record.wins, 1)
  assert.equal(profile.record.losses, 1)
  assert.equal(profile.record.winRate, 50)
  assert.equal(profile.record.avgWinPct, 18)
  assert.equal(profile.record.avgLossPct, -18.3)
  assert.equal(profile.record.avgHoldTradingDays, 3) // 매도 보유일 2·4 의 평균
  assert.deepEqual(profile.record.biggestWin, partialSell)
  assert.deepEqual(profile.record.biggestLoss, restSell)
  assert.equal(profile.performance.realizedPnlKrw, -2433)
  // 직전 평단보다 비싼 추가 매수는 물타기가 아니라 불타기
  assert.equal(profile.reportCard.avgDown.count, 0)
  assert.equal(profile.reportCard.avgDown.addOns, 1)

  // 전량 매도 뒤 다시 산 날이 openedAt — 12-21(월) → 12-22(화) 보유 1거래일
  assert.equal(profile.holdings[0].openedAt, '2026-12-21')
  assert.equal(profile.holdings[0].holdTradingDays, 1)
})

test('로그 창 이전 진입 매도 — 짝지을 매수가 없으면 실현손익·보유일·진입 이유가 null, 승패에서 빼고 truncated=true', () => {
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
  assert.equal(scoredSell.realizedPnlKrw, 589) // (2200 − 2000) × 3 = 600 − 6600 × 0.165%(10.89)
  assert.equal(scoredSell.realizedPnlPct, 9.8)
  assert.equal(scoredSell.holdTradingDays, 1)
  assert.equal(scoredSell.entryReason, 'C 매수')

  assert.equal(profile.record.sells, 2)
  assert.equal(profile.record.wins, 1)
  assert.equal(profile.record.losses, 0)
  assert.equal(profile.record.winRate, 100)
  assert.equal(profile.record.avgHoldTradingDays, 1)
  assert.equal(profile.performance.realizedPnlKrw, 589)
  assert.equal(profile.performance.basis, 'journal')
  // 로그 창 이전부터 들고 있던 B — openedAt 을 알 수 없고, 그래서 창이 잘렸다고 표시한다
  assert.equal(profile.holdings[0].openedAt, null)
  assert.equal(profile.holdings[0].holdTradingDays, null)
  assert.equal(profile.reportCard.truncated, true)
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
    hold(kst('2026-12-17', '14:00'), { fact: { rule: rule('breakeven', 'sticky', '본전') } }), // sticky(주사위 안 돌린 재물림) — 발화 아님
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
  assert.equal(profile.reportCard.breakeven.arrivals, 0) // sticky 는 본전 발화 수에도 없다
  // forcedBy = `${id}:${draw}`
  assert.deepEqual(profile.trades.map((t) => t.forcedBy), [
    'stop:kept',
    'stop:kept',
    'forcedLiquidation:forced',
    'overshoot:wavered',
    'badDisclosure:forced',
  ])
})

test('본전 — arrivals(발화)·exited(kept 매도 체결)·stayed(wavered) 와 선언 탈출 확률; sticky 재물림은 어디에도 세지 않는다', () => {
  const judgments = [
    hold(kst('2026-12-14'), { fact: { rule: rule('breakeven', 'wavered', '본전') } }),
    hold(kst('2026-12-15'), { fact: { rule: rule('breakeven', 'sticky', '본전') } }),
    sell(kst('2026-12-16'), 'A', 2, 1000, { fact: { rule: rule('breakeven', 'kept', '본전') } }),
    sell(kst('2026-12-17'), 'A', 1, 1000, { orderStatus: 'failed', fact: { rule: rule('breakeven', 'kept', '본전') } }),
  ]
  const profile = buildTraderProfile(trader('p-jupjupi', { judgments }))
  assert.deepEqual(profile.reportCard.breakeven, { arrivals: 3, exited: 1, stayed: 1, exitPct: 50, declaredExitPct: 90 })
  // 팔기로 했지만 주문이 실패한 날 — trades 에는 없다
  assert.equal(profile.trades.length, 1)
  // 칼같이는 본전 탈출 확률 선언이 없다 → null
  assert.equal(buildTraderProfile(trader('p-kalgachi', { judgments })).reportCard.breakeven.declaredExitPct, null)
})

test('물타기 — rule id(avgDown·overshoot) 매수 체결 수(규칙 정보가 없으면 직전 평단보다 싼 추가 매수), overshoot 체결 수·선언 한도; 불타기는 addOns', () => {
  const judgments = [
    buy(kst('2026-12-14'), 'A', 1, 1000),
    buy(kst('2026-12-15'), 'A', 1, 900, { reasonCode: 'persona_buy_existing', fact: { rule: rule('avgDown', 'kept', '물타기') } }), // 규칙으로 물타기
    buy(kst('2026-12-16'), 'A', 1, 800, { reasonCode: 'persona_buy_existing', fact: { rule: rule('overshoot', 'kept', '물타기 한도 초과') } }), // 한도 초과 물타기
    buy(kst('2026-12-17'), 'A', 1, 850, { reasonCode: 'persona_buy_existing' }), // 규칙 정보 없음 — 직전 평단 900 보다 싸다 → 물타기
    buy(kst('2026-12-18'), 'A', 1, 950, { reasonCode: 'persona_buy_existing' }), // 직전 평단 887.5 보다 비싸다 → 불타기
    buy(kst('2026-12-19'), 'A', 1, 700, { reasonCode: 'persona_buy_existing', orderStatus: 'skipped' }), // 체결 아님
  ]
  const profile = buildTraderProfile(trader('p-geurimi', { judgments }))
  assert.deepEqual(profile.reportCard.avgDown, { count: 3, declaredMax: 4, overshoots: 1, addOns: 1 })
  const byId = Object.fromEntries(profile.reportCard.rules.map((r) => [r.id, r]))
  assert.deepEqual(byId.avgDown, { id: 'avgDown', label: '물타기', fired: 1, kept: 1, missed: 0, forced: 0, keepPct: 100, declaredKeepPct: 30 })
  assert.equal(byId.overshoot.declaredKeepPct, null)
  // 판단 로그가 전혀 없어도 첫 매수는 물타기·불타기 어느 쪽도 아니다
  const lone = buildTraderProfile(trader('p-geurimi', { judgments: [buy(kst('2026-12-14'), 'A', 1, 1000)] }))
  assert.deepEqual(lone.reportCard.avgDown, { count: 0, declaredMax: 4, overshoots: 0, addOns: 0 })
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
    basis: 'journal', // 판단 로그만 있다(orders 없음)
    tradingDays: 11, // 12-02 ~ 12-16 거래일(공휴일 없음)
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

  // 거래일 — 주말과 한국 공휴일(12-25 크리스마스)은 세지 않는다: 12-23(수) 시작 → 12-28(월) 기준이면 24(목)·28(월)의 2일
  const holiday = buildTraderProfile(
    trader('p-topsungi', {
      account: { cashKrw: 999_000, createdAt: kst('2026-12-23', '09:00') },
      positions: [{ symbol: 'A', quantity: 1, avgPriceKrw: 1000 }],
      judgments: [buy(kst('2026-12-23', '10:00'), 'A', 1, 1000)],
    }),
    { today: '2026-12-28' },
  )
  assert.equal(holiday.performance.tradingDays, 2)
  assert.equal(holiday.holdings[0].openedAt, '2026-12-23')
  assert.equal(holiday.holdings[0].holdTradingDays, 2) // 24(목), 25(공휴일 제외), 26·27(주말), 28(월)
  // 주말을 걸친 보유 — 12-18(금) 매수 → 12-21(월) 매도는 1거래일
  const overWeekend = buildTraderProfile(
    trader('p-topsungi', {
      judgments: [buy(kst('2026-12-18'), 'A', 1, 1000), sell(kst('2026-12-21'), 'A', 1, 1100)],
    }),
    { today: '2026-12-21' },
  )
  assert.equal(overWeekend.trades[1].holdTradingDays, 1)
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

  // 라이브 저널 모양 — 시각은 loopAt·createdAt 만(at 없음), 주문은 failed, 라이브엔 symbolName 이 없다 → 보유 스냅샷 이름으로 폴백
  // createdAt 은 타입(LedgerJudgment)에 없는 라이브 전용 필드라 교차 타입으로 싣는다
  const liveLogs: Array<LedgerJudgment & { createdAt?: string }> = [
    { createdAt: kst('2026-12-02', '16:46'), decision: 'hold', symbol: 'Z', orderStatus: 'skipped', rationale: '관망' },
    { loopAt: kst('2026-12-03', '16:46'), createdAt: kst('2026-12-03', '16:46'), decision: 'buy', symbol: 'A', quantity: 1, priceKrw: 1000, orderStatus: 'failed', rationale: '주문 실패' },
    { loopAt: kst('2026-12-03', '16:47'), decision: 'buy', symbol: 'A', quantity: 1, priceKrw: 1000, order: { orderStatus: 'filled' }, reasonCode: 'persona_buy_new', rationale: '다시 산다' },
  ]
  const liveShape = buildTraderProfile(
    trader('p-topsungi', { positions: [{ symbol: 'A', name: '에이', quantity: 1, avgPriceKrw: 1000 }], judgments: liveLogs }),
    { today: '2026-12-04' },
  )
  assert.equal(liveShape.startedAt, kst('2026-12-02', '16:46')) // createdAt 만 있는 첫 로그
  // createdAt 만 있는 로그도 날짜 묶음에 들어간다(12-02 관망)
  assert.deepEqual(liveShape.timeline.map((g) => [g.date, g.failed, g.filledBuys]), [
    ['2026-12-03', 1, 1],
    ['2026-12-02', 0, 0],
  ])
  assert.equal(liveShape.trades[0].at, kst('2026-12-03', '16:47'))
  assert.equal(liveShape.trades[0].date, '2026-12-03')
  assert.equal(liveShape.trades[0].name, '에이')
  assert.equal(liveShape.holdings[0].openedAt, '2026-12-03') // 실패한 매수·*_new 관망은 보유 흔적이 아니다
  assert.equal(liveShape.reportCard.truncated, false)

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

// ───────────────────────────── 저널 모드 창 잘림 판정

test('저널 모드 창 잘림 — 보유 종목의 창 안 첫 로그가 매수가 아니면(관망·매도) openedAt·보유일 null + truncated; 매수 시도(실패)가 첫 로그면 안다', () => {
  // 관망이 먼저 — 창 이전부터 들고 있었는지 알 수 없다(reasonCode *_new/_existing 은 LLM 이 쓰는 값이라 근거가 못 된다)
  const heldBeforeWindow = buildTraderProfile(
    trader('p-topsungi', {
      positions: [{ symbol: 'A', quantity: 3, avgPriceKrw: 1000 }],
      judgments: [
        hold(kst('2026-12-15'), { symbol: 'A', orderStatus: 'skipped', reasonCode: 'persona_hold_new', rationale: '관망' }),
        buy(kst('2026-12-15', '11:00'), 'A', 5, 1000, { rationale: '매수' }),
        sell(kst('2026-12-16'), 'A', 2, 1200),
      ],
    }),
    { today: '2026-12-16' },
  )
  assert.equal(heldBeforeWindow.performance.basis, 'journal')
  assert.equal(heldBeforeWindow.reportCard.truncated, true)
  assert.equal(heldBeforeWindow.holdings[0].openedAt, null)
  assert.equal(heldBeforeWindow.holdings[0].holdTradingDays, null)
  // 매도 실현손익은 창 안 매수로 짝지을 수 있으면 낸다(부분 로트 오염은 초과 매도에서만 생긴다) — 보유일·진입 이유만 모른다
  const partialExit = heldBeforeWindow.trades[1]
  assert.equal(partialExit.realizedPnlKrw, 396) // (1200 − 1000) × 2 − 2400 × 0.165%(3.96)
  assert.equal(partialExit.holdTradingDays, null)
  assert.equal(partialExit.entryReason, null)

  // 실패한 매수는 포지션을 만들지 못한다 — 뒤의 매수 체결이 진입이고 truncated 아님
  const failedBuyFirst = buildTraderProfile(
    trader('p-topsungi', {
      positions: [{ symbol: 'A', quantity: 1, avgPriceKrw: 1000 }],
      judgments: [buy(kst('2026-12-15'), 'A', 1, 1000, { orderStatus: 'failed' }), buy(kst('2026-12-15', '11:00'), 'A', 1, 1000)],
    }),
    { today: '2026-12-16' },
  )
  assert.equal(failedBuyFirst.reportCard.truncated, false)
  assert.equal(failedBuyFirst.holdings[0].openedAt, '2026-12-15')
  assert.equal(failedBuyFirst.holdings[0].holdTradingDays, 1)

  // 보유 종목에 로그가 하나도 없다 — 진입이 창 밖
  const noLogs = buildTraderProfile(trader('p-topsungi', { positions: [{ symbol: 'A', quantity: 1, avgPriceKrw: 1000 }], judgments: [] }), { today: '2026-12-16' })
  assert.equal(noLogs.reportCard.truncated, true)
  assert.equal(noLogs.holdings[0].openedAt, null)

  // 보유 종목을 창 안 매수보다 많이 팔면(초과) 그 종목은 기점을 모르게 되고, 그 뒤의 매도도 실현손익을 내지 않는다 — 틀린 숫자 대신 null
  const excess = buildTraderProfile(
    trader('p-topsungi', {
      judgments: [
        sell(kst('2026-12-14'), 'B', 5, 1000), // 창 밖 진입 — 초과 매도
        buy(kst('2026-12-15'), 'B', 3, 1000),
        sell(kst('2026-12-16'), 'B', 3, 1100), // 기점을 모르는 종목 — 부분 로트 평단으로 계산하지 않는다
      ],
    }),
    { today: '2026-12-16' },
  )
  assert.equal(excess.reportCard.truncated, true)
  assert.deepEqual(excess.trades.map((t) => t.realizedPnlKrw), [null, null, null])
  assert.deepEqual(excess.trades.map((t) => t.holdTradingDays), [null, null, null])
  assert.equal(excess.record.sells, 2)
  assert.equal(excess.record.wins, 0)
  assert.equal(excess.performance.realizedPnlKrw, 0)
})

test('저널 모드 — 로그 수가 journalLimit 에 닿으면 창 밖 기록이 있는 것이라 truncated;orders 모드는 늘 false', () => {
  const judgments = [buy(kst('2026-12-15'), 'A', 1, 1000)]
  const positions = [{ symbol: 'A', quantity: 1, avgPriceKrw: 1000 }]
  const full = buildTraderProfile(trader('p-topsungi', { judgments, journalLimit: 1, positions }), { today: '2026-12-16' })
  assert.equal(full.reportCard.truncated, true)
  // 창이 꽉 찼어도 진입 매수가 창 안에 있으면 openedAt 은 안다
  assert.equal(full.holdings[0].openedAt, '2026-12-15')
  const room = buildTraderProfile(trader('p-topsungi', { judgments, journalLimit: 300, positions }), { today: '2026-12-16' })
  assert.equal(room.reportCard.truncated, false)
  assert.equal(buildTraderProfile(trader('p-topsungi', { judgments, journalLimit: null, positions })).reportCard.truncated, false)
})

// ───────────────────────────── orders 모드(paper-trade 체결 원본)

const order = (
  orderId: string,
  at: string,
  symbol: string,
  side: 'buy' | 'sell',
  quantity: number,
  executedPriceKrw: number,
  extra: Partial<LedgerOrder> = {},
): LedgerOrder => ({ orderId, symbol, side, quantity, executedPriceKrw, at, ...extra })

test('orders 모드 — 멀티로트·부분 매도: 실현손익은 엔진 값 그대로(수수료 반영), pct 분모는 매도 직전 평단, orderId 로 판단 로그와 잇는다', () => {
  // 엔진(engine.ts) 규칙으로 낸 값: o3 = 5200 − 수수료 1 − 세금 8 − 기준 1100×4 = 691, o4 = 14400 − 2 − 22 − 1100×16 = −3024
  const orders: LedgerOrder[] = [
    order('o1', kst('2026-12-14'), 'A', 'buy', 10, 1000, { name: '에이', grossKrw: 10000, feeKrw: 2, positionAfter: { quantity: 10, avgPriceCenti: 100000 } }),
    order('o2', kst('2026-12-15'), 'A', 'buy', 10, 1200, { name: '에이', grossKrw: 12000, feeKrw: 2, positionAfter: { quantity: 20, avgPriceCenti: 110000 } }),
    order('o3', kst('2026-12-16'), 'A', 'sell', 4, 1300, { name: '에이', grossKrw: 5200, feeKrw: 1, taxKrw: 8, realizedPnlKrw: 691, positionAfter: { quantity: 16, avgPriceCenti: 110000 } }),
    order('o4', kst('2026-12-18'), 'A', 'sell', 16, 900, { name: '에이', grossKrw: 14400, feeKrw: 2, taxKrw: 22, realizedPnlKrw: -3024, positionAfter: { quantity: 0, avgPriceCenti: 0 } }),
    order('o5', kst('2026-12-21'), 'A', 'buy', 5, 1000, { name: '에이', positionAfter: null }), // positionAfter 없음 → 계산
  ]
  const judgments: LedgerJudgment[] = [
    { loopAt: kst('2026-12-14'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 1000, orderId: 'o1', orderStatus: 'filled', reasonCode: 'persona_buy_new', rationale: '첫 매수' },
    { loopAt: kst('2026-12-15'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 1200, orderId: 'o2', orderStatus: 'filled', reasonCode: 'persona_buy_existing', rationale: '추가 매수' },
    { loopAt: kst('2026-12-16'), decision: 'sell', symbol: 'A', quantity: 4, priceKrw: 1300, orderId: 'o3', orderStatus: 'filled', rationale: '1차 익절', fact: { rule: rule('takeProfit', 'kept', '익절') } },
    // o4 와 잇는 판단 로그는 없다
    { loopAt: kst('2026-12-21'), decision: 'buy', symbol: 'A', quantity: 5, priceKrw: 1000, orderId: 'o5', orderStatus: 'filled', reasonCode: 'persona_buy_new', rationale: '재진입' },
  ]
  const profile = buildTraderProfile(
    trader('p-geurimi', {
      orders,
      judgments,
      account: { cashKrw: 900_000, realizedPnlTotalKrw: -2333 },
      positions: [{ symbol: 'A', quantity: 5, avgPriceKrw: 1000 }],
    }),
    { today: '2026-12-22' },
  )
  assert.equal(profile.performance.basis, 'orders')
  assert.equal(profile.reportCard.truncated, false)
  assert.deepEqual(
    profile.trades.map((t) => [t.side, t.quantity, t.priceKrw, t.amountKrw]),
    [
      ['buy', 10, 1000, 10000],
      ['buy', 10, 1200, 12000],
      ['sell', 4, 1300, 5200],
      ['sell', 16, 900, 14400],
      ['buy', 5, 1000, 5000],
    ],
  )
  const [firstBuy, addOn, partialSell, restSell, reentry] = profile.trades
  assert.equal(firstBuy.at, kst('2026-12-14'))
  assert.equal(firstBuy.date, '2026-12-14')
  assert.equal(firstBuy.name, '에이')
  assert.equal(firstBuy.entryReason, '첫 매수')
  assert.equal(firstBuy.reason, '첫 매수')
  assert.equal(firstBuy.forcedBy, null)
  assert.equal(partialSell.realizedPnlKrw, 691) // 엔진 값 그대로 — 다시 계산하지 않는다
  assert.equal(partialSell.realizedPnlPct, 15.7) // 691 / (1100 × 4) × 100 — 매도 직전 평단이 분모
  assert.equal(partialSell.holdTradingDays, 2) // 15(화)·16(수)
  assert.equal(partialSell.entryReason, '첫 매수') // 이 종목의 가장 이른 매수(o1)의 rationale — o2 가 아니다
  assert.equal(partialSell.reason, '1차 익절')
  assert.equal(partialSell.forcedBy, 'takeProfit:kept')
  assert.equal(addOn.forcedBy, null)
  assert.equal(restSell.realizedPnlKrw, -3024)
  assert.equal(restSell.realizedPnlPct, -17.2) // −3024 / (1100 × 16) × 100
  assert.equal(restSell.holdTradingDays, 4) // 15·16·17·18 — 여전히 12-14 진입 기준
  assert.equal(restSell.reason, '') // 같은 orderId 의 매도 판단이 없다
  assert.equal(restSell.forcedBy, null)
  assert.equal(restSell.entryReason, '첫 매수')
  assert.equal(reentry.entryReason, '재진입')

  assert.equal(profile.record.buys, 3)
  assert.equal(profile.record.sells, 2)
  assert.equal(profile.record.wins, 1)
  assert.equal(profile.record.losses, 1)
  assert.equal(profile.record.avgWinPct, 15.7)
  assert.equal(profile.record.avgLossPct, -17.2)
  // 합계는 원장 진실(account.realizedPnlTotalKrw = Σ order.realizedPnlKrw)과 일치 — 수수료·세금이 반영된 값이다
  assert.equal(profile.performance.realizedPnlKrw, -2333)
  assert.equal(profile.performance.realizedPnlKrw, 691 - 3024)
  // o2 는 직전 평단보다 비싼 추가 매수 → 불타기(물타기 아님)
  assert.deepEqual(profile.reportCard.avgDown, { count: 0, declaredMax: 4, overshoots: 0, addOns: 1 })
  // 보유 openedAt 은 주문에서 — 전량 매도(o4) 뒤 첫 매수(o5)
  assert.deepEqual(profile.holdings.map((h) => [h.symbol, h.openedAt, h.holdTradingDays]), [['A', '2026-12-21', 1]])
  // 타임라인·룰 성적은 여전히 판단 로그 기준
  assert.deepEqual(profile.timeline.map((g) => g.date), ['2026-12-21', '2026-12-16', '2026-12-15', '2026-12-14'])
  assert.equal(profile.reportCard.rules[0].id, 'takeProfit')
})

test('orders 모드 — 물타기는 orderId 로 잇는 rule id(avgDown·overshoot) 우선, 규칙 정보가 없으면 직전 평단보다 싼 추가 매수; 평단은 positionAfter.avgPriceCenti/100', () => {
  const orders: LedgerOrder[] = [
    order('o1', kst('2026-12-14'), 'A', 'buy', 10, 1000), // positionAfter 없음 → 계산 1000
    order('o2', kst('2026-12-15'), 'A', 'buy', 10, 900, { positionAfter: { quantity: 20, avgPriceCenti: 95000 } }),
    order('o3', kst('2026-12-16'), 'A', 'buy', 10, 850, { positionAfter: { quantity: 30, avgPriceCenti: 91667 } }),
    order('o4', kst('2026-12-17'), 'A', 'buy', 10, 950, { positionAfter: { quantity: 40, avgPriceCenti: 92500 } }), // 원본 평단 925 를 그대로 쓴다
    order('o5', kst('2026-12-18'), 'A', 'buy', 10, 800), // positionAfter 없음 → (925×40 + 800×10) / 50 = 900
  ]
  const judgments: LedgerJudgment[] = [
    { loopAt: kst('2026-12-15'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 900, orderId: 'o2', orderStatus: 'filled', reasonCode: 'persona_buy_existing', fact: { rule: rule('avgDown', 'kept', '물타기') } },
    { loopAt: kst('2026-12-16'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 850, orderId: 'o3', orderStatus: 'filled', reasonCode: 'persona_buy_existing', fact: { rule: rule('overshoot', 'kept', '물타기 한도 초과') } },
    { loopAt: kst('2026-12-17'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 950, orderId: 'o4', orderStatus: 'filled', reasonCode: 'persona_buy_existing' }, // 규칙 없음 — 평단 916.67 보다 비쌈 → 불타기
    { loopAt: kst('2026-12-18'), decision: 'buy', symbol: 'A', quantity: 10, priceKrw: 800, orderId: 'o5', orderStatus: 'filled', reasonCode: 'persona_buy_existing' }, // 규칙 없음 — 평단 925 보다 쌈 → 물타기
    // o1 과 잇는 로그 없음 — 첫 매수는 어느 쪽도 아니다
  ]
  const profile = buildTraderProfile(trader('p-geurimi', { orders, judgments, positions: [{ symbol: 'A', quantity: 50, avgPriceKrw: 900 }] }), { today: '2026-12-19' })
  assert.equal(profile.performance.basis, 'orders')
  assert.deepEqual(profile.reportCard.avgDown, { count: 3, declaredMax: 4, overshoots: 1, addOns: 1 })
  assert.deepEqual(profile.trades.map((t) => t.forcedBy), [null, 'avgDown:kept', 'overshoot:kept', null, null])
  assert.equal(profile.holdings[0].openedAt, '2026-12-14')
})

test('orders 모드 — 판단 로그가 하나도 없어도 주문만으로 승패·실현손익·openedAt 을 낸다(entryReason null, reason 빈 문자열)', () => {
  const orders: LedgerOrder[] = [
    order('o1', kst('2026-12-14'), 'A', 'buy', 10, 1000, { name: null }),
    order('o2', kst('2026-12-16'), 'A', 'sell', 10, 1200, { realizedPnlKrw: 1980, positionAfter: { quantity: 0, avgPriceCenti: 0 } }),
  ]
  const profile = buildTraderProfile(
    trader('p-geurimi', { orders, judgments: [], account: { cashKrw: 1_000_000, realizedPnlTotalKrw: 1980 }, positions: [{ symbol: 'A', name: '에이(스냅샷)', quantity: 0, avgPriceKrw: 0 }] }),
    { today: '2026-12-16' },
  )
  assert.equal(profile.performance.basis, 'orders')
  assert.equal(profile.performance.realizedPnlKrw, 1980)
  assert.equal(profile.record.wins, 1)
  assert.deepEqual([profile.trades[0].name, profile.trades[1].name], ['에이(스냅샷)', '에이(스냅샷)']) // 주문 이름이 없으면 보유 스냅샷 이름으로 폴백
  assert.deepEqual(profile.trades.map((t) => [t.entryReason, t.reason, t.forcedBy, t.logId]), [
    [null, '', null, ''],
    [null, '', null, ''],
  ])
  assert.equal(profile.trades[1].realizedPnlPct, 19.8) // 1980 / (1000 × 10) × 100
  assert.equal(profile.trades[1].holdTradingDays, 2)
  assert.deepEqual(profile.holdings, [])
  // orders 가 빈 배열이면(체결 없음) 저널 모드로 간다
  assert.equal(buildTraderProfile(trader('p-geurimi', { orders: [], judgments: [] })).performance.basis, 'journal')
  assert.equal(buildTraderProfile(trader('p-geurimi', { orders: null, judgments: [] })).performance.basis, 'journal')
})
