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
import { SOURCE_KEYS, SOURCES, annotateNewsCodes, normalizeSourceKeys, extractNewsStocks, newsStockEvidence } from "../sources.mjs";
import { buildEpisodes, positionSignals, evaluateRules, tradingDaysBetween, deepscanBudget, deepscanTriggerMet, renderRulesText, BREAKEVEN_ZONE } from "../discipline.mjs";
import { applyDirectives, buildDecisionTail, buildSharedSystem, buildTurnSystem, getPersonaSources } from "../turns.mjs";
import { buildDump, serializeNewsStocksSection } from "../dump-builder.mjs";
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
  const retry = evaluateRules(bonjeoni, { signals: inZone }, { random: seq(0.99), journal: [{ symbol: "005930", createdAt: "2026-12-17T16:00:00+09:00", orderStatus: "failed", fact: { rule: { id: "breakeven", draw: "kept", action: "sell" } } }] });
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
  // 다람이 손절 keep 0 → 무조건 흔들린다. 흔들린 뒤 물타기(60%)까지 흔들리면 버틴다
  const daramiHold = evaluateRules(darami, { signals: SIG({ pnlPct: -12 }), dividendCut: false }, { random: seq(0.99) });
  assert.equal(daramiHold.action, "hold");
  assert.equal(daramiHold.rule.id, "stop");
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

// ---------------------------------------------------------------- 뉴스 종목 — 내 소스로 확인

test("뉴스 종목 뽑기 — 유니버스 전체 이름, 경계 규칙, 2글자는 잘 아는 종목만, 기사당 1회, 언급 많은 순", () => {
  const names = new Map([
    ["삼성전자", "005930"], ["현대차", "005380"], ["현대자동차", "005380"], ["SK하이닉스", "000660"], ["SK", "034730"],
    ["기아", "000270"], ["남성", "004270"], ["대상", "001680"], ["증권", "001510"], ["AI", "357880"],
  ]);
  const articles = [
    { text: "삼성전자가 HBM4 양산. 현대차도 좋다. 남성 의류 매출이 늘었다. 증권사들이 목표가 올렸다. AI 시대." },
    { text: "삼성전자우가 급등, 기아가 발표했다. 대상은 하락." },
    { text: "SK하이닉스와 SK·삼성전자가 함께 간다. 삼성전자, 삼성전자." },
    { text: "관련 없는 기사" },
  ];
  const { stocks, matched, all } = extractNewsStocks(articles, names);
  assert.equal(matched, 5);
  assert.deepEqual(stocks.map((x) => [x.code, x.name, x.articleNos]), [
    ["005930", "삼성전자", [1, 3]],
    ["000270", "기아", [2]],
    ["000660", "SK하이닉스", [3]],
    ["005380", "현대차", [1]],
    ["034730", "SK", [3]],
  ]);
  // 라틴 이름 뒤에 한글이 붙으면 다른 이름으로 본다(표기 규칙과 동일) — "SK가" 는 뽑지 않는다
  assert.equal(extractNewsStocks([{ text: "SK가 발표했다. LG전자도 함께." }], names).matched, 0);
  // 일반어와 겹치는 2글자(남성)·블랙리스트(대상)·2글자 별칭(증권·AI)는 뽑지 않고, 더 긴 이름 안쪽(SK→SK하이닉스)도 아니다
  assert.equal(stocks.some((x) => ["004270", "001680", "001510", "357880"].includes(x.code)), false);
  assert.equal(extractNewsStocks(articles, names, { max: 2 }).stocks.length, 2);
  assert.equal(all.length, 5, "all 은 전체(기사 본문 코드 표기용)");
  assert.equal(extractNewsStocks(articles, names, { max: 2 }).matched, 5, "max 는 블록에 싣는 수만 자른다");
  assert.equal(extractNewsStocks(articles, names, { max: 2 }).all.length, 5);
  assert.deepEqual(extractNewsStocks([], names), { stocks: [], matched: 0, all: [] });
  assert.deepEqual(extractNewsStocks(articles, null), { stocks: [], matched: 0, all: [] });
});

test("[뉴스 종목 — 내 소스로 확인] — 소스는 내 것만, 차트는 당일 전체 순위에서, 리스트 밖은 'N위 밖'", () => {
  const stocks = [
    { code: "000660", name: "SK하이닉스", names: ["SK하이닉스"], articleNos: [1, 4] },
    { code: "005930", name: "삼성전자", names: ["삼성전자"], articleNos: [2] },
  ];
  const sourceData = {
    volumeRows: [],
    chartRows: [],
    chartLookup: [{ no: 127, symbol: "000660", rank: 78.2, top: { kind: "하강 쐐기", direction: "상승", status: "확정", score: 81 }, bias: "상승 우위", net: 85.8, trend_label: "상승 정배열", above_ma20: true, vr20: 1.2, vol_streak: 0, change_pct: -1.5 }],
    financeLookup: [{ no: 887, code: "005930", score: 41.25, grade: "B" }],
  };
  const [head, intro, l1, l2] = serializeNewsStocksSection(stocks, ["volume", "chart", "news"], sourceData).split("\n");
  assert.equal(head, "## 뉴스 종목 — 내 소스로 확인");
  assert.match(intro, /네 소스\(\[거래량\] \[차트\]\)/, "뉴스는 기사 번호로 이미 있어 제외");
  assert.equal(l1, "[1] SK하이닉스(000660) · 기사 1,4(2건) · [거래량] 배율 1.20배 · 평균 초과 0일 · 전일 -1.50% · [차트] 패턴 종합 78.2점(전체 127위) · 하강 쐐기(상승·확정 81.0) · 상승 우위 85.8 · 상승 정배열 · MA20 위");
  assert.equal(l2, "[2] 삼성전자(005930) · 기사 2(1건) · [거래량] 거래량 상위 밖 · [차트] 패턴 종합 500위 밖");

  // 실시간으로 채운 행(live)은 전체 순위 대신 "상위 500 밖" — 점수·패턴·거래량은 상위 목록 행과 같은 조건이다
  const live = serializeNewsStocksSection([stocks[1]], ["volume", "chart", "news"], { ...sourceData, chartLookup: [
    ...sourceData.chartLookup,
    { live: true, symbol: "005930", rank: 26.2, no: null, top: { kind: "하강 쐐기", direction: "상승", status: "확정", score: 39.8, active: true }, bias: "중립", net: 51.6, trend_label: "혼조", above_ma20: true, vr20: 4.53, vol_streak: 2, change_pct: 15.41 },
  ] }).split("\n");
  assert.equal(live[2], "[1] 삼성전자(005930) · 기사 2(1건) · [거래량] 배율 4.53배 · 평균 초과 2일 · 전일 +15.41% · [차트] 패턴 종합 26.2점(상위 500 밖) · 하강 쐐기(상승·확정 39.8) · 중립 51.6 · 혼조 · MA20 위");

  // 차트를 보지 않는 트레이더(다람이: dividend·disclosure)의 블록엔 패턴 점수가 없다 — sourceData 에 chartLookup 이 있어도
  const darami = serializeNewsStocksSection(stocks, ["dividend", "disclosure", "news"], { ...sourceData, dividendRows: [], disclosureItems: [], disclosureLookup: [{ no: 3, code: "005930", score: -8, events: [{ report_nm: "주요사항보고서(유상증자)" }] }] });
  assert.equal(darami.includes("[차트]"), false);
  assert.equal(darami.includes("[거래량]"), false);
  assert.match(darami, /^\[1\] SK하이닉스\(000660\) · 기사 1,4\(2건\) · \[배당\] 배당 공시 없음\(10거래일\) · \[공시\] 공시 점수 없음\(10거래일\)$/m);
  assert.match(darami, /^\[2\] 삼성전자\(005930\) · 기사 2\(1건\) · \[배당\] 배당 공시 없음\(10거래일\) · \[공시\] 공시 -8 · 전체 3위 · 유상증자$/m);

  // 오늘 가져오지 않은 소스는 줄 자체가 없다 · 종목이 없으면 제목만
  assert.equal(newsStockEvidence("finance", { code: "005930" }, {}), null);
  assert.equal(serializeNewsStocksSection([], ["chart", "news"], {}), "## 뉴스 종목 — 내 소스로 확인");
});

test("system 접두 — 공통 뉴스 블록을 카드 앞에 두면 캐릭터 간 접두가 같아진다, ②⑤ 는 같은 함수로 만든다", () => {
  const a = buildTurnSystem("p-topsungi");
  assert.equal(a, buildSharedSystem("p-topsungi"), "접두가 없으면 기존 system 그대로");
  assert.equal(a.indexOf("너는 jaroo"), 0, "기존: 카드로 시작 → 캐릭터 간 공유 접두 0");
  const P = "## 소스 — 뉴스 기사 [news]\n\n[1]\n기사…";
  const pa = buildTurnSystem("p-topsungi", P), pb = buildTurnSystem("p-kalgachi", P);
  assert.ok(pa.startsWith(`${P}\n\n`) && pb.startsWith(`${P}\n\n`), "공통 뉴스가 접두 → 카드가 달라도 그만큼은 같다");
  assert.equal(pa.slice(P.length + 2), a, "카드·규칙은 기존 바이트 그대로 뒤에 붙는다");
  // 뉴스를 뺀 user 덤프 — 소스가 하나여도 헤더를 단다(지시문이 "## 소스 —" 헤더를 찾는다)
  const one = buildDump({ sources: ["drop"], sourceData: { dropRows: [{ no: 1, symbol: "032350", name: "롯데관광개발", market: "KOSDAQ", vr20: 6.83, vol_streak: 1, change_pct: -18.65, value_mn: 41400, close: 21250, trend_label: "하락", above_ma20: false, bullish_count: 0, patterns: 6, bearish_count: 1, top: null }] }, holdings: [], asOf: "2026-12-22", alwaysHeader: true });
  assert.ok(one.text.startsWith("## 소스 — 급락 종목 [drop]\n\n[1] 롯데관광개발"));
  const onePlain = buildDump({ sources: ["drop"], sourceData: one.meta ? {} : {}, holdings: [], asOf: "2026-12-22" });
  assert.ok(!onePlain.text.startsWith("## 소스 —"), "옵션 없으면 기존 단일 소스 포맷(헤더 없음) 그대로");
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

// ---------------------------------------------------------------- 리뷰 수정 회귀(2026-12-21)

test("존버 모드 — 기록은 fact.deepscan.jongsu 에 있고, 목표일이 지나면 정리한다", () => {
  const dukshimi = PERSONA_AGENTS["p-dukshimi"];
  const s = SIG({ pnlPct: -4, tradingDaysHeld: 25, openDate: "2026-11-10" });
  const journal = [{ symbol: "005930", createdAt: "2026-12-11T16:45:00+09:00", fact: { deepscan: { used: true, tier: "often", jongsu: { targetPrice: 864000, heroScore: 52, deadlineDate: "2026-12-18", setAt: "2026-12-11" } } } }];
  assert.equal(evaluateRules(dukshimi, { signals: s, asOf: "2026-12-17" }, { random: seq(0.99), journal })?.rule.id !== "jongsuDeadline", true);
  assert.equal(evaluateRules(dukshimi, { signals: s, asOf: "2026-12-18" }, { random: seq(0.99), journal }).rule.id, "jongsuDeadline");
});

test("강제 매수는 LLM 의 매도 결정을 이긴다 — 로그와 주문이 어긋나지 않게", () => {
  const forcedBuy = { signals: SIG(), rule: { id: "avgDown", keep: 1 }, draw: "kept", action: "buy", amountKrw: 260000, text: "z" };
  const [d] = applyDirectives([{ code: "005930", action: "sell", sellRatio: 1, reason: "그래도 팔자" }], [forcedBuy], [{ code: "005930" }]);
  assert.equal(d.action, "buy");
  assert.equal(d.sellRatio, undefined);
  assert.equal(d.amountKrw, 260000);
  assert.equal(d.status, "existing");
});

test("손절선 ≥ 물타기선인 캐릭터 — 손절을 놓친 날 물타기를 뽑는다(도달 불능 코드 해소)", () => {
  const ids = new Set();
  for (const [agent, pnl] of [[PERSONA_AGENTS["p-geurimi"], -8.5], [PERSONA_AGENTS["p-dukshimi"], -10.5], [PERSONA_AGENTS["p-dojangi"], -5.5]]) {
    let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 2 ** 32; };
    for (let k = 0; k < 200; k++) ids.add(evaluateRules(agent, { signals: SIG({ pnlPct: pnl, avgDowns: 0 }) }, { random: rnd }).rule.id);
  }
  assert.ok(ids.has("stop"), "손절 발화");
  assert.ok(ids.has("avgDown"), "물타기 발화");
  const geurimi = PERSONA_AGENTS["p-geurimi"];
  const bothWaver = evaluateRules(geurimi, { signals: SIG({ pnlPct: -8.5 }) }, { random: seq(0.99, 0.99) });
  assert.equal(bothWaver.rule.id, "stop");
  assert.equal(bothWaver.action, "hold");
  const buyAfterWaver = evaluateRules(geurimi, { signals: SIG({ pnlPct: -8.5 }) }, { random: seq(0.99, 0.1) });
  assert.equal(buyAfterWaver.rule.id, "avgDown");
  assert.equal(buyAfterWaver.action, "buy");
});

test("판다고 정했는데 주문이 못 나갔으면 다음 날 주사위를 다시 뽑지 않고 판다", () => {
  const journal = [{ symbol: "005930", createdAt: "2026-12-19T16:45:00+09:00", orderStatus: "failed", fact: { rule: { id: "stop", draw: "kept", action: "sell" } } }];
  const r = evaluateRules(topsungi, { signals: SIG() }, { random: seq(0.99), journal });
  assert.equal(r.rule.id, "stop");
  assert.equal(r.draw, "kept");
  assert.equal(r.action, "sell");
});

test("시세 없음 — 0% 로 위장하지 않고 가격 규칙을 제외한다. 기한·강제 정리(일수)는 그대로", () => {
  const s = positionSignals({ position: { code: "005930", name: "삼성전자", avgPriceKrw: 10000, quantity: 3 }, priceKrw: null, episode: { openDate: "2026-12-01", avgDowns: 0, addOns: 0 }, asOf: "2026-12-18" });
  assert.equal(s.pnlPct, null);
  assert.equal(s.priceMissing, true);
  assert.equal(evaluateRules(topsungi, { signals: { ...SIG(), pnlPct: null } }, { random: seq(0.01) }), null);
  assert.equal(evaluateRules(PERSONA_AGENTS["p-dojangi"], { signals: { ...SIG(), pnlPct: null, tradingDaysHeld: 12 } }, { random: seq(0.1) }).rule.id, "timeStop");
  assert.equal(evaluateRules(PERSONA_AGENTS["p-dukshimi"], { signals: { ...SIG(), pnlPct: null, tradingDaysHeld: 61 } }, { random: seq(0.9) }).rule.id, "forcedLiquidation");
});

test("대형주 시가총액 — 네이버 marketValue(억원) 를 조 단위로 그린다(100배 오류 회귀)", () => {
  const t = SOURCES.largecap.serialize({ largecapRows: [{ no: 1, name: "삼성전자", symbol: "005930", market: "KOSPI", close: 182400, change_pct: 2.41, valueMn: 1068115100 }] });
  assert.match(t, /시가총액 1,068조 · 전일 \+2\.41% · 종가 182,400/);
  const mid = SOURCES.largecap.serialize({ largecapRows: [{ no: 2, name: "SK하이닉스", symbol: "000660", market: "KOSPI", close: 1241500, change_pct: 1.35, valueMn: 877491100 }] });
  assert.match(mid, /시가총액 877조/);
  assert.match(SOURCES.largecap.serialize({ largecapRows: [{ no: 3, name: "중형주", symbol: "000080", market: "KOSPI", close: 5000, change_pct: -0.5, valueMn: 500000 }] }), /시가총액 5,000억/);
});

test("뉴스 코드 표기 — 한글이 이어지는 더 긴 이름은 표기하지 않는다", () => {
  const names = new Map([["삼성전자", "005930"], ["포스코", "005490"], ["HD현대", "006260"], ["케이아이엔엑스", "093320"]]);
  const [a] = annotateNewsCodes([{ text: "삼성전자우가 급등, 삼성전자도 갔다. 포스코인터내셔널과 HD현대오일뱅크, 케이아이엔엑스는 보합" }], names);
  assert.equal(a.text, "삼성전자우가 급등, 삼성전자(005930)도 갔다. 포스코인터내셔널과 HD현대오일뱅크, 케이아이엔엑스(093320)는 보합");
  const [b] = annotateNewsCodes([{ text: "삼성전자우가 급등, 삼성전자도" }], new Map([["삼성전자", "005930"], ["삼성전자우", "005935"]]));
  assert.equal(b.text, "삼성전자우(005935)가 급등, 삼성전자(005930)도");
});

test("딥스크린 — 수치 조건은 모두 만족해야 하고, 월 상한은 보고서의 '가끔' 기준(월 1~2회)에 맞춘다", () => {
  // '자주' 등급은 트리거 불필요 — 조건 AND 의미는 같은 트리거를 가진 sometimes 등급으로 확인한다
  assert.equal(deepscanTriggerMet(PERSONA_AGENTS["p-dukshimi"], SIG({ pnlPct: 2, tradingDaysHeld: 12 })), true, "자주 쓰는 등급");
  const synthetic = { deepscan: { tier: "sometimes", trigger: { daysHeldAtLeast: 10, pnlPctBelow: 0 } }, rules: {} };
  assert.equal(deepscanTriggerMet(synthetic, SIG({ pnlPct: 2, tradingDaysHeld: 12 })), false, "물리지 않았으면 존버 모드 아님");
  assert.equal(deepscanTriggerMet(synthetic, SIG({ pnlPct: -2, tradingDaysHeld: 5 })), false, "2주가 안 됐다");
  assert.equal(deepscanTriggerMet(synthetic, SIG({ pnlPct: -2, tradingDaysHeld: 12 })), true);
  assert.equal(deepscanBudget(PERSONA_AGENTS["p-dobogi"]).tier.perMonth, 8);
  assert.equal(deepscanBudget(PERSONA_AGENTS["p-darami"]).tier.perMonth, 2);
  assert.equal(deepscanBudget(PERSONA_AGENTS["p-darami"], { used30d: 2 }).allowed, 0);
});

test("시스템 프롬프트 — 인격 에이전트에는 '자동 규칙 없음' 문구 대신 '오늘의 결정은 이미 뽑혔다'를 둔다", () => {
  const persona = buildSharedSystem("p-kalgachi");
  assert.ok(!persona.includes("자동 손절·익절 규칙은 존재하지 않는다"));
  assert.ok(persona.includes("이미 뽑혔다"));
  assert.ok(buildSharedSystem("차트콕").includes("자동 손절·익절 규칙은 존재하지 않는다"));
});

test("공휴일 — 생성물(kr-holidays.generated.ts) 과 스크립트 소스가 같다", async () => {
  const out = execFileSync(process.execPath, [path.join(__dirname, "..", "holidays.mjs"), "--ts"], { encoding: "utf8" });
  const cur = await fs.readFile(path.join(ROOT, "src/lib/ai-trader/kr-holidays.generated.ts"), "utf8");
  assert.equal(cur, out, "UPDATE_GOLDEN=1 로 재생성");
  assert.equal(tradingDaysBetween("2026-12-24", "2026-12-28"), 1);
});

test("LLM 클라이언트 — 429/5xx 는 재시도하고, 단가표가 없어도 턴이 죽지 않는다", async () => {
  const { chat } = await import("../llm.mjs");
  const orig = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    if (calls === 1) return new Response("rate limited", { status: 429 });
    return new Response(JSON.stringify({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 10, completion_tokens: 2 } }), { status: 200, headers: { "content-type": "application/json" } });
  };
  try {
    const out = await chat("k", [{ role: "user", content: "x" }], { label: "t", retries: 1, retryDelayMs: 1 });
    assert.equal(out.content, "ok");
    assert.equal(calls, 2);
    assert.equal(out.cost, 0);
    calls = 9;
    globalThis.fetch = async () => { calls += 1; return new Response("again", { status: 429 }); };
    await assert.rejects(() => chat("k", [{ role: "user", content: "x" }], { label: "t", retries: 1, retryDelayMs: 1 }), /HTTP 429/);
  } finally {
    globalThis.fetch = orig;
  }
});
