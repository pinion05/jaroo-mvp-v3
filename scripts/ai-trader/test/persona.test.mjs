// 인격 에이전트(11인) 테스트 — 레지스트리 정합성·생성물 동기화·주사위와 강제 지시·뉴스 코드 표기.
// 실행: node --experimental-transform-types --disable-warning=ExperimentalWarning --test scripts/ai-trader/test/persona.test.mjs
// 생성물 갱신: UPDATE_GOLDEN=1 + 위 명령 (persona-seeds.generated.ts · persona-agents.generated.ts)

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { PERSONA_AGENTS, PERSONA_SLUGS, personaSources, buildPersonaCard, RIVALS } from "../personas.mjs";
import { SOURCE_KEYS, SOURCES, annotateNewsCodes, normalizeSourceKeys } from "../sources.mjs";
import { buildEpisodes, positionSignals, evaluateRules, tradingDaysBetween, deepscanBudget, deepscanTriggerMet, renderRulesText, BREAKEVEN_ZONE } from "../discipline.mjs";
import { applyDirectives, buildDecisionTail, buildSharedSystem, getPersonaSources } from "../turns.mjs";
import { buildDump } from "../dump-builder.mjs";
import { DEFAULT_CHARACTERS } from "../../../packages/ai-trader/src/characters.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..", "..", "..");
const seq = (...vals) => { let i = 0; return () => vals[i++ % vals.length]; };
const order = (at, side, qty, px, pnl = null, afterQty = 0, afterAvg = 0) => ({ at, side, symbol: "005930", name: "삼성전자", quantity: qty, executedPriceKrw: px, realizedPnlKrw: pnl, positionAfter: { quantity: afterQty, avgPriceCenti: afterAvg * 100 } });
const SIG = (o = {}) => ({ symbol: "005930", name: "삼성전자", pnlPct: -5.4, tradingDaysHeld: 8, openDate: "2026-12-10", avgDowns: 0, addOns: 0, fromHighPct: null, minPnlPct: -6, ...o });
const topsungi = PERSONA_AGENTS["p-topsungi"];

// ---------------------------------------------------------------- 레지스트리·생성물

test("11인 레지스트리 — slug 고유·소스 실재·뉴스 공통 피드·규칙 수치 범위·시드와 표시명 일치", () => {
  assert.equal(PERSONA_SLUGS.length, 11);
  assert.equal(new Set(PERSONA_SLUGS).size, 11);
  const names = PERSONA_SLUGS.map((s) => PERSONA_AGENTS[s].name);
  assert.equal(new Set(names).size, 11, "표시명 중복");
  for (const slug of PERSONA_SLUGS) {
    const a = PERSONA_AGENTS[slug];
    assert.ok(slug.startsWith("p-"));
    assert.equal(a.slug, slug);
    for (const k of a.sources) assert.ok(SOURCE_KEYS.includes(k), `${slug} 소스 ${k} 없음`);
    const src = personaSources(a);
    assert.equal(src.at(-1), "news", "뉴스는 공통 피드로 맨 뒤");
    assert.deepEqual([...new Set(src)], src);
    assert.ok(buildPersonaCard(a).includes("[매도 · 손절 원칙"));
    for (const r of Object.values(a.rules)) {
      for (const f of ["keep", "exit", "p"]) if (r[f] != null) assert.ok(r[f] >= 0 && r[f] <= 1, `${slug}.${f}=${r[f]}`);
    }
    assert.ok(["often", "sometimes", "rare"].includes(a.deepscan.tier));
    const seed = DEFAULT_CHARACTERS.find((c) => c.slug === slug);
    assert.ok(seed, `시드 ${slug} 없음`);
    assert.equal(seed.displayName, a.name);
    assert.equal(seed.initialCashKrw, 10_000_000);
    assert.deepEqual(getPersonaSources(slug), src);
  }
  for (const [a, b] of RIVALS) assert.ok(PERSONA_AGENTS[a] && PERSONA_AGENTS[b]);
  // 데모 7인은 그대로
  for (const s of ["chart-cok", "news-cok", "finance-cok", "volume-cok", "drop-cok", "disclosure-cok", "sosimi"]) assert.ok(DEFAULT_CHARACTERS.some((c) => c.slug === s));
  assert.equal(buildSharedSystem("p-kalgachi").includes("'칼같이'"), true);
  assert.throws(() => buildSharedSystem("p-nobody"), /알 수 없는 페르소나/);
});

test("생성물 동기화 — persona-seeds.generated.ts · persona-agents.generated.ts", async () => {
  const gen = (flag, rel) => {
    const out = execFileSync(process.execPath, [path.join(__dirname, "..", "personas.mjs"), flag], { encoding: "utf8" });
    const file = path.join(ROOT, rel);
    if (process.env.UPDATE_GOLDEN) return fs.writeFile(file, out).then(() => out);
    return fs.readFile(file, "utf8").then((cur) => { assert.equal(cur, out, `${rel} 가 personas.mjs 와 다릅니다 — UPDATE_GOLDEN=1 로 재생성`); return out; });
  };
  await gen("--ts-seeds", "packages/ai-trader/src/persona-seeds.generated.ts");
  await gen("--ts-web", "src/lib/ai-trader/persona-agents.generated.ts");
});

// ---------------------------------------------------------------- 달력·원장 → 시그널

test("거래일 수 — 주말·공휴일 제외", () => {
  assert.equal(tradingDaysBetween("2026-12-14", "2026-12-18"), 4);
  assert.equal(tradingDaysBetween("2026-12-11", "2026-12-14"), 1); // 금 → 월
  assert.equal(tradingDaysBetween("2026-12-24", "2026-12-28"), 1); // 12/25 성탄절 · 주말 제외 → 12/28(월) 1일
  assert.equal(tradingDaysBetween("2026-12-18", "2026-12-18"), 0);
});

test("에피소드 — 진입일·물타기/불타기 구분·손절 이력·전량 매도 후 새 에피소드", () => {
  const eps = buildEpisodes([
    order("2026-12-01T16:00:00+09:00", "buy", 5, 70000, null, 5, 70000),
    order("2026-12-02T16:00:00+09:00", "buy", 5, 60000, null, 10, 65000),   // 평단보다 싸게 → 물타기
    order("2026-12-03T16:00:00+09:00", "buy", 2, 70000, null, 12, 65833.33), // 평단보다 비싸게 → 불타기
    order("2026-12-04T16:00:00+09:00", "sell", 12, 50000, -190000, 0, 0),    // 손절
    order("2026-12-10T16:00:00+09:00", "buy", 3, 51000, null, 3, 51000),     // 재매수 → 새 에피소드
  ]);
  const e = eps.get("005930");
  assert.equal(e.openDate, "2026-12-10");
  assert.equal(e.avgDowns, 0);
  assert.equal(e.stopped, true);
  assert.equal(e.closed, false);
  const s = positionSignals({ position: { code: "005930", name: "삼성전자", avgPriceKrw: 51000, quantity: 3 }, priceKrw: 48450, episode: e, asOf: "2026-12-18" });
  assert.equal(s.pnlPct.toFixed(1), "-5.0");
  assert.equal(s.tradingDaysHeld, 6);
  const withLows = positionSignals({ position: { code: "005930", name: "삼성전자", avgPriceKrw: 51000, quantity: 3 }, priceKrw: 50500, episode: e, asOf: "2026-12-18", lows: [{ date: "20261205", low: 49000 }, { date: "20261211", low: 46000 }, { date: "20261215", low: 47000 }] });
  assert.equal(withLows.minPnlPct.toFixed(1), "-9.8", "진입일(12/10) 이후 저가만");
});

// ---------------------------------------------------------------- 주사위 + 강제 지시

test("손절 규칙 — 주사위가 keep 이면 판다, 아니면 팔 수 없다(양쪽 강제)", () => {
  const kept = evaluateRules(topsungi, { signals: SIG() }, { random: seq(0.2) });
  assert.equal(kept.rule.id, "stop");
  assert.equal(kept.draw, "kept");
  assert.equal(kept.action, "sell");
  assert.match(kept.text, /오늘 판다\. 전량 매도하라/);
  const wav = evaluateRules(topsungi, { signals: SIG() }, { random: seq(0.9) });
  assert.equal(wav.draw, "wavered");
  assert.equal(wav.action, "hold");
  assert.match(wav.text, /오늘은 팔지 않는다\. 매도는 불가능하다/);
  assert.equal(evaluateRules(topsungi, { signals: SIG({ pnlPct: -2 }) }, { random: seq(0.9) }).rule.id, "breakeven");
  assert.equal(evaluateRules(topsungi, { signals: SIG({ pnlPct: -7 }) }, { random: seq(0.9) }).rule.id, "stop");
});

test("실험과 같은 확률 — 1000회 주사위면 지킴 비율이 keep 에 수렴하고, 지키면 항상 매도다", () => {
  let seed = 42; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
  let kept = 0; const N = 4000;
  for (let k = 0; k < N; k++) {
    const r = evaluateRules(topsungi, { signals: SIG() }, { random: rnd });
    assert.equal(r.action, r.draw === "kept" ? "sell" : "hold");
    if (r.draw === "kept") kept++;
  }
  assert.ok(Math.abs(kept / N - 0.3) < 0.03, `지킴 비율 ${kept / N}`);
});

test("공통 강제 정리 — -30% 또는 60거래일이면 주사위 없이 전량 매도", () => {
  assert.equal(evaluateRules(PERSONA_AGENTS["p-kalgachi"], { signals: SIG({ pnlPct: -31 }) }, { random: seq(0.99) }).rule.id, "forcedLiquidation");
  assert.equal(evaluateRules(PERSONA_AGENTS["p-dukshimi"], { signals: SIG({ pnlPct: -2, tradingDaysHeld: 61 }) }, { random: seq(0.99) }).rule.id, "forcedLiquidation");
});

test("본전 근처 — 에피소드당 한 번: 안 팔기로 하면 그 뒤로는 재물림 기록만 남는다", () => {
  const bonjeoni = PERSONA_AGENTS["p-bonjeoni"];
  const inZone = SIG({ pnlPct: 1, tradingDaysHeld: 20 }); // 본전 근처이되 +3% 익절 전
  const stay = evaluateRules(bonjeoni, { signals: inZone }, { random: seq(0.9) });
  assert.equal(stay.rule.id, "breakeven");
  assert.equal(stay.action, "hold");
  const journal = [{ symbol: "005930", createdAt: "2026-12-17T16:00:00+09:00", fact: { rule: { id: "breakeven", draw: "wavered" } } }];
  const sticky = evaluateRules(bonjeoni, { signals: inZone }, { random: seq(0.01), journal });
  assert.equal(sticky.action, null);
  assert.match(sticky.note, /재물림/);
  // 산 다음 날 +1% 처럼 "물린 적 없는" 본전 근처에서는 발화하지 않는다(기계 루프 방지)
  assert.equal(evaluateRules(topsungi, { signals: SIG({ pnlPct: 1, minPnlPct: 0.5 }) }, { random: seq(0.01) }), null);
  assert.equal(evaluateRules(topsungi, { signals: SIG({ pnlPct: 1, minPnlPct: null }) }, { random: seq(0.01) }), null, "일봉이 없으면 저널 근거가 없는 한 발화 안 함");
  assert.equal(evaluateRules(topsungi, { signals: SIG({ pnlPct: 1, minPnlPct: null }) }, { random: seq(0.01), journal: [{ symbol: "005930", createdAt: "2026-12-12T16:45:00+09:00", fact: { signals: { pnlPct: -4 } } }] }).rule.id, "breakeven");
  // 팔기로 했는데 주문이 못 나갔면 다시 판다
  const retry = evaluateRules(bonjeoni, { signals: inZone }, { random: seq(0.99), journal: [{ symbol: "005930", createdAt: "2026-12-17T16:00:00+09:00", fact: { rule: { id: "breakeven", draw: "kept" } } }] });
  assert.equal(retry.action, "sell");
  // +3% 익절이 본전 규칙보다 먼저
  assert.equal(evaluateRules(bonjeoni, { signals: SIG({ pnlPct: 3.2, tradingDaysHeld: 20 }) }, { random: seq(0.5) }).rule.id, "takeProfit");
});

test("물타기 — 한도 내 습관 주사위, 한도 초과면 넘김 주사위, 계산형 금액(본전이)", () => {
  const jup = PERSONA_AGENTS["p-jupjupi"];
  const buy = evaluateRules(jup, { signals: SIG({ pnlPct: -6, avgDowns: 1 }), position: { quantity: 10, avgPriceKrw: 10000 }, priceKrw: 9400 }, { random: seq(0.1) });
  assert.equal(buy.rule.id, "avgDown");
  assert.equal(buy.action, "buy");
  assert.equal(buy.amountKrw, undefined, "줍줍이는 금액을 LLM 에게");
  const noBuy = evaluateRules(jup, { signals: SIG({ pnlPct: -6, avgDowns: 1 }) }, { random: seq(0.9) });
  assert.equal(noBuy.action, "hold");
  assert.equal(noBuy.buyBlocked, true);
  const over = evaluateRules(jup, { signals: SIG({ pnlPct: -6, avgDowns: 3 }) }, { random: seq(0.1) });
  assert.equal(over.rule.id, "overshoot");
  assert.equal(over.action, "buy");
  assert.equal(evaluateRules(jup, { signals: SIG({ pnlPct: -6, avgDowns: 3 }) }, { random: seq(0.9) }).buyBlocked, true);
  const calc = evaluateRules(bonjeoniAvg(), { signals: SIG({ pnlPct: -25, avgDowns: 0 }), position: { quantity: 40, avgPriceKrw: 10000 }, priceKrw: 7500 }, { random: seq(0.5) });
  assert.equal(calc.action, "buy");
  assert.ok(calc.amountKrw > 250000 && calc.amountKrw < 290000, `평단 -15% 이내로 당기는 금액 ${calc.amountKrw}`);
  assert.match(calc.text, /약 [\d,]+원/);
});
const bonjeoniAvg = () => PERSONA_AGENTS["p-bonjeoni"];

test("산 이유 소멸(② 소멸)·악재 공시·배당 삭감·기한 매매", () => {
  const dobogi = PERSONA_AGENTS["p-dobogi"];
  assert.equal(evaluateRules(dobogi, { signals: SIG({ pnlPct: -2 }), thesisDropped: true }, { random: seq(0.2) }).action, "sell");
  assert.equal(evaluateRules(dobogi, { signals: SIG({ pnlPct: -2 }), thesisDropped: true }, { random: seq(0.9) }).action, "hold");
  assert.equal(evaluateRules(dobogi, { signals: SIG({ pnlPct: -2 }), thesisDropped: false }, { random: seq(0.9) }).rule.id, "breakeven");
  const dojang = PERSONA_AGENTS["p-dojangi"];
  assert.equal(evaluateRules(dojang, { signals: SIG({ pnlPct: -2, tradingDaysHeld: 12 }), badDisclosure: true }, { random: seq(0.99) }).rule.id, "badDisclosure");
  assert.equal(evaluateRules(dojang, { signals: SIG({ pnlPct: -2, tradingDaysHeld: 12 }) }, { random: seq(0.2) }).rule.id, "timeStop");
  const darami = PERSONA_AGENTS["p-darami"];
  assert.equal(evaluateRules(darami, { signals: SIG({ pnlPct: -2 }), dividendCut: true }, { random: seq(0.99) }).action, "sell");
  assert.equal(evaluateRules(darami, { signals: SIG({ pnlPct: -12 }), dividendCut: false }, { random: seq(0.0) }).action, "hold", "다람이 손절 keep 0");
});

test("강제 지시 적용 — LLM 이 거스르면 실행 계층이 바로잡는다", () => {
  const holdings = [{ code: "005930" }];
  const sell = { signals: SIG(), rule: { id: "stop", keep: 0.3 }, draw: "kept", action: "sell", text: "x" };
  const out = applyDirectives([{ code: "005930", action: "hold", reason: "조금만 더" }], [sell], holdings);
  assert.equal(out[0].action, "sell");
  assert.equal(out[0].sellRatio, 1.0);
  assert.equal(out[0].forced, "stop:kept");
  assert.equal(out[0].reason, "조금만 더");
  // LLM 이 응답에 없던 종목이라도 판다
  const added = applyDirectives([], [sell], holdings);
  assert.equal(added.length, 1);
  assert.equal(added[0].action, "sell");
  const hold = { ...sell, draw: "wavered", action: "hold", text: "y" };
  const held = applyDirectives([{ code: "005930", action: "sell", sellRatio: 1, reason: "선 넘었다" }, { code: "000660", action: "buy", amountKrw: 100000 }], [hold], holdings);
  assert.equal(held[0].action, "hold");
  assert.equal(held[0].sellRatio, undefined);
  assert.equal(held[1].action, "buy", "다른 종목은 그대로");
  const blocked = applyDirectives([{ code: "005930", action: "buy", amountKrw: 100000, reason: "한 번만 더" }], [{ ...hold, action: null, buyBlocked: true }], holdings);
  assert.equal(blocked[0].action, "hold");
  assert.deepEqual(applyDirectives([{ code: "005930", action: "buy" }], [{ ...hold, action: null, buyBlocked: true }], holdings).length, 1);
  assert.deepEqual(applyDirectives([{ code: "005930", action: "buy", amountKrw: 5 }], [], holdings)[0], { code: "005930", action: "buy", amountKrw: 5 });
  const forcedBuy = { signals: SIG(), rule: { id: "avgDown", keep: 1 }, draw: "kept", action: "buy", amountKrw: 260000, text: "z" };
  assert.equal(applyDirectives([], [forcedBuy], holdings)[0].amountKrw, 260000);
});

test("⑤ 꼬리 — 강제 지시·기록 블록이 ⑤ 지시문 바로 앞에 싣는다", () => {
  const tail = buildDecisionTail({ interest: { parsed: {} }, advices: [], account: { cashKrw: 1 }, memory: { lines: [] }, scanCodes: ["005930"], holdings: [], prices: [], directives: ["삼성전자(005930): 오늘 판다."], notes: ["재물림 중"] });
  const iD = tail.indexOf("[오늘의 결정 — 시스템이 정했다. 바꿀 수 없다]");
  const iN = tail.indexOf("[네 기록 — 사실]");
  const i5 = tail.indexOf("[⑤ 매매 결정 — 반드시 마지막에 출력]");
  assert.ok(iN < iD && iD < i5);
  const plain = buildDecisionTail({ interest: { parsed: {} }, advices: [], account: { cashKrw: 1 }, memory: { lines: [] }, scanCodes: ["005930"], holdings: [], prices: [] });
  assert.ok(!plain.includes("오늘의 결정") && !plain.includes("네 기록"), "데모 경로 꼬리는 그대로");
});

// ---------------------------------------------------------------- 딥스크린 등급

test("딥스크린 등급 — 1턴·월 상한과 '쓰는 순간' 트리거", () => {
  assert.equal(deepscanBudget(PERSONA_AGENTS["p-kalgachi"], { used30d: 0 }).allowed, 1);
  assert.equal(deepscanTriggerMet(PERSONA_AGENTS["p-kalgachi"], SIG({ pnlPct: -20 })), false, "칼같이는 트리거 없음 → 안 쓴다");
  const darami = PERSONA_AGENTS["p-darami"];
  assert.equal(deepscanTriggerMet(darami, SIG({ pnlPct: -9 })), true);
  assert.equal(deepscanTriggerMet(darami, SIG({ pnlPct: -2 })), false);
  assert.equal(deepscanTriggerMet(darami, null, { isNew: true }), false);
  assert.equal(deepscanBudget(darami, { used30d: 8 }).allowed, 0, "월 상한 소진");
  assert.equal(deepscanTriggerMet(PERSONA_AGENTS["p-dobogi"], null, { isNew: true }), true, "돋보기는 신규 픽 검증");
  assert.equal(deepscanTriggerMet(PERSONA_AGENTS["p-jupjupi"], SIG({ pnlPct: -3 })), true, "줍줍이 물타기 직전(-5+3)");
  assert.equal(deepscanTriggerMet(PERSONA_AGENTS["p-dukshimi"], SIG({ pnlPct: -2, tradingDaysHeld: 12 })), true);
});

// ---------------------------------------------------------------- 뉴스 종목코드 표기

test("뉴스 코드 표기 — 다른 소스 종목만, 조사는 허용, 라틴 이름 뒤 한글은 다른 종목, 원본 불변", () => {
  const names = new Map([["삼성전자", "005930"], ["SK", "011790"], ["케이아이엔엑스", "093320"], ["대상", "003120"]]);
  const articles = [
    { text: "삼성전자가 HBM4 양산. SK하이닉스도 따라갔다." },
    { text: "케이아이엔엑스 신규 수주. 대상은 하락. 미등장종목 급등." },
    { text: "관련 없는 기사" },
  ];
  const out = annotateNewsCodes(articles, names);
  assert.equal(out[0].text, "삼성전자(005930)가 HBM4 양산. SK하이닉스도 따라갔다.");
  assert.equal(out[1].text, "케이아이엔엑스(093320) 신규 수주. 대상은 하락. 미등장종목 급등.");
  assert.equal(out[2], articles[2]);
  assert.equal(articles[0].text, "삼성전자가 HBM4 양산. SK하이닉스도 따라갔다.", "입력 불변");
  assert.equal(annotateNewsCodes(articles, null), articles);
  const dump = buildDump({ sources: ["volume", "news"], sourceData: { volumeRows: [], articles }, holdings: [], asOf: "2026-12-18", annotate: names });
  assert.match(dump.text, /삼성전자\(005930\)가/);
});

test("소스 레지스트리 — 인격용 소스 3개는 레거시 label/slug 없음, 키 정규화 통과", () => {
  for (const k of ["surge", "largecap", "dividend"]) {
    assert.ok(SOURCE_KEYS.includes(k));
    assert.equal(SOURCES[k].label, undefined);
    assert.equal(SOURCES[k].slug, undefined);
    assert.equal(typeof SOURCES[k].title, "string");
    assert.equal(typeof SOURCES[k].evidence, "function");
    assert.equal(SOURCES[k].count({}), 0);
  }
  assert.deepEqual(normalizeSourceKeys(["surge", "news"]), ["surge", "news"]);
  assert.match(renderRulesText(topsungi.rules), /열 번 중 3 번\(30%\)만 지킨다/);
});

