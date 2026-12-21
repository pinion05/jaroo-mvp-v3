#!/usr/bin/env node
/**
 * AI 트레이더 상태 메시지 — 캐릭터별 하루 1회, 자기 최근 거래·실적을 보고 짧은 상태 문장을 만든다.
 *
 *   원장(판단 로그·체결·보유·계좌) + 종가(krchart) → 사실 블록 → 캐릭터 페르소나 LLM 1회 → 1~2문장
 *   → scripts/ai-trader/output/status-latest.json
 *
 * 실행 환경(pop-os 일일 턴 직후)에서 1회 생성하고, 원장 스냅샷 동기화(ledger.json)가 페이지로 싣는다.
 * 접속자 전원이 같은 문장을 보므로 유저 수와 무관하게 LLM 비용이 캐릭터당 하루 1회로 고정된다.
 *
 * 사용: node scripts/ai-trader/status-message.mjs [--slug chart-cok] [--force] [--dry-run]
 *   --slug    한 캐릭터만
 *   --force   오늘 이미 생성했어도 재생성
 *   --dry-run LLM 호출 없이 사실 블록만 출력
 * 사전: paper-trade(3041)·ai-trader(3042) 기동, krchart(13100)
 * 환경: AITRADER_URL · PAPERTRADE_URL · KRCHART_BASE_URL · LLM 키는 llm.mjs 이 찾는다
 *       (OPENROUTER_API_KEY — 프로젝트 .env.local 의 회사 키)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chat, getKey, MODEL_NAME } from "./llm.mjs";
import { PERSONAS } from "./turns.mjs";
import { PERSONA_AGENTS, buildPersonaCard } from "./personas.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const argOf = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const ONLY_SLUG = argOf("slug", null);
const FORCE = args.includes("--force");
const DRY_RUN = args.includes("--dry-run");

const trimSlash = (u) => u.replace(/\/+$/, "");
const AITRADER = trimSlash(process.env.AITRADER_URL ?? "http://localhost:3042");
const PAPERTRADE = trimSlash(process.env.PAPERTRADE_URL ?? "http://localhost:3041");
const KRCHART_BASE = trimSlash(process.env.KRCHART_BASE_URL ?? "http://localhost:13100");
const UNIVERSE_PATH = path.resolve(__dirname, "..", "..", "src/lib/data/instrument-universe.json");
const OUT_PATH = path.join(__dirname, "output", "status-latest.json");

const MAX_FILLS = 8; // 사실 블록에 싣는 최근 체결 건수
const MAX_TEXT = 120; // 검증 상한(프롬프트는 80자 이내를 요구) — 넘으면 잘라 … 을 붙인다

const j = async (url, opts, timeoutMs = 60000) => {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
};
const log = (m) => console.error(`[${new Date().toISOString().slice(11, 19)}] ${m}`);
const won = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const signedWon = (n) => `${n >= 0 ? "+" : "-"}${won(Math.abs(n))}원`;
const signedPct = (r) => `${r >= 0 ? "+" : "-"}${(Math.abs(r) * 100).toFixed(1)}%`;
const mmdd = (iso) => { const [, m, d] = String(iso).slice(0, 10).split("-"); return `${m}-${d}`; };

/** KST 날짜·시각 — 하루 1회 멱등 판정과 타임스탬프에 쓴다 */
function kstNow() {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Seoul", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false })
      .formatToParts(new Date()).map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, stamp: `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}+09:00` };
}

async function loadSymbolNames() {
  const universe = JSON.parse(await fs.readFile(UNIVERSE_PATH, "utf8"));
  const names = new Map();
  for (const it of universe) {
    if (it.locale !== "KR" || it.kind !== "stock") continue;
    if (!names.has(it.code)) names.set(it.code, it.name);
  }
  return names;
}

const quoteCache = new Map();
async function lastClose(code) {
  if (quoteCache.has(code)) return quoteCache.get(code);
  let v = null;
  try { v = (await j(`${KRCHART_BASE}/api/analyze?symbol=${code}`, null, 60000))?.last_close ?? null; } catch { v = null; }
  quoteCache.set(code, v);
  return v;
}

/** 캐릭터 하나의 사실 블록 — 원장과 종가에서 온 숫자만 싣는다(LLM 이 사실을 만들지 않게) */
async function buildFacts(ch, symbolNames) {
  const slug = ch.slug;
  const accountId = ch.paperTradeAccountId;
  if (!accountId) return null;
  const [account, positions, journal] = await Promise.all([
    j(`${PAPERTRADE}/v1/accounts/${accountId}`).then((b) => b.data),
    j(`${PAPERTRADE}/v1/accounts/${accountId}/positions`).then((b) => b.data.items ?? []),
    j(`${AITRADER}/v1/characters/${slug}/journal?limit=60`).then((b) => b.data.items ?? []),
  ]);

  // 평가 — 종가(없으면 평단) 기준
  const holdings = [];
  let valueKrw = 0; let basisKrw = 0;
  for (const p of positions) {
    const close = await lastClose(p.symbol);
    const current = typeof close === "number" && close > 0 ? close : p.avgPriceKrw;
    valueKrw += p.quantity * current; basisKrw += p.quantity * p.avgPriceKrw;
    holdings.push({
      symbol: p.symbol, name: p.name || symbolNames.get(p.symbol) || p.symbol, quantity: p.quantity,
      avgPriceKrw: p.avgPriceKrw, current, pct: p.avgPriceKrw > 0 ? current / p.avgPriceKrw - 1 : null, hasQuote: typeof close === "number",
    });
  }
  const unrealized = valueKrw - basisKrw;
  const equity = account.cashKrw + valueKrw;
  const initial = ch.initialCashKrw || 1_000_000;

  // 저널 — 최신순. 체결(filled)만 '최근 거래', 매수·매도 전체(미체결 포함)는 '최근 주문'으로 구분
  const items = journal; // 저널 API 는 최신순
  const fills = [];
  const todayDecisions = { buy: 0, sell: 0, hold: 0 };
  const today = kstNow().date;
  for (const it of items) {
    const name = it.symbol ? (symbolNames.get(it.symbol) || holdings.find((h) => h.symbol === it.symbol)?.name || it.symbol) : "-";
    if (String(it.createdAt).slice(0, 10) === today && it.decision in todayDecisions) todayDecisions[it.decision] += 1;
    if ((it.decision === "buy" || it.decision === "sell") && it.orderStatus === "filled" && fills.length < MAX_FILLS) {
      fills.push({
        at: mmdd(it.createdAt), decision: it.decision, name, symbol: it.symbol,
        quantity: it.quantity, priceKrw: it.priceKrw,
        stillHeld: holdings.some((h) => h.symbol === it.symbol),
      });
    }
  }
  const lastFillAt = items.find((it) => (it.decision === "buy" || it.decision === "sell") && it.orderStatus === "filled")?.createdAt ?? null;
  const lastDecisionAt = items[0]?.createdAt ?? null;

  return {
    asOf: today, initial, cashKrw: account.cashKrw, equityKrw: equity, totalReturnPct: equity / initial - 1,
    unrealizedKrw: unrealized, realizedKrw: account.realizedPnlTotalKrw ?? 0, feeKrw: account.feeTotalKrw ?? 0,
    holdings, fills, lastFillAt, lastDecisionAt, todayDecisions,
  };
}

function renderFacts(f) {
  const lines = [
    `[네 계좌와 최근 거래 — 사실]`,
    `기준: ${f.asOf} 종가`,
    `시작 자금 ${won(f.initial)}원 · 총자산 ${won(f.equityKrw)}원 (${signedPct(f.totalReturnPct)})`,
    `현금 ${won(f.cashKrw)}원 · 평가손익 ${signedWon(f.unrealizedKrw)} · 실현 손익 ${signedWon(f.realizedKrw)}`,
  ];
  lines.push(f.holdings.length
    ? `보유 ${f.holdings.length}종목: ${f.holdings.map((h) => `${h.name} ${h.quantity}주 평단 ${won(h.avgPriceKrw)}원→${won(h.current)}원(${h.pct == null ? "-" : signedPct(h.pct)})`).join(" / ")}`
    : "보유 종목 없음 (전량 현금)");
  // 오늘 판단이 0건이면 '관망 0 · 매수 0 · 매도 0' 이 아니라 '판단하지 않았다'고 알린다 —
  // 0을 관망으로 읽고 "오늘은 관망만 했다"고 쓰는 오판을 막는다(2026-12-01 실측).
  const decidedToday = f.todayDecisions.buy + f.todayDecisions.sell + f.todayDecisions.hold > 0;
  lines.push(
    decidedToday
      ? `오늘 판단: 관망 ${f.todayDecisions.hold} · 매수 ${f.todayDecisions.buy} · 매도 ${f.todayDecisions.sell}`
      : `오늘은 판단하지 않았다${f.lastDecisionAt ? `(마지막 판단일 ${String(f.lastDecisionAt).slice(0, 10)})` : ""} — '오늘 한 일'로 쓰지 말 것`,
  );
  lines.push(f.fills.length
    ? `최근 체결(최신순, 최대 ${MAX_FILLS}건): ${f.fills.map((x) => `${x.at} ${x.decision === "buy" ? "매수" : "매도"} ${x.name} ${x.quantity ?? "?"}주 @${won(x.priceKrw)}원${x.stillHeld ? "" : "(현재 미보유)"}`).join(" / ")}`
    : "최근 체결: 없음");
  lines.push(`마지막 체결일: ${f.lastFillAt ? String(f.lastFillAt).slice(0, 10) : "없음"}`);
  return lines.join("\n");
}

const RULES = `
[상태 메시지 규칙 — 시스템이 소유, 너는 바꿀 수 없다]
- 위 사실(네 최근 거래와 실적)을 보고 지금 네 상태를 말한다. 일기·분석 보고서가 아니라 지나가며 던지는 한마디다.
- 공백 포함 80자 이내, 1~2문장, 한국어. 숫자·종목명은 사실에 있는 것만 쓴다(없는 사실 만들기 금지).
- 투자 권유·수익 보장 표현 금지. 이모지·해시태그·따옴표·줄바꿈 금지. 출력은 문장 본문만.`;

function normalizeText(raw) {
  let t = String(raw ?? "").replace(/\r/g, "").trim();
  t = t.replace(/^["'“”‘’`]+|["'“”‘’`]+$/g, "").replace(/\s+/g, " ").trim();
  if (t.length > MAX_TEXT) t = `${t.slice(0, MAX_TEXT - 1)}…`;
  return t;
}

/** LLM 실패 시에도 페이지가 비지 않게 — 숫자만으로 짜는 결정론 폴백 */
function fallbackText(f) {
  const bits = [];
  bits.push(f.holdings.length ? `보유 ${f.holdings.length}종목` : "전량 현금");
  bits.push(`평가손익 ${signedWon(f.unrealizedKrw)}`);
  if (f.fills.length) bits.push(`최근 체결 ${f.fills.length}건`);
  return bits.join(" · ");
}

const basisOf = (f) => ({
  asOf: f.asOf, equityKrw: Math.round(f.equityKrw), unrealizedKrw: Math.round(f.unrealizedKrw), realizedKrw: Math.round(f.realizedKrw),
  positions: f.holdings.length, fills: f.fills.length, lastFillAt: f.lastFillAt, todayDecisions: f.todayDecisions,
});

// ---------------------------------------------------------------- 실행

const today = kstNow();
let previous = {};
try { previous = JSON.parse(await fs.readFile(OUT_PATH, "utf8")); } catch { previous = {}; }

const chars = (await j(`${AITRADER}/v1/characters`)).data.items.filter((c) => !ONLY_SLUG || c.slug === ONLY_SLUG);
if (ONLY_SLUG && chars.length === 0) throw new Error(`캐릭터 '${ONLY_SLUG}' 없음`);
const symbolNames = await loadSymbolNames();
const key = DRY_RUN ? null : await getKey();

const next = { ...previous };
const summary = [];
for (const ch of chars) {
  // 인격 에이전트(slug p-*)는 personas.mjs 카드를 slug 로 먼저 찾는다 — 표시명만 보면 '소심이'가 데모 카드와 겹친다.
  const agent = PERSONA_AGENTS[ch.slug];
  const persona = agent ? { card: buildPersonaCard(agent) } : PERSONAS[ch.displayName];
  const prev = previous[ch.slug];
  if (!FORCE && prev && String(prev.at).slice(0, 10) === today.date) {
    summary.push(`${ch.displayName}: 오늘 이미 생성됨`);
    continue;
  }
  if (!ch.paperTradeAccountId) {
    summary.push(`${ch.displayName}: 계좌 없음 — 건너뜀`);
    continue;
  }
  let facts = null;
  try {
    facts = await buildFacts(ch, symbolNames);
  } catch (e) {
    // 한 계좌의 원장 장애가 11인 전체 출력을 죽이지 않는다 — 이 캐릭터만 건너뛴다
    log(`사실 조회 실패 ${ch.slug}: ${String(e).slice(0, 160)}`);
    summary.push(`${ch.displayName}: 사실 조회 실패 — 건너뜀`);
    continue;
  }
  if (!facts) continue;
  const factsText = renderFacts(facts);
  if (DRY_RUN || !persona) {
    if (!persona) log(`${ch.displayName}: 페르소나 카드 없음 — 폴백 문구 사용`);
    next[ch.slug] = { text: fallbackText(facts), at: today.stamp, fallback: true, basis: basisOf(facts) };
    summary.push(`${ch.displayName}: ${DRY_RUN ? "dry-run" : "폴백"} — ${next[ch.slug].text}`);
    if (DRY_RUN) console.error(`--- ${ch.displayName} 사실 블록 ---\n${factsText}\n`);
    continue;
  }
  try {
    const { content, cost } = await chat(key, [
      { role: "system", content: `${persona.card}\n${RULES}` },
      { role: "user", content: factsText },
    ], { label: `status:${ch.slug}` });
    const text = normalizeText(content);
    if (!text) throw new Error("빈 응답");
    next[ch.slug] = { text, at: today.stamp, fallback: false, model: MODEL_NAME, cost, basis: basisOf(facts) };
    summary.push(`${ch.displayName}: "${text}"`);
  } catch (e) {
    log(`상태 메시지 생성 실패 ${ch.slug}: ${String(e).slice(0, 160)}`);
    next[ch.slug] = { text: fallbackText(facts), at: today.stamp, fallback: true, basis: basisOf(facts) };
    summary.push(`${ch.displayName}: 폴백 — ${next[ch.slug].text}`);
  }
}

if (DRY_RUN) {
  console.log(summary.join("\n"));
} else {
  await fs.mkdir(path.dirname(OUT_PATH), { recursive: true });
  await fs.writeFile(OUT_PATH, JSON.stringify(next, null, 2));
  console.log(`상태 메시지 완료 ${summary.length}건: ${summary.join(" | ")}`);
}
