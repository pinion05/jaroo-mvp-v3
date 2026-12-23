import test from 'node:test'
import assert from 'node:assert/strict'

import universe from './data/instrument-universe.json'

type UniverseEntry = {
  name: string
  code?: string
  ticker?: string
  market: string
  marketTone: string
  kind: string
  locale: string
  aliases?: string[]
}

const entries = universe as UniverseEntry[]
const byCode = new Map(entries.filter((e) => e.locale === 'KR' && e.code).map((e) => [String(e.code).toUpperCase(), e]))
const byTicker = new Map(entries.filter((e) => e.locale === 'US' && e.ticker).map((e) => [String(e.ticker).toUpperCase(), e]))
const normalizeTicker = (value: string) => value.trim().toUpperCase().replace(/[.\s]/g, '-')

test('유니버스 구조 무결성: 필수 필드·허용값·중복 없음', () => {
  assert.ok(entries.length > 20000, `entries=${entries.length}`)
  const seenKr = new Set<string>()
  const seenUs = new Set<string>()
  for (const entry of entries) {
    assert.ok(entry.name && entry.name.trim(), 'name 은 필수')
    assert.ok(['KR', 'US'].includes(entry.locale), `locale=${entry.locale}`)
    assert.ok(['stock', 'etf', 'etn'].includes(entry.kind), `kind=${entry.kind}`)
    assert.ok(['kospi', 'kosdaq', 'etf', 'nasdaq'].includes(entry.marketTone), `marketTone=${entry.marketTone}`)
    assert.ok(['KOSPI', 'KOSDAQ', 'KONEX', 'ETF', 'ETN', 'US'].includes(entry.market), `market=${entry.market}`)
    if (entry.locale === 'KR') {
      assert.ok(entry.code && !entry.ticker, `KR entry needs code only: ${entry.name}`)
      const code = entry.code.toUpperCase()
      assert.ok(!seenKr.has(code), `duplicate KR code ${code}`)
      seenKr.add(code)
    } else {
      assert.ok(entry.ticker && !entry.code, `US entry needs ticker only: ${entry.name}`)
      const ticker = normalizeTicker(entry.ticker)
      assert.ok(!seenUs.has(ticker), `duplicate US ticker ${entry.ticker}`)
      seenUs.add(ticker)
    }
    for (const alias of entry.aliases ?? []) {
      assert.equal(typeof alias, 'string')
      assert.ok(alias.trim(), `blank alias in ${entry.name}`)
      assert.notEqual(alias, entry.name, `alias equals name in ${entry.name}`)
    }
  }
})

test('실제 캡처에서 빠져 있던 종목·개명 종목이 채워졌다(2026-12-23 갱신)', () => {
  // 개명: KIND 현재 상호를 정본으로, 옛 상호는 별칭으로 보존
  const ht = byCode.get('396300')
  assert.equal(ht?.name, 'HT로보틱스')
  assert.ok(ht?.aliases?.includes('세아메카닉스'))

  // 신규 SPAC (알파벳 포함 6자리 코드)
  assert.equal(byCode.get('0205H0')?.name, '에스케이증권제14호기업인수목적')

  // 자진상장폐지 이력(과거 캡처용) — 비올(335890), 대유위니아(071460)
  assert.equal(byCode.get('335890')?.name, '비올')
  assert.equal(byCode.get('071460')?.name, '대유위니아')

  // 한국 ETF/ETN 최신 종목
  assert.equal(byCode.get('488080')?.name, 'TIGER 반도체TOP10레버리지')
  assert.equal(byCode.get('498400')?.name, 'KODEX 200타겟위클리커버드콜')
  assert.equal(byCode.get('530092')?.kind, 'etn')

  // 미국 ETF: SOXL 포함 + 한국어 별칭 + kind etf
  const soxl = byTicker.get('SOXL')
  assert.equal(soxl?.kind, 'etf')
  assert.match(soxl?.name ?? '', /Semiconductor/i)
  assert.ok(soxl?.aliases?.some((alias) => alias.includes('디렉시온')))

  // 기존 미국 ETF 도 kind etf 로 정리(SPY/QQQ)
  assert.equal(byTicker.get('QQQ')?.kind, 'etf')
  assert.equal(byTicker.get('SPY')?.kind, 'etf')

  // 한국어 미국 종목명이 별칭으로 들어와 있다
  assert.ok(byTicker.get('SNDK')?.aliases?.includes('샌디스크'))
  assert.ok(byTicker.get('GOOGL')?.aliases?.includes('알파벳 Class A'))
  assert.ok(byTicker.get('AMD')?.aliases?.some((alias) => alias.includes('어드밴스드')))
})

test('한국 종목·ETF·ETN 개수와 미국 ETF 커버리지가 충분하다', () => {
  const kr = entries.filter((e) => e.locale === 'KR')
  const usEtf = entries.filter((e) => e.locale === 'US' && e.kind === 'etf')
  const usWithKoAlias = entries.filter((e) => e.locale === 'US' && (e.aliases ?? []).some((alias) => /[가-힣]/.test(alias)))
  assert.ok(kr.filter((e) => e.kind === 'stock').length > 4300)
  assert.ok(kr.filter((e) => e.kind === 'etf').length > 1200)
  assert.ok(kr.filter((e) => e.kind === 'etn').length > 400)
  assert.ok(usEtf.length > 5000, `usEtf=${usEtf.length}`)
  assert.ok(usWithKoAlias.length > 7000, `usWithKoAlias=${usWithKoAlias.length}`)
})
