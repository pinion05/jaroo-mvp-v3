import test from 'node:test'
import assert from 'node:assert/strict'

import { PERSONA_AGENTS_INFO } from './persona-agents.generated'
import type { LedgerJudgment, LedgerTrader } from './profile-types'
import { MOCK_INITIAL_CASH, MOCK_NEWS_REACTIONS, MOCK_TODAY, MOCK_TRADERS, buildMockLedger } from './profile-mock'

const SLUGS = PERSONA_AGENTS_INFO.map((a) => a.slug)
const trader = (slug: string) => MOCK_TRADERS[slug]
const judgmentsOf = (t: LedgerTrader) => t.judgments ?? []
const filledOf = (t: LedgerTrader, side: 'buy' | 'sell') =>
  judgmentsOf(t).filter((j) => j.decision === side && j.orderStatus === 'filled')
const amountOf = (j: LedgerJudgment) => (j.quantity ?? 0) * (j.priceKrw ?? 0)

// fact 는 계약상 Record<string, unknown> — 테스트에서만 모양을 좁힌다
type RuleFact = { id: string; label: string; keep: number; draw: 'kept' | 'wavered' | 'forced'; action: string | null }
type Signals = { pnlPct: number; tradingDaysHeld: number; avgDowns: number; fromHighPct: number | null }
type Jongsu = { targetPrice: number; heroScore: number; deadlineDate: string; setAt: string }
const ruleOf = (j: LedgerJudgment) => j.fact?.rule as RuleFact | undefined
const signalsOf = (j: LedgerJudgment) => j.fact?.signals as Signals | undefined
const deepscanOf = (j: LedgerJudgment) => j.fact?.deepscan as { used: true; tier: string; jongsu: Jongsu | null } | undefined
const rulesOf = (t: LedgerTrader, id: string) => judgmentsOf(t).map(ruleOf).filter((r): r is RuleFact => !!r && r.id === id)
const keptRatio = (t: LedgerTrader, id: string) => {
  const rs = rulesOf(t, id)
  return rs.filter((r) => r.draw === 'kept' || r.draw === 'forced').length / rs.length
}
const deepscanUses = (t: LedgerTrader) => judgmentsOf(t).filter((j) => deepscanOf(j)?.used).length
const jongsuUses = (t: LedgerTrader) => judgmentsOf(t).filter((j) => deepscanOf(j)?.jongsu).length

/** 판단 로그를 시간순으로 재생해 종목별 순보유와, 기존 보유에 더 산 시점의 평단 대비 손익률을 돌려준다 */
function replay(t: LedgerTrader) {
  const book = new Map<string, { qty: number; basis: number }>()
  const pnlAfter = new Map<string, number>()
  for (const j of judgmentsOf(t)) {
    if (j.orderStatus !== 'filled' || !j.symbol) continue
    const row = book.get(j.symbol) ?? { qty: 0, basis: 0 }
    const q = j.quantity ?? 0
    const p = j.priceKrw ?? 0
    if (j.decision === 'buy') {
      row.basis += q * p
      row.qty += q
      pnlAfter.set(j.logId!, (p / (row.basis / row.qty) - 1) * 100)
    } else if (j.decision === 'sell') {
      row.basis -= q * (row.qty > 0 ? row.basis / row.qty : 0)
      row.qty -= q
      if (row.qty === 0) row.basis = 0
    }
    book.set(j.symbol, row)
  }
  return { book, pnlAfter }
}

test('11인 slug 전부 존재하고 MOCK_TRADERS[slug].slug 가 같다', () => {
  assert.equal(SLUGS.length, 11)
  assert.deepEqual(Object.keys(MOCK_TRADERS).sort(), [...SLUGS].sort())
  for (const slug of SLUGS) {
    const t = trader(slug)
    assert.equal(t.slug, slug)
    assert.ok(t.displayName.length > 0)
    assert.equal(t.initialCashKrw, MOCK_INITIAL_CASH)
    assert.ok(Array.isArray(t.judgments) && t.judgments.length > 0, `${slug} 판단 로그`)
    assert.ok(judgmentsOf(t).some((j) => j.decision === 'hold'), `${slug} 관망 로그`)
  }
})

test('현금 보존식 — cashKrw = 1,000만원 − Σ매수체결액 + Σ매도체결액 (오차 0, 수수료 0)', () => {
  for (const slug of SLUGS) {
    const t = trader(slug)
    const buys = filledOf(t, 'buy').reduce((s, j) => s + amountOf(j), 0)
    const sells = filledOf(t, 'sell').reduce((s, j) => s + amountOf(j), 0)
    assert.equal(t.account?.cashKrw, MOCK_INITIAL_CASH - buys + sells, slug)
    assert.ok(t.account!.cashKrw >= 0, `${slug} 현금 음수`)
    assert.equal(t.account?.feeTotalKrw, 0)
    assert.equal(t.account?.initialCashKrw, MOCK_INITIAL_CASH)
  }
})

test('positions 가 판단 로그로 재구성한 순보유(수량·평단·매입원본)와 일치한다', () => {
  for (const slug of SLUGS) {
    const t = trader(slug)
    const { book } = replay(t)
    const held = [...book.entries()].filter(([, r]) => r.qty > 0)
    assert.equal((t.positions ?? []).length, held.length, `${slug} 보유 종목 수`)
    for (const pos of t.positions ?? []) {
      const row = book.get(pos.symbol ?? '')!
      assert.ok(row, `${slug} ${pos.symbol} 로그에 없는 보유`)
      assert.equal(pos.quantity, row.qty, `${slug} ${pos.symbol} 수량`)
      assert.ok(Math.abs(pos.avgPriceKrw! - row.basis / row.qty) < 0.01, `${slug} ${pos.symbol} 평단 ${pos.avgPriceKrw} vs ${row.basis / row.qty}`)
      assert.equal(pos.basisKrw, row.basis, `${slug} ${pos.symbol} 매입원본`)
    }
  }
})

test('체결은 수량×가격이 원단위 정수, 매도는 항상 보유 수량 이내', () => {
  for (const slug of SLUGS) {
    const t = trader(slug)
    const qty = new Map<string, number>()
    for (const j of judgmentsOf(t)) {
      if (j.orderStatus !== 'filled') continue
      assert.ok(Number.isInteger(j.quantity) && j.quantity! > 0, `${slug} 수량`)
      assert.ok(Number.isInteger(j.priceKrw) && j.priceKrw! > 0, `${slug} 가격`)
      assert.ok(Number.isInteger(amountOf(j)), `${slug} 체결액 정수`)
      const cur = qty.get(j.symbol ?? '') ?? 0
      if (j.decision === 'buy') qty.set(j.symbol ?? '', cur + j.quantity!)
      else {
        assert.ok(j.quantity! <= cur, `${slug} ${j.symbol} 보유 ${cur} 초과 매도 ${j.quantity}`)
        qty.set(j.symbol ?? '', cur - j.quantity!)
      }
    }
  }
})

test('인격별 조건 — 칼같이·탑승이·소심이·뚝심이·다람이·도장이·메뚜기·그림이·돋보기', () => {
  const kalgachi = trader('p-kalgachi')
  assert.ok(rulesOf(kalgachi, 'stop').length >= 4, '칼같이 손절 발화 수')
  assert.ok(keptRatio(kalgachi, 'stop') >= 0.6, '칼같이 손절 지킴 비율')
  assert.equal(deepscanUses(kalgachi), 0, '칼같이 딥스크린 0회')
  assert.ok((kalgachi.positions ?? []).length >= 2 && (kalgachi.positions ?? []).length <= 4)

  const topsungi = trader('p-topsungi')
  assert.ok(rulesOf(topsungi, 'stop').length >= 6, '탑승이 손절 발화 수')
  assert.ok(keptRatio(topsungi, 'stop') <= 0.5, '탑승이 손절 지킴 비율')
  assert.equal(deepscanUses(topsungi), 1, '탑승이 딥스크린 −15%에 1회')
  assert.ok(judgmentsOf(topsungi).some((j) => deepscanOf(j)?.used && (signalsOf(j)?.pnlPct ?? 0) <= -15), '탑승이 딥스크린은 −15% 이하에서')
  assert.ok(filledOf(topsungi, 'buy').some((j) => j.reasonCode === 'persona_buy_existing' && !ruleOf(j)), '탑승이 불타기')

  const sosimi = trader('p-sosimi')
  for (const j of filledOf(sosimi, 'buy')) assert.ok(amountOf(j) <= 550_000, `소심이 매수 ${amountOf(j)}원`)
  assert.ok((sosimi.positions ?? []).length >= 1 && (sosimi.positions ?? []).length <= 3)

  const dukshimi = trader('p-dukshimi')
  assert.ok(jongsuUses(dukshimi) >= 1, '뚝심이 존버 모드')
  const jongsu = judgmentsOf(dukshimi).map(deepscanOf).find((d) => d?.jongsu)?.jongsu
  assert.ok(jongsu && jongsu.targetPrice > 0 && jongsu.heroScore > 0 && jongsu.deadlineDate >= jongsu.setAt, 'jongsu 필드')
  assert.equal(rulesOf(dukshimi, 'forcedLiquidation').length, 1, '뚝심이 강제정리 1건')
  assert.ok(deepscanUses(dukshimi) >= 6, '뚝심이 딥스크린 자주')

  assert.equal(rulesOf(trader('p-darami'), 'dividendCut').length, 1, '다람이 배당 삭감 매도 1건')
  assert.equal(rulesOf(trader('p-darami'), 'stop').filter((r) => r.draw === 'kept').length, 0, '다람이 손절 없음')
  assert.equal(rulesOf(trader('p-dojangi'), 'badDisclosure').length, 1, '도장이 악재 공시 매도 1건')
  assert.ok(rulesOf(trader('p-dojangi'), 'timeStop').some((r) => r.draw === 'kept'), '도장이 기한 매도 지킴')
  assert.ok((trader('p-mettwigi').positions ?? []).length >= 7, '메뚜기 박물관(최종 보유 ≥ 7)')
  assert.ok(filledOf(trader('p-mettwigi'), 'sell').some((j) => !ruleOf(j)), '메뚜기 테마 식음 일괄 정리(재량 매도)')
  assert.ok((trader('p-geurimi').positions ?? []).length >= 7, '그림이 보유 종목 수')
  assert.ok(rulesOf(trader('p-geurimi'), 'avgDown').some((r) => r.draw === 'kept'), '그림이 물타기')
  assert.ok(rulesOf(trader('p-jupjupi'), 'overshoot').some((r) => r.draw === 'kept'), '줍줍이 한도 초과 물타기')
  assert.ok(rulesOf(trader('p-bonjeoni'), 'takeProfit').some((r) => r.draw === 'kept') && rulesOf(trader('p-bonjeoni'), 'avgDown').some((r) => r.draw === 'kept'), '본전이 익절·계산형 물타기')
  assert.ok(rulesOf(trader('p-dobogi'), 'thesisBroken').some((r) => r.draw === 'wavered'), '돋보기 소멸 인정 늦음')
  assert.ok(rulesOf(trader('p-dobogi'), 'breakeven').length > 0 && rulesOf(trader('p-dobogi'), 'breakeven').every((r) => r.draw !== 'kept'), '돋보기는 본전에서 안 판다')
  assert.ok(judgmentsOf(trader('p-dobogi')).some((j) => ruleOf(j) === undefined && j.decision === 'hold' && signalsOf(j) && signalsOf(j)!.pnlPct < -3), '돋보기 본전 재물림')
})

test('인격당 체결 매수 8~25건·매도 4~15건, 하루 판단 0~5건', () => {
  for (const slug of SLUGS) {
    const t = trader(slug)
    const buys = filledOf(t, 'buy').length
    const sells = filledOf(t, 'sell').length
    assert.ok(buys >= 8 && buys <= 25, `${slug} 매수 ${buys}`)
    assert.ok(sells >= 4 && sells <= 15, `${slug} 매도 ${sells}`)
    const perDay = new Map<string, number>()
    for (const j of judgmentsOf(t)) perDay.set((j.at ?? '').slice(0, 10), (perDay.get((j.at ?? '').slice(0, 10)) ?? 0) + 1)
    for (const [day, n] of perDay) assert.ok(n <= 5, `${slug} ${day} 판단 ${n}건`)
  }
})

test('판단 시각이 모두 평일 16:45~16:59 KST, 2026-11-24 ~ 2026-12-18 안', () => {
  for (const slug of SLUGS) {
    for (const j of judgmentsOf(trader(slug))) {
      assert.match(j.at ?? '', /^2026-\d{2}-\d{2}T16:\d{2}:\d{2}\+09:00$/, `${slug} ${j.at}`)
      const date = j.at!.slice(0, 10)
      const mm = Number(j.at!.slice(14, 16))
      assert.ok(date >= '2026-11-24' && date <= MOCK_TODAY, `${slug} ${date}`)
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay()
      assert.ok(wd >= 1 && wd <= 5, `${slug} ${date} 주말`)
      assert.ok(mm >= 45 && mm <= 59, `${slug} ${j.at}`)
    }
  }
})

test('statusMessage — MOCK_TODAY 16:57 KST 한 건, 80자 이내, 오늘 거래 종목과 일치', () => {
  for (const slug of SLUGS) {
    const t = trader(slug)
    const text = t.statusMessage?.text ?? ''
    assert.ok(text, slug)
    assert.equal(t.statusMessage?.at, `${MOCK_TODAY}T16:57:00+09:00`)
    assert.ok(text.length <= 80, `${slug} "${text}" (${text.length}자)`)
    assert.ok(!/[{}]/.test(text), `${slug} 자리표 잔존`)
    const todayFills = judgmentsOf(t).filter((j) => j.at?.startsWith(MOCK_TODAY) && j.orderStatus === 'filled')
    if (todayFills.length) assert.ok(todayFills.some((f) => text.includes(f.symbolName ?? '')), `${slug} 오늘 거래 ${todayFills.map((f) => f.symbolName)} 중 하나 언급`)
  }
})

test('newsReactions — 헤드라인 3건 × 11인 반응, id nr-1~3', () => {
  assert.equal(MOCK_NEWS_REACTIONS.length, 3)
  MOCK_NEWS_REACTIONS.forEach((n, i) => {
    assert.equal(n.id, `nr-${i + 1}`)
    assert.ok(n.headline.length > 10 && n.source && n.at)
    assert.equal(n.reactions.length, 11)
    assert.deepEqual(n.reactions.map((r) => r.slug).sort(), [...SLUGS].sort())
    for (const r of n.reactions) assert.ok(r.text.length >= 8 && r.emoji && r.name)
  })
})

test('fact 스키마 — 체결 filled, 관망은 hold+skipped, rule/signals/deepscan 모양', () => {
  for (const slug of SLUGS) {
    for (const j of judgmentsOf(trader(slug))) {
      assert.ok(['buy', 'sell', 'hold'].includes(j.decision ?? ''))
      if (j.decision === 'hold') {
        assert.equal(j.orderStatus, 'skipped')
        assert.equal(j.quantity, null)
      } else {
        assert.equal(j.orderStatus, 'filled')
        assert.ok((j.quantity ?? 0) > 0)
      }
      assert.equal(j.order?.orderStatus, j.orderStatus)
      assert.ok(j.fact && j.fact.asOf === j.at!.slice(0, 10), `${slug} fact.asOf`)
      const rule = ruleOf(j)
      if (rule) {
        assert.ok(rule.id && rule.label)
        assert.ok(['kept', 'wavered', 'forced'].includes(rule.draw))
        assert.equal(typeof rule.keep, 'number')
        if (rule.draw === 'kept' || rule.draw === 'forced') assert.equal(rule.action, j.decision)
        else assert.equal(rule.action, 'hold')
      }
      const sig = signalsOf(j)
      if (sig) {
        assert.equal(typeof sig.pnlPct, 'number')
        assert.ok(Number.isInteger(sig.tradingDaysHeld) && sig.tradingDaysHeld >= 0)
        assert.ok(Number.isInteger(sig.avgDowns))
        assert.ok(sig.fromHighPct === null || typeof sig.fromHighPct === 'number')
        assert.ok(sig.pnlPct >= sig.fromHighPct! - 1e-9)
      }
      const ds = deepscanOf(j)
      if (ds?.used) {
        assert.ok(['often', 'sometimes', 'rare'].includes(ds.tier))
        assert.equal(typeof j.fact?.heroScore, 'number')
        if (ds.jongsu) assert.ok(ds.jongsu.targetPrice > 0 && ds.jongsu.deadlineDate >= ds.jongsu.setAt)
      }
    }
  }
})

/** 11인이 같은 시장을 보므로, 모든 판단 로그의 가격을 모으면 종목별 종가 패널이 된다(등락률 검증용) */
function buildPricePanel() {
  const panel = new Map<string, Map<string, number>>()
  for (const slug of SLUGS) {
    for (const j of judgmentsOf(trader(slug))) {
      if (!j.symbol || !j.priceKrw || !j.at) continue
      const byDay = panel.get(j.symbol) ?? new Map<string, number>()
      byDay.set(j.at.slice(0, 10), j.priceKrw)
      panel.set(j.symbol, byDay)
    }
  }
  const days: string[] = []
  for (let t = Date.UTC(2026, 10, 24); ; t += 86_400_000) {
    const dt = new Date(t)
    const iso = dt.toISOString().slice(0, 10)
    if (iso > MOCK_TODAY) break
    if (dt.getUTCDay() !== 0 && dt.getUTCDay() !== 6) days.push(iso)
  }
  // 직전 거래일 종가가 관찰된 경우만 등락률을 계산할 수 있다
  const dailyRet = (symbol: string, date: string): number | null => {
    const byDay = panel.get(symbol)
    const i = days.indexOf(date)
    if (!byDay || i < 1) return null
    const today = byDay.get(date)
    const prev = byDay.get(days[i - 1])
    return today && prev ? (today / prev - 1) * 100 : null
  }
  // 첫날부터 그날까지 매일 관찰된 종목만 창 내 고점 대비를 정확히 계산할 수 있다
  const fromHigh = (symbol: string, date: string): number | null => {
    const byDay = panel.get(symbol)
    const i = days.indexOf(date)
    if (!byDay || i < 0) return null
    const seen = days.slice(0, i + 1).map((d) => byDay.get(d))
    if (seen.some((v) => v == null)) return null
    return (seen[i]! / Math.max(...(seen as number[])) - 1) * 100
  }
  return { dailyRet, fromHigh }
}

test('서사 — rationale 은 1~2문장 분량, 자리표가 남지 않고, 소수점 % 숫자는 그 로그의 수치다', () => {
  const fmt = (v: number) => { const r = Math.round(v * 10) / 10; return `${r > 0 ? '+' : ''}${r.toFixed(1)}%` }
  const { dailyRet, fromHigh } = buildPricePanel()
  let checked = 0
  for (const slug of SLUGS) {
    const t = trader(slug)
    const { pnlAfter } = replay(t)
    for (const j of judgmentsOf(t)) {
      const r = j.rationale ?? ''
      assert.ok(r.length >= 6 && r.length <= 220, `${slug} "${r}"`)
      assert.ok(!/[{}]/.test(r), `${slug} 자리표 잔존 "${r}"`)
      assert.ok(!/[a-zA-Z]{2,}/.test(r.replace(/D-day|HBM|IRA|KB|NAVER|SK|LG|POSCO|SDI|KT/g, '')), `${slug} 영어 혼입 "${r}"`)
      const sig = signalsOf(j)
      const allowed = new Set<string>(['-15.0%']) // 본전이 계산형 물타기의 평단 목표(-15%)
      if (sig) for (const v of [sig.pnlPct, sig.fromHighPct]) if (v != null) allowed.add(fmt(v))
      const after = pnlAfter.get(j.logId ?? '')
      if (after != null) allowed.add(fmt(after))
      const date = j.at?.slice(0, 10) ?? ''
      const drop = j.symbol ? dailyRet(j.symbol, date) : null
      if (drop != null) allowed.add(fmt(drop))
      const high = !sig && j.symbol ? fromHigh(j.symbol, date) : null
      if (high != null) allowed.add(fmt(high))
      if (drop == null) continue // 직전 거래일 종가가 패널에 없으면 등락률({drop})을 검증할 수 없다 — 건너뛴다
      if (!sig && high == null) continue // 미보유 종목은 고점 대비({high})도 검증할 수 있어야 한다
      for (const m of r.matchAll(/[+-]?\d+\.\d%/g)) {
        assert.ok(allowed.has(m[0]), `${slug} "${r}" — ${m[0]}는 이 로그의 수치가 아님`)
        checked += 1
      }
    }
  }
  assert.ok(checked > 100, `검증한 % 숫자 ${checked}개`)
})

test('결정론 — 두 번 생성하면 JSON 이 같고 export 와도 같다', () => {
  const a = JSON.stringify(buildMockLedger())
  const b = JSON.stringify(buildMockLedger())
  assert.equal(a, b)
  assert.deepEqual(buildMockLedger().traders, MOCK_TRADERS)
  assert.deepEqual(buildMockLedger().newsReactions, MOCK_NEWS_REACTIONS)
})
