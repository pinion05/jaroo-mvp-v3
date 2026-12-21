import test from 'node:test'
import assert from 'node:assert/strict'

import { isPersonaSlug, personaInfoOf, traderProfilePath } from './trader-profile-path'

// 개인 페이지 경로 — 인격 에이전트만 /ai-trader/<slug>, 데모는 목록 딥링크(#408)
test('인격 에이전트(slug p-*)는 개인 페이지, 데모 캐릭터는 목록의 ?trader= 딥링크', () => {
  assert.equal(isPersonaSlug('p-topsungi'), true)
  assert.equal(traderProfilePath('p-topsungi'), '/ai-trader/p-topsungi')
  assert.equal(isPersonaSlug('chart-cok'), false)
  assert.equal(traderProfilePath('chart-cok'), '/ai-trader/ledger?trader=chart-cok')
  assert.equal(traderProfilePath('a&b'), '/ai-trader/ledger?trader=a%26b')
})

test('11인 전부 개인 페이지 경로를 갖고 표시 정보가 있다', () => {
  for (const slug of ['p-topsungi', 'p-dobogi', 'p-jupjupi', 'p-bonjeoni', 'p-kalgachi', 'p-geurimi', 'p-dukshimi', 'p-darami', 'p-sosimi', 'p-dojangi', 'p-mettwigi']) {
    assert.ok(isPersonaSlug(slug), slug)
    assert.equal(personaInfoOf(slug)?.slug, slug)
  }
  assert.equal(personaInfoOf('sosimi'), null)
})
