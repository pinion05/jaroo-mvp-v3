#!/usr/bin/env node
/**
 * 실턴 라이브 파이프라인 (2.5b 실행 계층) — 시안 v2 §3 전 경로 실측:
 *
 *   실소스 덤프(캐릭터의 sources 조합) → ②흥미(LLM) → 스캔집합 → ④딥스캔 조언(:3002)
 *   → ⑤매매 결정(LLM) → fit/ratio 체결(paper-trade :3041)
 *   → 판단 로그 저장(ai-trader :3042 /judgments) → 계좌·저널 요약 출력
 *
 * 사용(캐릭터 모드 — PERSONAS[표시명].sources 조합을 그대로 사용):
 *   node scripts/ai-trader/run-turn-live.mjs --character <slug> [--scans 2] [--skip-scan]
 * 사용(레거시 소스 모드 — sources.mjs 의 1:1 label/slug, daily.sh 호환):
 *   node scripts/ai-trader/run-turn-live.mjs --source <키> [--scans 2] [--skip-scan]
 *   ※ --slug 는 --character 의 별칭. --source 와 함께 쓰면 그 소스 하나만 쓰도록 제한한다.
 * 사전: paper-trade(3041)·ai-trader(3042) 기동, dev 스택(3002 — 딥스캔), krchart(13100)
 *       소스별 의존 서비스는 sources.mjs 의 각 fetch() 주석 참고
 * 소스 정의(가져오기·직렬화)는 sources.mjs, 캐릭터→소스 조합은 turns.mjs PERSONAS 가 소유한다.
 * 이 파일은 소스 비의존적인 턴 진행(덤프 → ② → ④ → ⑤ → 체결 → 기록)만 담당한다.
 * 환경변수(모두 기본값 = pop-os 로컬 — prod 이전 대비 추출, 2026-11-30):
 *   AITRADER_URL · PAPERTRADE_URL · DEEPSCAN_API (기존) · LLM 키는 llm.mjs 이 찾는다
 *   (OPENROUTER_API_KEY — deepscan 과 같은 OpenRouter 회사 키. 환경변수 → 프로젝트 .env.local)
 *   KRCHART_BASE_URL · NEWS_BASE_URL · FINANCE_BASE_URL · DISCLOSURE_BASE_URL (sources.mjs 가 읽는다)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildDump, withEvidence } from "./dump-builder.mjs";
import { getKey } from "./llm.mjs";
import { fetchSources, getSource, j } from "./sources.mjs";
import { runInterestTurn, validateInterest, buildDecisionTail, runDecisionTurn, validateDecision, getPersonaSources } from "./turns.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const CHARACTER_ARG = argOf("character", argOf("slug", null));
const SOURCE_ARG = argOf("source", null);
const SCANS = Number(argOf("scans", "2"));
const SKIP_SCAN = args.includes("--skip-scan");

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
let slug, PERSONA, sourceKeys, outBase, mode;
if (CHARACTER_ARG) {
  // 캐릭터 모드 — 소스 조합은 PERSONAS[표시명].sources.
  const character = chars.find((c) => c.slug === CHARACTER_ARG);
  if (!character) throw new Error(`캐릭터 '${CHARACTER_ARG}' 없음: ${JSON.stringify(chars.map((c) => c.slug))}`);
  slug = character.slug;
  PERSONA = argOf("persona", character.displayName);
  sourceKeys = getPersonaSources(PERSONA);
  if (SOURCE_ARG) {
    if (!sourceKeys.includes(SOURCE_ARG)) throw new Error(`캐릭터 '${slug}'의 소스(${sourceKeys.join(", ")})에 '${SOURCE_ARG}' 없음`);
    sourceKeys = [SOURCE_ARG]; // 레거시 --source 제한
  }
  outBase = slug;
  mode = "character";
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
  mode = "source";
  if (!chars.some((c) => c.slug === slug)) throw new Error(`캐릭터 '${slug}' 없음: ${JSON.stringify(chars.map((c) => c.slug))}`);
}
log(`캐릭터: ${slug} (페르소나 ${PERSONA}, 소스 ${sourceKeys.join(" + ")})${mode === "source" ? " — --source 레거시 모드" : ""}`);

const boot = (await j(`${AITRADER}/v1/characters/${slug}/bootstrap`, { method: "POST" })).data;
const accountId = boot.accountId;
const acct0 = (await j(`${PAPERTRADE}/v1/accounts/${accountId}`)).data;
log(`계좌 ${accountId.slice(0, 8)}… 현금 ${won(acct0.cashKrw)}원 · 보유 ${acct0.positionCount ?? 0}종목`);

// ---------------------------------------------------------------- 1. 실소스 덤프
// 소스 가져오기는 sources.mjs fetchSources 가 조합(병렬 fetch → 병합)한다 — 여기엔 소스 분기가 없다.
// priceOf 는 코드 → 실행 시세(체결가), nameToCode 는 종목명 → 6자리 코드(②픽 해석용).

const { sourceData, nameToCode, priceOf, logs: sourceLogs } = await fetchSources(sourceKeys);
for (const line of sourceLogs) log(line);

const positions = acct0.positionCount ? (await j(`${PAPERTRADE}/v1/accounts/${accountId}/positions`)).data.items ?? [] : [];
const holdings = positions.map((p) => ({
  code: p.symbol, name: p.name ?? p.symbol, market: p.market ?? null,
  quantity: p.quantity, avgPriceKrw: p.avgPriceKrw, currentPriceKrw: p.avgPriceKrw,
  openedAt: new Date(p.updatedAt).toISOString().slice(0, 10),
  thesis: { entryReasons: ["(이전 턴 진입 — 테제 원문은 저널 fact에)"] },
}));
for (const h of holdings) {
  const q = await priceOf(h.code);
  if (q) h.currentPriceKrw = q;
}

const asOf = new Date().toISOString().slice(0, 10);
// 보유 종목의 오늘 소스 증거 — 수집한 모든 소스 데이터에서 뽑는다(추가 API 호출 없음).
const dump = buildDump({ sources: sourceKeys, sourceData, holdings: withEvidence(holdings, sourceData), asOf });
log(`덤프 ${sourceKeys.join("+")} hash=${dump.hash.slice(0, 12)} bytes=${dump.meta.bytes} 보유=${holdings.length}`);

// ---------------------------------------------------------------- 2. ② 흥미 선정 턴

const key = await getKey();
const interest = await runInterestTurn({ key, personaKey: PERSONA, dumpText: dump.text, sources: sourceKeys });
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
const toScan = scanSet.slice(0, SCANS);
log(`스캔 집합 ${scanSet.length}종목(보유 ${holdings.length} + 신규 ${newPicks.length}) → 딥스캔 ${toScan.length}개${SKIP_SCAN ? " (스킵 모드)" : ""}`);

const advices = [];
for (const s of toScan) {
  if (SKIP_SCAN) break;
  const a = await scanOne(s);
  if (a) advices.push(a);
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
const tail = buildDecisionTail({ interest, advices, account, memory: { lines: [] }, scanCodes: scanSet.map((s) => s.code), holdings, prices: priceRows });
const decision = await runDecisionTurn({ key, personaKey: PERSONA, dumpText: dump.text, tail });
const decisions = (decision.parsed?.decisions ?? []).map((d) => {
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
// 검증은 정규화 뒤 — 정규화로 복구되는 스키마 혼동이 "action 불명" 오탐이 되지 않게(#398).
const dv = validateDecision(decision, scanSet.map((s) => s.code), holdings);
log(`⑤ ok=${dv.ok} decisions=${decisions.length} ${dv.problems.join("; ")}`);

// ---------------------------------------------------------------- 5. 실행 — fit/ratio 체결 + 판단 로그

const fills = [];
for (const d of decisions) {
  const code = String(d.code ?? "").match(/\d{6}/)?.[0];
  const price = code ? await priceOf(code) : null;
  let order = null, orderStatus = "skipped", errMsg = null;
  // 위반 결정은 주문 없이 판단 로그에 남긴다(#398) — 체결 실패와 같은 격으로 종목별 고립.
  if (d.reject) {
    errMsg = `검증 거부: ${d.reject}`;
    log(`주문 거부 ${code ?? d.name}: ${d.reject}`);
  } else if (d.action === "buy" && code && price && Number(d.amountKrw) > 0) {
    try {
      order = (await j(`${PAPERTRADE}/v1/accounts/${accountId}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: code, side: "buy", amountKrw: Number(d.amountKrw), priceKrw: price, name: d.name ?? null, market: "KR" }),
      })).data;
      orderStatus = "filled";
      log(`체결 BUY ${code} ${d.name ?? ""} 금액의사 ${won(d.amountKrw)} → ${order.quantity}주 @ ${won(order.executedPriceKrw)}`);
    } catch (e) { orderStatus = "failed"; errMsg = String(e).slice(0, 200); log(`체결 실패 BUY ${code}: ${errMsg}`); }
  } else if (d.action === "sell" && code && price && Number(d.sellRatio) > 0) {
    try {
      order = (await j(`${PAPERTRADE}/v1/accounts/${accountId}/orders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ symbol: code, side: "sell", ratio: Number(d.sellRatio), priceKrw: price, name: d.name ?? null, market: "KR" }),
      })).data;
      orderStatus = "filled";
      log(`체결 SELL ${code} ratio=${d.sellRatio} → ${order.quantity}주 @ ${won(order.executedPriceKrw)}`);
    } catch (e) { orderStatus = "failed"; errMsg = String(e).slice(0, 200); log(`체결 실패 SELL ${code}: ${errMsg}`); }
  }
  const advice = advices.find((a) => a.code === code);
  const jres = await j(`${AITRADER}/v1/characters/${slug}/judgments`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      decision: d.action, symbol: code,
      quantity: order?.quantity ?? null, priceKrw: order?.executedPriceKrw ?? price ?? null,
      reasonCode: `persona_${d.action}${d.status === "existing" ? "_existing" : "_new"}`,
      fact: {
        dumpHash: dump.hash, asOf, source: dump.meta.source, sources: sourceKeys,
        heroScore: advice?.heroScore ?? null, teams: advice?.teams ?? null, debugId: advice?.debugId ?? "",
        amountIntentKrw: d.amountKrw ?? null, sellRatio: d.sellRatio ?? null, scanSet: scanSet.map((s) => s.code),
      },
      rationale: d.reason ?? decision.parsed?.narrative ?? "",
      order: { orderId: order?.orderId ?? null, orderStatus, errorMessage: errMsg }, // filled/skipped/failed — #373 어휘
    }),
  }).catch((e) => { log(`판단 로그 실패 ${code}: ${String(e).slice(0, 150)}`); return null; });
  fills.push({ d, order, orderStatus, judgmentId: jres?.data?.logId ?? null });
}

// ---------------------------------------------------------------- 6. 요약 (UI가 보여줄 데이터 그대로)

const acct1 = (await j(`${PAPERTRADE}/v1/accounts/${accountId}`)).data;
const pos1 = acct1.positionCount ? (await j(`${PAPERTRADE}/v1/accounts/${accountId}/positions`)).data.items ?? [] : [];
const journal = (await j(`${AITRADER}/v1/characters/${slug}/journal?limit=20`)).data.items;

const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
const outPath = path.join(__dirname, "output", `turn-live-${outBase}-${stamp}.json`);
await fs.mkdir(path.dirname(outPath), { recursive: true });
await fs.writeFile(outPath, JSON.stringify({
  asOf, slug, source: dump.meta.source, sources: sourceKeys, accountId, dumpHash: dump.hash,
  interest: interest.parsed, advices, decisions, fills,
  account: acct1, positions: pos1, journal,
}, null, 2));

console.error("\n===== 실턴 결과 =====");
console.error(`[${PERSONA}] 현금 ${won(acct1.cashKrw)}원 · 보유 ${pos1.length}종목 · 판단 로그 ${journal.length}건`);
for (const p of pos1) console.error(`  보유 ${p.symbol} ${p.name ?? ""} ${p.quantity}주 평단 ${won(p.avgPriceKrw)}`);
for (const f of fills) console.error(`  [${f.d.action}] ${f.d.code} ${f.d.name} ${f.orderStatus} ${f.order ? `${f.order.quantity}주` : ""} — ${String(f.d.reason).slice(0, 80)}`);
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
      const ts = p.teamSummaries ?? p.storedTeamSummaries ?? p.teams ?? null;
      if (ts && typeof ts === "object") {
        for (const [k, v] of Object.entries(ts)) {
          const key = /market/i.test(k) ? "market" : /context|psych/i.test(k) ? "context" : /fund/i.test(k) ? "fundamental" : null;
          const val = typeof v === "string" ? v : v?.summary ?? null;
          if (key && val) teams[key] = val;
        }
      }
      const a = {
        code: s.code, name: s.name, heroScore: hero.score ?? null, teams,
        facts: Array.isArray(hero.evidenceFacts) ? hero.evidenceFacts.slice(0, 5) : [],
        debugId: p.metadata?.debugId ?? "",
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
