import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import {
  DeepScanTraderHoldingCard,
  TRADER_HOLDING_CARD_LABEL,
  buildTraderHoldingRows,
  formatTraderHolderCount,
} from './deepscan-trader-holding-card'

const chartCok = { slug: 'chart-cok', displayName: '차트콕', quantity: 103, averagePriceKrw: 3860, basisKrw: 397580 }
const financeCok = { slug: 'finance-cok', displayName: '재무콕', quantity: 3, averagePriceKrw: 182200, basisKrw: 546600 }
const legacyCok = { slug: 'legacy-cok', displayName: '옛콕', quantity: 5, averagePriceKrw: null, basisKrw: null }

function render(props: Parameters<typeof DeepScanTraderHoldingCard>[0]) {
  return renderToStaticMarkup(createElement(DeepScanTraderHoldingCard, props))
}

test('buildTraderHoldingRows — 보유(수량·평단)·수익률·평가손익·원장 링크·아바타 글자', () => {
  assert.deepEqual(buildTraderHoldingRows([chartCok], 4005), [{
    slug: 'chart-cok',
    displayName: '차트콕',
    ledgerHref: '/ai-trader/ledger?trader=chart-cok',
    initial: '차',
    holdingText: '103주 · 평단 3,860원',
    quantityText: '103주',
    averagePriceText: '3,860원',
    profitRateText: '+3.76%',
    profitAmountText: '+14,935원',
    tone: 'gain',
  }])
})

test('buildTraderHoldingRows — 손익이 나면 파랑 톤, 본전이면 neutral', () => {
  const [loss] = buildTraderHoldingRows([chartCok], 3700)
  assert.equal(loss.profitRateText, '-4.15%')
  assert.equal(loss.profitAmountText, '−16,480원')
  assert.equal(loss.tone, 'loss')

  const [flat] = buildTraderHoldingRows([chartCok], 3860)
  assert.equal(flat.profitRateText, '0%')
  assert.equal(flat.profitAmountText, '0원')
  assert.equal(flat.tone, 'neutral')
})

test('buildTraderHoldingRows — 현재가가 없으면 자리를 지키는 안내문(현재가 확인 중), 평단이 없으면 평단 정보 없음', () => {
  for (const price of [null, undefined]) {
    const [pending] = buildTraderHoldingRows([chartCok], price)
    assert.equal(pending.profitRateText, '—')
    assert.equal(pending.profitAmountText, '현재가 확인 중')
    assert.equal(pending.tone, 'neutral')
    assert.equal(pending.holdingText, '103주 · 평단 3,860원') // 보유 정보는 그대로 보인다
  }

  const [legacy] = buildTraderHoldingRows([legacyCok], 4005)
  assert.equal(legacy.profitRateText, '—')
  assert.equal(legacy.profitAmountText, '평단 정보 없음')
  assert.equal(legacy.holdingText, '5주 · 평단 —')
})

test('buildTraderHoldingRows — 보유 정보 조각: 수량과 평단(단위 포함)이 각각 한 묶음', () => {
  const [legacy] = buildTraderHoldingRows([legacyCok], 4005)
  assert.equal(legacy.quantityText, '5주')
  assert.equal(legacy.averagePriceText, '—')
  const [centi] = buildTraderHoldingRows([{ ...chartCok, averagePriceKrw: 2746.62, quantity: 1234567 }], 2980)
  assert.equal(centi.quantityText, '1,234,567주')
  assert.equal(centi.averagePriceText, '2,746.62원')
  assert.equal(centi.holdingText, '1,234,567주 · 평단 2,746.62원')
})

test('formatTraderHolderCount', () => {
  assert.equal(formatTraderHolderCount(1), '1명이 보유 중이에요')
  assert.equal(formatTraderHolderCount(2), '2명이 보유 중이에요')
})

test('DeepScanTraderHoldingCard — 보유한 트레이더가 없으면 렌더하지 않는다(자리도 차지하지 않는다)', () => {
  assert.equal(render({ holders: [], currentPriceKrw: 4005 }), '')
})

test('DeepScanTraderHoldingCard — 보유 1명: 이름·수량·평단·수익률·평가손익·합계 평가액·원장 링크', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: 4005 })

  assert.ok(html.includes(`aria-label="${TRADER_HOLDING_CARD_LABEL}"`))
  assert.match(html, /1명이 보유 중이에요/)
  assert.match(html, /차트콕/)
  assert.match(html, />103주<\/span> · <span class="[^"]*">평단 3,860원<\/span>/)
  assert.match(html, /\+3\.76%/)
  assert.match(html, /\+14,935원/)
  assert.match(html, /현재가 기준 평가 합계 <\/span>평가 412,515원/)
  assert.match(html, /href="\/ai-trader\/ledger\?trader=chart-cok"/)
  assert.equal((html.match(/data-trader-holding-row=/g) ?? []).length, 1)
  // 수익은 --jaroo-profit 토큰(#266 규율)
  assert.match(html, /text-\[color:var\(--jaroo-profit\)\]/)
})

test('DeepScanTraderHoldingCard — 보유 2명 이상: 원장 순서로 행이 쌓이고 70ms 간격으로 차례로 뜬다', () => {
  const html = render({ holders: [chartCok, financeCok], currentPriceKrw: 4005 })

  assert.match(html, /2명이 보유 중이에요/)
  assert.ok(html.indexOf('차트콕') < html.indexOf('재무콕'))
  assert.match(html, /data-trader-holding-row="chart-cok"[^>]*style="animation-delay:0ms"/)
  assert.match(html, /data-trader-holding-row="finance-cok"[^>]*style="animation-delay:70ms"/)
})

test('DeepScanTraderHoldingCard — 행 지연은 5행에서 멈춘다(그 뒤는 같은 시각에 뜬다)', () => {
  const holders = Array.from({ length: 8 }, (_, index) => ({ slug: `t${index}`, displayName: `트${index}`, quantity: 1, averagePriceKrw: 100, basisKrw: 100 }))
  const html = render({ holders, currentPriceKrw: 110 })
  assert.match(html, /data-trader-holding-row="t4"[^>]*style="animation-delay:280ms"/)
  assert.match(html, /data-trader-holding-row="t7"[^>]*style="animation-delay:280ms"/)
  assert.equal((html.match(/data-trader-holding-row=/g) ?? []).length, 8)
})

test('DeepScanTraderHoldingCard — 현재가 전: 수익률 자리는 대시, 합계 평가액은 숨긴다(계산 못 한 합계를 내보내지 않는다)', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: null })
  assert.match(html, /—/)
  assert.match(html, /현재가 확인 중/)
  assert.doesNotMatch(html, /평가 <!-- -->|평가합계|평가 \d/)
  assert.doesNotMatch(html, /var\(--jaroo-profit\)|var\(--jaroo-loss\)/)
})

test('DeepScanTraderHoldingCard — 손실 행은 --jaroo-loss 토큰', () => {
  const html = render({ holders: [financeCok], currentPriceKrw: 170000 })
  assert.match(html, /-6\.7%/) // 표기는 딥스캔 머리와 같다 — 소수 둘째 자리까지, 끝의 0 은 뺀다
  assert.match(html, /−36,600원/)
  assert.match(html, /text-\[color:var\(--jaroo-loss\)\]/)
  assert.match(html, /평가 510,000원/)
})

test('DeepScanTraderHoldingCard — 특수문자가 든 트레이더 정보는 이스케이프되고 링크는 인코딩된다', () => {
  const html = render({
    holders: [{ slug: 'a&b', displayName: '<b>차</b>', quantity: 1, averagePriceKrw: 1000, basisKrw: 1000 }],
    currentPriceKrw: 1000,
  })
  assert.match(html, /href="\/ai-trader\/ledger\?trader=a%26b"/)
  assert.match(html, /&lt;b&gt;차&lt;\/b&gt;/)
  assert.doesNotMatch(html, /<b>차<\/b>/)
})

test('DeepScanTraderHoldingCard — animateIn=false(첫 페인트부터 있는 카드): 등장 안무 클래스 없이 바로 최종 상태', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: 4005, animateIn: false })
  assert.doesNotMatch(html, /animate-in|starting:grid-rows|transition-\[grid-template-rows\]|animation-delay/)
  assert.doesNotMatch(html, /data-trader-holding-entering/)
  assert.match(html, /grid-rows-\[1fr\]/)
})

test('DeepScanTraderHoldingCard — animateIn 기본값(true): 펼침 전환·@starting-style·카드·행 안무가 모두 붙는다', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: 4005 })
  assert.match(html, /data-trader-holding-card="" data-trader-holding-entering="true"/)
  assert.match(html, /grid-rows-\[1fr\][^"]*transition-\[grid-template-rows\][^"]*starting:grid-rows-\[0fr\]/)
  assert.match(html, /<section[^>]*animate-in fade-in[^"]*fill-mode-both[^"]*animation-duration-420[^"]*ease-\[cubic-bezier\(0\.16,1,0\.3,1\)\][^"]*motion-reduce:animate-none/)
  assert.match(html, /<li[^>]*animate-in fade-in[^"]*slide-in-from-bottom-2/)
  // 움직임 줄이기: 펼침 전환도 끈다
  assert.match(html, /motion-reduce:transition-none/)
})

test('DeepScanTraderHoldingCard — 머리 행: 제목과 합계 평가액이 justify-between 묶음 안에 있어 한 줄이면 양끝, 안 되면 다음 줄', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: 4005 })
  assert.match(html, /<div class="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1"><p class="min-w-0 truncate [^"]*">1명이 보유 중이에요<\/p><p class="whitespace-nowrap [^"]*">/)
})

test('DeepScanTraderHoldingCard — 보유 정보는 "수량"·"평단 N원" 두 묶음으로 그린다(묶음 안에서 줄바꿈되지 않게)', () => {
  const html = render({ holders: [chartCok], currentPriceKrw: 4005 })
  // inline-block 묶음: 줄이 바뀌면 ' · ' 에서 바뀐다
  assert.match(html, /<span class="[^"]*\binline-block\b[^"]*">103주<\/span> · <span class="[^"]*\binline-block\b[^"]*">평단 3,860원<\/span>/)
  const legacy = render({ holders: [legacyCok], currentPriceKrw: 4005 })
  assert.match(legacy, /\binline-block\b[^"]*">5주<\/span> · <span class="[^"]*\binline-block\b[^"]*">평단 —<\/span>/)
})
