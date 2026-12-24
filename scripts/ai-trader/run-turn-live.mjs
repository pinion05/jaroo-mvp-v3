#!/usr/bin/env node
/**
 * 실턴 라이브 파이프라인 (2.5b 실행 계층) — 시안 v2 §3 전 경로 실측:
 *
 *   실소스 덤프(캐릭터의 sources 조합) → ②흥미(LLM) → 스캔집합 → ④딥스캔 조언
 *   → [인격] 규칙 발화 → 주사위 → 오늘의 결정(강제 지시) → ⑤매매 결정(LLM)
 *   → 지시 적용 → fit/ratio 체결(paper-trade) → 판단 로그(ai-trader /judgments) → 요약 출력
 *
 * 사용(인격 에이전트 — 11인. 소스 조합·규칙 확률·딥스크린 등급은 personas.mjs):
 *   node scripts/ai-trader/run-turn-live.mjs --character p-topsungi [--dry-run]
 * 사용(데모 캐릭터 — PERSONAS[표시명].sources 조합):
 *   node scripts/ai-trader/run-turn-live.mjs --character <slug> [--scans 2] [--skip-scan]
 * 사용(레거시 소스 모드 — sources.mjs 의 1:1 label/slug, daily.sh 호환):
 *   node scripts/ai-trader/run-turn-live.mjs --source <키> [--scans 2] [--skip-scan]
 *   ※ --slug 는 --character 의 별칭. --dry-run 은 LLM 호출·주사위까지 돌리고 주문·로그만 남기지 않는다.
 * 사전: paper-trade(3041)·ai-trader(3042) 기동, 딥스캔(3002), krchart(13100)
 *       소스별 의존 서비스는 sources.mjs 의 각 fetch() 주석 참고
 * 소스 정의(가져오기·직렬화)는 sources.mjs, 캐릭터→소스 조합·규칙은 turns.mjs PERSONAS / personas.mjs 가 소유한다.
 * 환경변수: AITRADER_URL · PAPERTRADE_URL · DEEPSCAN_API · KRCHART_BASE_URL · NEWS_BASE_URL ·
 *   FINANCE_BASE_URL · DISCLOSURE_BASE_URL · LLM 키는 llm.mjs 이 찾는다(OPENROUTER_API_KEY)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDump, withEvidence, serializeNewsStocksSection } from "./dump-builder.mjs";
import { getKey } from "./llm.mjs";
import { fetchSources, getSource, j, fetchHigh52w, extractNewsStocks, completeChartLookup, serializeNewsBlock, SOURCES } from "./sources.mjs";
import { runInterestTurn, validateInterest, buildDecisionTail, runDecisionTurn, validateDecision, applyDirectives, getPersonaSources } from "./turns.mjs";
import { PERSONA_AGENTS, personaSources } from "./personas.mjs";
import { buildEpisodes, positionSignals, evaluateRules, deepscanBudget, deepscanTriggerMet, addTradingDays } from "./discipline.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const CHARACTER_ARG = argOf("character", argOf("slug", null));
const SOURCE_ARG = argOf("source", null);
const SCANS = Number(argOf("scans", "2"));
const SKIP_SCAN = args.includes("--skip-scan");
const DRY_RUN = args.includes("--dry-run");

const AITRADER = process.env.AITRADER_URL ?? "http://localhost:3042";
const PAPERTRADE = process.env.PAPERTRADE_URL ?? "http://localhost:3041";
const DEEPSCAN_API = process.env.DEEPSCAN_API ?? "http://localhost:3002/api/deepscan";

const log = (m) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const won = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let lastErr = null; // 딥스캔 429 백오프 공유

// ---------------------------------------------------------------- 0. 사전 점검 + 캐릭터 확정

for (const [name, url] of [["ai-trader", `${AITRADER}/v1/characters`], ["paper-trade", `${PAPERTRADE}/v1/accounts`]]) {
  await j(`${url}?probe=1`, {}, 5000).catch((e) => { throw new Error(`${name} 응답 없음(${url}) — 기동 먼저: ${String(e).slice(0, 80)}`); });
}
log(`서비스 점검 ok (3041·3042)`);

const chars = (await j(`${AITRADER}/v1/characters`)).data.items;
let slug, PERSONA, sourceKeys, outBase, mode, agent = null;
if (CHARACTER_ARG) {
  // 캐릭터 모드 — 인격 에이전트(slug p-*)는 personas.mjs, 데모는 PERSONAS[표시명].sources.
  const character = chars.find((c) => c.slug === CHARACTER_ARG);
  if (!character) throw new Error(`캐릭터 '${CHARACTER_ARG}' 없음: ${JSON.stringify(chars.map((c) => c.slug))}`);
  slug = character.slug;
  agent = PERSONA_AGENTS[slug] ?? null;
  PERSONA = argOf("persona", agent ? slug : character.displayName);
  sourceKeys = agent ? personaSources(agent) : getPersonaSources(PERSONA);
  if (SOURCE_ARG) {
    if (!sourceKeys.includes(SOURCE_ARG)) throw new Error(`캐릭터 '${slug}'의 소스(${sourceKeys.join(", ")})에 '${SOURCE_ARG}' 없음`);
    sourceKeys = [SOURCE_ARG]; // 레거시 --source 제한
  }
  outBase = slug;
  mode = agent ? "인격 에이전트" : "데모 캐릭터";
} else {
  // 레거시 소스 모드 — sources.mjs 의 label/slug 1:1 매핑 (daily.sh 호환).
  const key = SOURCE_ARG ?? "chart";
  const src = getSource(key);
  if (!src.label || !src.slug) throw new Error(`소스 '${key}'에는 레거시 label/slug 가 없다 — --character <slug> 로 실행하라`);
  slug = src.slug;
  PERSONA = argOf("persona", src.label);
  getPersonaSources(PERSONA); // 모르는 페르소나는 여기서 실패
  sourceKeys = [key];
  outBase = key;
  mode = "레거시 소스";
  if (!chars.some((c) => c.slug === slug)) throw new Error(`캐릭터 '${slug}' 없음: ${JSON.stringify(chars.map((c) => c.slug))}`);
}
log(`캐릭터: ${slug} (페르소나 ${PERSONA}, 소스 ${sourceKeys.join(" + ")}) — ${mode}${DRY_RUN ? " · DRY-RUN" : ""}`);

const boot = (await j(`${AITRADER}/v1/characters/${slug}/bootstrap`, { method: "POST" })).data;
const accountId = boot.accountId;
const acct0 = (await j(`${PAPERTRADE}/v1/accounts/${accountId}`)).data;
log(`계좌 ${accountId.slice(0, 8)}… 현금 ${won(acct0.cashKrw)}원 · 보유 ${acct0.positionCount ?? 0}종목`);

// ---------------------------------------------------------------- 1. 실소스 덤프
// 소스 가져오기는 sources.mjs fetchSources 가 조합(병렬 fetch → 병합)한다 — 여기엔 소스 분기가 없다.
// priceOf 는 코드 → 실행 시세(체결가), nameToCode 는 종목명 → 6자리 코드(②픽 해석용).

const { sourceData, nameToCode, namesBySource, priceOf, logs: sourceLogs, extras } = await fetchSources(sourceKeys, { dryRun: DRY_RUN });
for (const line of sourceLogs) log(line);

// 인격 에이전트: 원장 주문 → 종목별 에피소드(진입일·물타기 횟수·손절 이력), 판단 로그 → 재물림·존버 기록
// 기준일은 KST — 원장 시각(at·loopAt)도 KST 라 자정~09:00 사이 실행·재실행에도 보유일수가 어긋나지 않는다
const asOf = kstDateOf(new Date());
let orders = [], journal = [], episodes = new Map();
if (agent) {
  orders = (await j(`${PAPERTRADE}/v1/accounts/${accountId}/orders`)).data.items ?? [];
  journal = (await j(`${AITRADER}/v1/characters/${slug}/journal?limit=500`)).data.items ?? []; // 사이드카 상한(초과 시 50건 폴백)
  episodes = buildEpisodes(orders);
}

const positions = acct0.positionCount ? (await j(`${PAPERTRADE}/v1/accounts/${accountId}/positions`)).data.items ?? [] : [];
const holdings = positions.map((p) => ({
  code: p.symbol, name: p.name ?? p.symbol, market: p.market ?? null,
  quantity: p.quantity, avgPriceKrw: p.avgPriceKrw, currentPriceKrw: p.avgPriceKrw,
  openedAt: episodes.get(p.symbol)?.openDate ?? new Date(p.updatedAt).toISOString().slice(0, 10),
  thesis: { entryReasons: ["(이전 턴 진입 — 테제 원문은 저널 fact에)"] },
}));
for (const h of holdings) {
  const q = await priceOf(h.code);
  if (q) { h.currentPriceKrw = q; continue; }
  // 실행 시세가 없으면 마지막 일봉 종가로라도 — 그래도 없으면 시세 없음(null)으로 둔다.
  // null 이면 가격 규칙(손절·익절·본전·물타기)은 오늘 제외되고 주문도 보류된다(0% 로 위장하지 않는다).
  let close = null;
  try { close = (await fetchHigh52w(h.code)).close; } catch { close = null; }
  h.currentPriceKrw = close;
  if (!close) log(`시세 없음: ${h.name}(${h.code}) — 가격 규칙 제외 · 매수·매도 주문 보류`);
}
// 인격 에이전트: 보유 종목의 일봉 저가(krchart /api/fchart) — 본전 근처 규칙이 "물렸던 적"을 확인한다
const lowsOf = new Map();
if (agent) {
  for (const h of holdings) {
    try { lowsOf.set(h.code, (await fetchHigh52w(h.code)).lows); } catch { lowsOf.set(h.code, []); }
  }
}
const signalsOf = new Map(holdings.map((h) => [h.code, positionSignals({ position: h, priceKrw: h.currentPriceKrw, episode: episodes.get(h.code), asOf, lows: lowsOf.get(h.code) ?? [] })]));

// 계좌 파생 후보 블록(본전이) — 내가 손절한 종목 중 전고가 대비 -30% 이상 빠진 종목
const extraBlocks = [];
if (agent?.candidates === "previouslyStopped") {
  const rows = [];
  for (const e of [...episodes.values()].filter((x) => x.stopped)) {
    const px = await priceOf(e.symbol);
    if (!px) continue;
    let h52 = null;
    try { h52 = await fetchHigh52w(e.symbol); } catch { h52 = null; }
    if (!h52) continue;
    const fromHigh = ((px / h52.high) - 1) * 100;
    if (fromHigh > -30) continue;
    rows.push(`- ${e.name}(${e.symbol}) · 전고가(${h52.highDate.slice(0, 4)}-${h52.highDate.slice(4, 6)}-${h52.highDate.slice(6, 8)}) 대비 ${fromHigh.toFixed(1)}% · 현재 ${won(px)}원 · 이 종목 실현손익 누적 ${won(e.realizedPnlKrw)}원`);
  }
  extraBlocks.push(`## 내가 손절한 종목 — 재매수 후보 (전고가 대비 -30% 이상만)\n${rows.length ? rows.join("\n") : "(오늘은 없다 — 빠져도 -30% 미만이거나 아직 손절 이력이 없다)"}`);
  log(`손절 이력 후보: ${rows.length}종목`);
}

// 뉴스 종목 — 공통 후보 풀에서 오늘 언급된 종목을 뽑아(유니버스 전체 이름표) 이 트레이더의 소스로 확인한 블록을 싣는다.
// 패턴 점수는 차트를 보는 트레이더의 블록에만 나온다(소스는 "네 것"만).
// 뉴스 공통 스냅샷(하루 한 번 받아 11인이 같은 바이트를 읽는다)이 있으면 뽑은 종목·코드 표기를 그대로 쓰고,
// 뉴스 블록은 캐릭터와 무관하니 system 맨 앞에 둔다 → 뒤따르는 캐릭터의 ② 가 뉴스 접두(약 80%)만큼 캐시 hit.
const snap = agent ? extras.news?.newsSnapshot ?? null : null;
const newsStocks = agent
  ? snap
    ? { stocks: snap.stocks, matched: snap.matched, all: snap.all }
    : extractNewsStocks(sourceData.articles ?? [], namesBySource.news ?? new Map())
  : { stocks: [], matched: 0, all: [] };
if (agent) log(`뉴스 종목: ${newsStocks.matched}개${newsStocks.matched > newsStocks.stocks.length ? ` → 언급 많은 ${newsStocks.stocks.length}개만` : ""}`);
const sharedNews = agent && snap ? snap : null;
const annotate = new Map();
if (agent && !sharedNews) {
  for (const [k, m] of Object.entries(namesBySource)) {
    if (k === "news") continue;
    for (const [n, c] of m) if (!annotate.has(n)) annotate.set(n, c);
  }
  for (const s of newsStocks.all) for (const n of s.names) if (!annotate.has(n)) annotate.set(n, s.code); // 표기는 뽑은 전부
}
if (agent && newsStocks.stocks.length) {
  // 차트를 보는 트레이더만: 뉴스 종목 중 스크리너 상위 500 밖인 종목을 실시간으로 분석해 조회 리스트를 채운다
  if (sourceKeys.includes("chart")) await completeChartLookup(sourceData, newsStocks.stocks.map((s) => s.code), { log });
  extraBlocks.push(serializeNewsStocksSection(newsStocks.stocks, sourceKeys, sourceData));
}

const dump = buildDump({
  sources: sharedNews ? sourceKeys.filter((k) => k !== "news") : sourceKeys,   // 뉴스는 system 으로
  sourceData: sharedNews ? { ...sourceData, articles: sharedNews.annotated } : sourceData,
  holdings: withEvidence(holdings, sourceData), asOf, extraBlocks,
  annotate: agent && !sharedNews ? annotate : null, alwaysHeader: Boolean(sharedNews),
});
// 뉴스 블록 본문 — 스냅샷을 쓰면 system 접두(캐릭터 간 공유), 아니면 덤프 안(기존 경로)
const systemPrefix = sharedNews
  ? `## 소스 — ${SOURCES.news.title} [news]\n\n${serializeNewsBlock(sharedNews.annotated)}`
  : null;
if (sharedNews) log(`뉴스 블록 → system 접두 (${sharedNews.reused ? "스냅샷 재사용" : "스냅샷 작성"} · 캐릭터 간 접두 캐시)`);
log(`덤프 ${sourceKeys.join("+")} hash=${dump.hash.slice(0, 12)} bytes=${dump.meta.bytes} 보유=${holdings.length}`);

// ---------------------------------------------------------------- 2. ② 흥미 선정 턴

const key = await getKey();
const interest = await runInterestTurn({ key, personaKey: PERSONA, dumpText: dump.text, sources: sourceKeys, systemPrefix });
const iv = validateInterest(interest, holdings);
const i = interest.parsed ?? {};
log(`② ok=${iv.ok} 신규=${(i["신규"] ?? []).length} 재확인=${(i["재확인"] ?? []).length} 소멸=${(i["소멸"] ?? []).length}`);
if (!iv.ok) throw new Error(`② 검증 실패: ${JSON.stringify(iv.problems)}`);

// ---------------------------------------------------------------- 3. 스캔 집합 + ④ 딥스캔 조언

const codeOf = (p) => {
  const direct = String(p.code ?? "").match(/\d{6}/)?.[1] ?? null;
  const name = p["종목"] ?? p.name;
  return (direct && (nameToCode.has(name) || nameToCode.size === 0 || !name)) ? direct : (nameToCode.get(name) ?? direct);
};
const newPicks = (i["신규"] ?? [])
  .map((p) => { const code = codeOf(p); return code ? { code, name: p["종목"] ?? p.name, 이유: p["이유"] } : null; })
  .filter(Boolean);
const scanSet = [...new Map([...holdings.map((h) => [h.code, h]), ...newPicks.map((p) => [p.code, p])]).values()];

// 인격 에이전트: 딥스크린 등급(자주/가끔/거의 안 씀) — 1턴 상한·월 상한·"쓰는 순간" 트리거를 모두 적용
let toScan;
if (!agent) {
  toScan = scanSet.slice(0, SCANS);
  log(`스캔 집합 ${scanSet.length}종목(보유 ${holdings.length} + 신규 ${newPicks.length}) → 딥스캔 ${toScan.length}개${SKIP_SCAN ? " (스킵 모드)" : ""}`);
} else {
  // 월 상한은 "스캔한 사실"로 센다 — 판단 로그의 fact.deepscan 은 LLM 결정 행이 있는 종목에만 남는다.
  const cutoff = new Date(Date.parse(`${asOf}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
  const usage = await readDeepscanUsage();
  const used30d = (usage[slug] ?? []).filter((u) => u.date >= cutoff).length;
  const budget = deepscanBudget(agent, { used30d });
  const heldCodes = new Set(holdings.map((h) => h.code));
  // "신규 픽 검증용"으로 자주 쓰는 돋보기는 보유 종목이 스캔 상한을 다 먹지 않게 신규 픽을 먼저 둔다
  const newPickFirst = agent.deepscan?.tier === "often" && agent.deepscan?.trigger?.event === "newPick";
  toScan = scanSet
    .filter((s) => (heldCodes.has(s.code) ? deepscanTriggerMet(agent, signalsOf.get(s.code)) : deepscanTriggerMet(agent, null, { isNew: true })))
    .sort((a, b) => (newPickFirst ? Number(heldCodes.has(a.code)) - Number(heldCodes.has(b.code)) : 0))
    .slice(0, budget.allowed);
  log(`딥스크린 등급 ${agent.deepscan?.tier} — 이번 턴 ${toScan.length}개(1턴 상한 ${budget.tier.perTurn} · 30일 사용 ${used30d}/${budget.tier.perMonth})${SKIP_SCAN ? " (스킵 모드)" : ""}`);
}

const advices = [];
for (const s of toScan) {
  if (SKIP_SCAN) break;
  const a = await scanOne(s);
  if (a) advices.push(a);
}
if (agent && advices.length && !DRY_RUN) await appendDeepscanUsage(advices.map((a) => ({ date: asOf, symbol: a.code })));

// ---------------------------------------------------------------- 3.5 [인격] 규칙 발화 → 주사위 → 오늘의 결정

const ruleResults = [];
const directives = [];
const notes = [];
const jongsuByCode = new Map();
if (agent) {
  const dropped = new Set();
  const unresolved = [];
  for (const p of i["소멸"] ?? []) { const code = codeOf(p); if (code) dropped.add(code); else unresolved.push(String(p["종목"] ?? p.name ?? p.code ?? "?")); }
  if (unresolved.length) log(`소멸 코드 해석 실패 ${unresolved.length}건(${unresolved.slice(0, 3).join(", ")}) — 이유 소멸 규칙에서 제외`);
  for (const h of holdings) {
    const s = signalsOf.get(h.code);
    if (!s) continue;
    const disc = (sourceData.disclosureItems ?? []).find((it) => String(it.code) === String(h.code));
    const divNotices = (sourceData.dividendRows ?? []).find((r) => String(r.code) === String(h.code))?.notices ?? [];
    const divReports = [...(disc?.events ?? []).map((e) => e.report_nm), ...divNotices.map((n) => n.reportNm)];
    const rr = evaluateRules(agent, {
      signals: s, asOf, position: h, priceKrw: h.currentPriceKrw,
      thesisDropped: dropped.has(h.code),
      badDisclosure: Boolean(disc && Number(disc.score) < 0 && (disc.events ?? []).some((e) => Number(e.points) < 0)),
      dividendCut: divReports.some((nm) => /배당/.test(String(nm ?? "")) && /(삭감|미지급|중단|보류|무효|취소)/.test(String(nm ?? ""))),
    }, { journal });
    if (!rr) continue;
    ruleResults.push(rr);
    if (rr.text) directives.push(rr.text);
    if (rr.note) notes.push(rr.note);
    log(`규칙 ${h.name}: ${rr.rule.id}(${rr.rule.label}) keep=${rr.rule.keep} → ${rr.draw} → ${rr.action ?? "기록만"}`);
  }
  // 존버 모드(뚝심이) — 딥스크린을 쓴 시점의 목표가·목표일을 기록하고 '목표일까지 보유'로 간다
  if (agent.rules.jongsu) {
    for (const a of advices) {
      const s = signalsOf.get(a.code);
      if (!s || s.pnlPct >= 0 || s.tradingDaysHeld < (agent.deepscan?.trigger?.daysHeldAtLeast ?? 10)) continue;
      const deadlineDate = addTradingDays(asOf, 20);
      jongsuByCode.set(a.code, { targetPrice: a.targetPrice ?? null, heroScore: a.heroScore ?? null, deadlineDate, setAt: asOf });
      notes.push(`${s.name}(${s.code}): 오늘부터 존버 모드 — 목표가 ${a.targetPrice ? `${won(a.targetPrice)}원` : "미정"} · 목표일 ${deadlineDate}`);
    }
    for (const h of holdings) {
      if (jongsuByCode.has(h.code)) continue;
      const s = signalsOf.get(h.code);
      const rec = journal.filter((x) => String(x.symbol) === String(h.code) && x.fact?.deepscan?.jongsu && (!s?.openDate || String(x.createdAt ?? "").slice(0, 10) >= s.openDate))
        .map((x) => x.fact.deepscan.jongsu).at(-1);
      if (rec) notes.push(`${h.name}(${h.code}): 존버 모드 중 — 목표가 ${rec.targetPrice ? `${won(rec.targetPrice)}원` : "미정"} · 목표일 ${rec.deadlineDate}`);
    }
  }
  for (const n of notes) log(`기록: ${n}`);
}

// ---------------------------------------------------------------- 4. ⑤ 매매 결정 턴

// 스캔 집합 전체의 실행 시세 — ⑤ 꼬리에 참고로 싣는다.
// 뉴스 덤프엔 가격이 없어 캐릭터가 1주 가격을 모른 채 금액을 배정하다 고액주에서 unaffordable 로 죽는
// 사고(2026-11-26/30 SK하이닉스·삼성전기·키움증권)를 막는다. 시세가 확보 안 된 종목은 알려주고 뺀다.
const priceRows = [];
for (const s of scanSet) {
  const px = await priceOf(s.code);
  if (px) priceRows.push({ code: s.code, name: s.name ?? "", priceKrw: px });
}
log(`실행 시세 확보 ${priceRows.length}/${scanSet.length}종목 (⑤ 꼬리에 참고로 첨부)`);

const account = { cashKrw: acct0.cashKrw, valuationPct: null, lossStreak: null };
const tail = buildDecisionTail({ interest, advices, account, memory: { lines: [] }, scanCodes: scanSet.map((s) => s.code), holdings, prices: priceRows, directives, notes });
// 스캔 집합이 비었으면(보유 0 + 신규 픽 0) 결정할 게 없다 — ⑤ 호출을 건너뛴다(비용·스캔 외 종목 hold 로그 방지).
const decision = scanSet.length
  ? await runDecisionTurn({ key, personaKey: PERSONA, dumpText: dump.text, tail, systemPrefix })
  : { parsed: null };
if (!scanSet.length) log("⑤ 스킵 — 스캔 집합이 비어 있다(보유 0 · 신규 픽 0)");
let decisions = (decision.parsed?.decisions ?? []).map((d) => {
  // 스키마 혼동 정규화 — LLM이 action 자리에 status:"buy" 등을 쓰는 경우(2026-11-20 실측)
  const verb = ["buy", "sell", "hold"].includes(d.status) ? d.status : null;
  if (!d.action && verb) d.action = verb;
  if (verb && !d.status?.match(/existing|new/)) d.status = undefined;
  // 매도에 sellRatio 누락 → 전량(1.0) 기본(2026-11-20 실측: 계룡건설 매도 스킵 사고)
  if (d.action === "sell" && !(Number(d.sellRatio) > 0)) {
    d.sellRatio = 1.0;
    log(`정규화: ${d.code} 매도 sellRatio 누락 → 전량 1.0 적용`);
  }
  return d;
});
// 강제 지시 적용 — 시스템이 정한 오늘의 결정을 실행 계층이 보장한다(LLM 은 이유를 썼다)
decisions = applyDirectives(decisions, ruleResults, holdings);
// 종목당 비중 상한(소심이: 아주 조금) — 초과 주문은 상한으로 자른다
if (agent?.maxPositionPct) {
  const equity = acct0.cashKrw + holdings.reduce((sum, h) => sum + h.quantity * (h.currentPriceKrw || h.avgPriceKrw), 0);
  const cap = equity * agent.maxPositionPct;
  for (const d of decisions) {
    if (d.action === "buy" && Number(d.amountKrw) > cap) { log(`비중 상한: ${d.code} ${won(d.amountKrw)} → ${won(cap)}원(총자산 ${Math.round(agent.maxPositionPct * 100)}%)`); d.amountKrw = Math.floor(cap); }
  }
}
// 검증은 정규화 뒤 — 정규화로 복구되는 스키마 혼동이 "action 불명" 오탐이 되지 않게(#398).
const dv = scanSet.length ? validateDecision(decision, scanSet.map((s) => s.code), holdings) : { ok: true, problems: [] };
log(`⑤ ok=${dv.ok} decisions=${decisions.length} ${dv.problems.join("; ")}`);

// ---------------------------------------------------------------- 5. 실행 — fit/ratio 체결 + 판단 로그

const fills = [];
const rrOf = (code) => ruleResults.find((r) => String(r.signals.symbol) === String(code));
for (const d of decisions) {
  const code = String(d.code ?? "").match(/\d{6}/)?.[0];
  const price = code ? await priceOf(code) : null;
  let order = null, orderStatus = DRY_RUN ? "dry-run" : "skipped", errMsg = null;
  const post = async (body) => (DRY_RUN ? null : (await j(`${PAPERTRADE}/v1/accounts/${accountId}/orders`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  })).data);
  // 위반 결정은 주문 없이 판단 로그에 남긴다(#398) — 체결 실패와 같은 격으로 종목별 고립.
  if (d.reject) {
    errMsg = `검증 거부: ${d.reject}`;
    log(`주문 거부 ${code ?? d.name}: ${d.reject}`);
  } else if (d.action === "buy" && code && price && Number(d.amountKrw) > 0) {
    try {
      order = await post({ symbol: code, side: "buy", amountKrw: Number(d.amountKrw), priceKrw: price, name: d.name ?? null, market: "KR" });
      orderStatus = order ? "filled" : orderStatus;
      log(`${DRY_RUN ? "[dry-run] " : ""}체결 BUY ${code} ${d.name ?? ""} 금액의사 ${won(d.amountKrw)} → ${order ? `${order.quantity}주 @ ${won(order.executedPriceKrw)}` : "(주문 생략)"}`);
    } catch (e) { orderStatus = "failed"; errMsg = String(e).slice(0, 200); log(`체결 실패 BUY ${code}: ${errMsg}`); }
  } else if (d.action === "sell" && code && price && Number(d.sellRatio) > 0) {
    try {
      order = await post({ symbol: code, side: "sell", ratio: Number(d.sellRatio), priceKrw: price, name: d.name ?? null, market: "KR" });
      orderStatus = order ? "filled" : orderStatus;
      log(`${DRY_RUN ? "[dry-run] " : ""}체결 SELL ${code} ratio=${d.sellRatio} → ${order ? `${order.quantity}주 @ ${won(order.executedPriceKrw)}` : "(주문 생략)"}`);
    } catch (e) { orderStatus = "failed"; errMsg = String(e).slice(0, 200); log(`체결 실패 SELL ${code}: ${errMsg}`); }
  }
  const advice = advices.find((a) => a.code === code);
  const rr = rrOf(code);
  const s = signalsOf.get(code);
  if ((d.action === "buy" || d.action === "sell") && !d.reject && !price && !DRY_RUN) log(`주문 보류 ${code} ${d.name ?? ""}: 오늘 시세 없음${rr ? ` (${rr.rule.id}:${rr.draw} — 내일 다시 판단)` : ""}`);
  const fact = {
    dumpHash: dump.hash, asOf, source: dump.meta.source, sources: sourceKeys,
    heroScore: advice?.heroScore ?? null, teams: advice?.teams ?? null, debugId: advice?.debugId ?? "",
    amountIntentKrw: d.amountKrw ?? null, sellRatio: d.sellRatio ?? null, scanSet: scanSet.map((x) => x.code),
  };
  if (rr) fact.rule = { id: rr.rule.id, label: rr.rule.label, keep: rr.rule.keep, draw: rr.draw, action: rr.action };
  if (directives.length) fact.directives = directives;
  if (s) fact.signals = { pnlPct: s.pnlPct == null ? null : Number(s.pnlPct.toFixed(1)), tradingDaysHeld: s.tradingDaysHeld, avgDowns: s.avgDowns, fromHighPct: s.fromHighPct == null ? null : Number(s.fromHighPct.toFixed(1)) };
  if (advice) fact.deepscan = { used: true, tier: agent?.deepscan?.tier ?? null, jongsu: jongsuByCode.get(code) ?? null };
  const jres = DRY_RUN ? null : (await j(`${AITRADER}/v1/characters/${slug}/judgments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decision: d.action, symbol: code,
      quantity: order?.quantity ?? null, priceKrw: order?.executedPriceKrw ?? price ?? null,
      reasonCode: `persona_${d.action}${d.status === "existing" ? "_existing" : "_new"}`,
      fact,
      rationale: d.reason ?? decision.parsed?.narrative ?? "",
      order: { orderId: order?.orderId ?? null, orderStatus, errorMessage: errMsg }, // filled/skipped/failed — #373 어휘
    }),
  }).catch((e) => { log(`판단 로그 실패 ${code}: ${String(e).slice(0, 150)}`); return null; }));
  fills.push({ d, order, orderStatus, judgmentId: jres?.data?.logId ?? null });
}

// ---------------------------------------------------------------- 6. 요약 (UI가 보여줄 데이터 그대로)

const acct1 = DRY_RUN ? acct0 : (await j(`${PAPERTRADE}/v1/accounts/${accountId}`)).data;
const pos1 = acct1.positionCount ? (await j(`${PAPERTRADE}/v1/accounts/${accountId}/positions`)).data.items ?? [] : [];
const journal1 = DRY_RUN ? journal.slice(0, 20) : (await j(`${AITRADER}/v1/characters/${slug}/journal?limit=20`)).data.items;

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const outDir = DRY_RUN ? path.join(__dirname, "output", "dry-run") : path.join(__dirname, "output");
const outPath = path.join(outDir, `turn-live-${outBase}-${stamp}.json`);
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify({
  asOf, slug, persona: PERSONA, mode, dryRun: DRY_RUN, source: dump.meta.source, sources: sourceKeys, accountId, dumpHash: dump.hash,
  interest: interest.parsed, advices, directives, notes, ruleResults, decisions, fills,
  newsStocks: newsStocks.stocks.map((s) => ({ code: s.code, name: s.name, articles: s.articleNos })),
  newsSnapshot: sharedNews ? { file: sharedNews.file, reused: sharedNews.reused, writtenBy: sharedNews.writtenBy } : null,
  account: acct1, positions: pos1, journal: journal1,
}, null, 2));

console.error("\n===== 실턴 결과 =====");
console.error(`[${PERSONA}] 현금 ${won(acct1.cashKrw)}원 · 보유 ${pos1.length}종목 · 판단 로그 ${journal1.length}건`);
for (const p of pos1) console.error(`  보유 ${p.symbol} ${p.name ?? ""} ${p.quantity}주 평단 ${won(p.avgPriceKrw)}`);
for (const f of fills) console.error(`  [${f.d.action}] ${f.d.code} ${f.d.name} ${f.orderStatus} ${f.order ? `${f.order.quantity}주` : ""}${f.d.forced ? ` (${f.d.forced})` : ""} — ${String(f.d.reason).slice(0, 80)}`);
console.error(`기록: ${outPath}`);

// ---------------------------------------------------------------- 딥스캔 (run-pipeline 패턴 승계: 429 백오프 3회)

async function scanOne(s) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    if (attempt > 1) await sleep(lastErr === "429" ? 30000 * (attempt - 1) : 3000);
    try {
      const t0 = Date.now();
      const res = await fetch(`${DEEPSCAN_API}?code=${s.code}&name=${encodeURIComponent(s.name)}&market=KR`, { signal: AbortSignal.timeout(300000) });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { kind: String(res.status) });
      const body = await res.json();
      if (body?.ok === false) throw new Error(`gate: ${body.error?.code ?? "?"}`);
      const p = body?.data?.hero ? body.data : body;
      const hero = p.hero ?? {};
      const teams = {};
      for (const [k, v] of Object.entries(p.teams ?? p.payload?.teams ?? p)) {
        if (typeof v !== "object" || v == null) continue;
        const key = /market|chart|price/i.test(k) ? "market" : /context|psych/i.test(k) ? "context" : /fund/i.test(k) ? "fundamental" : null;
        const val = typeof v === "string" ? v : v?.summary ?? null;
        if (key && val) teams[key] = val;
      }
      const a = {
        code: s.code, name: s.name, heroScore: hero.score ?? null, teams,
        facts: Array.isArray(hero.evidenceFacts) ? hero.evidenceFacts.slice(0, 5) : [],
        debugId: p.metadata?.debugId ?? "",
        targetPrice: numOrNull(hero.targetPrice) ?? numOrNull(p.metadata?.targetPrice) ?? null,
        fetchedAtSec: Math.round((Date.now() - t0) / 1000),
      };
      if (a.heroScore == null) throw new Error("heroScore 없음");
      log(`④ 딥스캔 ok ${s.name}(${s.code}) hero=${a.heroScore} 팀요약=${Object.keys(teams).length}/3 · ${a.fetchedAtSec}s`);
      return a;
    } catch (e) {
      lastErr = e.kind ?? null;
      log(`④ 시도${attempt} 실패 ${s.name}(${s.code}): ${String(e).slice(0, 100)}`);
    }
  }
  return null;
}

function numOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** KST 날짜(YYYY-MM-DD) — 로캘 포맷 문자열에 기대지 않고 조각으로 조립한다 */
function kstDateOf(d) {
  const parts = new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(d);
  const get = (type) => parts.find((p) => p.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

// ---------------------------------------------------------------- 딥스크린 사용 기록(월 상한용) — output/deepscan-usage.json

const DEEPSCAN_USAGE_PATH = path.join(__dirname, "output", "deepscan-usage.json");

/** slug → [{ date, symbol }] (45일 이전 기록은 읽을 때 버린다) */
async function readDeepscanUsage() {
  let all = {};
  try { all = JSON.parse(await fs.readFile(DEEPSCAN_USAGE_PATH, "utf8")); } catch { all = {}; }
  const keepAfter = new Date(Date.parse(`${asOf}T00:00:00Z`) - 45 * 86400000).toISOString().slice(0, 10);
  for (const k of Object.keys(all)) all[k] = (all[k] ?? []).filter((u) => u.date >= keepAfter);
  return all;
}

async function appendDeepscanUsage(entries) {
  const all = await readDeepscanUsage();
  all[slug] = [...(all[slug] ?? []), ...entries];
  await fs.mkdir(path.dirname(DEEPSCAN_USAGE_PATH), { recursive: true });
  await fs.writeFile(DEEPSCAN_USAGE_PATH, JSON.stringify(all, null, 1));
}
