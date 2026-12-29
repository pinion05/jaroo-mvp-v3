#!/usr/bin/env node
// 커뮤니티 민심 소스 — tossjongto API(토스증권 종목토론방 아카이브·익명 조회)에서 상위 종목별
// 최신 게시글을 받아 LLM 으로 요약하고, 결과를 날짜별 캐시에 남긴다. 네이버 뉴스 50건이
// "크롤러(:13020)는 원문만, LLM 해석은 jaroo"로 나뉘 것과 같은 책임 분리다.
//
//   tossjongto(:18791, raw JSON)  →  이 모듈(fetch+LLM+캐시)  →  sources.mjs SOURCES.community  →  탑승이·메뚜기 덤프 블록
//
// 두 가지 경로(둘 다 같은 캐시·가드를 쓴다)
//   A. 핫 피드   — 커뮤니티를 "자기 소스"로 가진 트레이더(탑승이·메뚜기)의 덤프 블록. 공통 피드가 아니다.
//   B. 조회(lookup) — 패턴분석기(krchart /api/analyze?symbol=)처럼, 타 소스(뉴스 종목·보유 종목)에서 뽑은 코드를
//      tossjongto /api/lookup 에 넣어 그 종목의 민심만 가져온다 → 보유 종목 증거 줄·[뉴스 종목 — 내 소스로 확인] 줄에 붙는다.
//
// 데이터 흐름
//   1) GET /api/morning            아침 브리핑(핫 TOP10 ∪ 실시간 인기 TOP10, 최대 20종목). 없으면 /api/hot 으로 폴백.
//   1b) GET /api/lookup?codes=     코드 → subjectId(KR 은 ISIN 유도)·종목명·오늘 핫/인기 순위 (조회 경로)
//   2) GET /api/comments?subjectId&sort=RECENT&pages=N   종목별 최신 글 N×11건(중복 제거)
//   3) LLM 요약 — prompts/community-sentiment.txt(10회 튜닝 최종안 v8, solar-mini 용이지만 상위 모델에도 무해)
//   4) 코드 가드 — 무투자 분기 강제 · 키워드 3개·금지어 제거 · key_event 채움 · tone 코드 계산
//   5) 캐시 — output/community-summary-cache/<KST 날짜>/<subjectId>.json (글 해시 일치 또는 TTL 내 재사용)
//
// 환경변수
//   COMMUNITY_BASE_URL (기본 https://pop-os.tailcff214.ts.net:18791 · tailnet HTTPS 게이트)
//   COMMUNITY_PAGES (종목당 페이지, 11건/페이지, 기본 5) · COMMUNITY_MAX_STOCKS (기본 20)
//   COMMUNITY_CACHE_TTL_MIN (같은 날 같은 종목 재요약 없이 재사용, 기본 180) · COMMUNITY_LLM_CONCURRENCY (기본 3)
//   COMMUNITY_HOT_BUDGET_MS(180000) · COMMUNITY_LOOKUP_BUDGET_MS(240000) — 시간 예산, 넘기면 시작 안 한 종목은 건너뜀(턴 타임아웃 보호)
//   AI_TRADER_COMMUNITY_MODEL (요약 모델, 기본 upstage/solar-mini-4-5) · COMMUNITY_SOURCE_REQUIRED=1 (실패 시 throw, 기본은 빈 블록)
//
// CLI: node scripts/ai-trader/community-summary.mjs [--pages 5] [--limit 3] [--refresh] [--json] [--codes 005930,NVDA (핫 피드 없이 조회만)]

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { chat, getKey } from "./llm.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROMPT_PATH = path.join(__dirname, "prompts", "community-sentiment.txt");
/** 요약 모델 — 프롬프트 v8 를 튜닝한 모델(감정 벤치 11모델 중 최다수결 90%·최속·gpt-4o-mini 의 1/3~1/5 비용).
 *  추론 모델(deepseek-v4.1-flash + reasoning)에 돌리면 종목당 12~16k 추론 토큰($0.01·2분)이 나왔다(2026-12-29 실측) —
 *  100건 요약엔 과하다. AI_TRADER_COMMUNITY_MODEL 로 바꿀 수 있다. */
export const COMMUNITY_MODEL = "upstage/solar-mini-4-5";
export const CACHE_DIR = path.join(__dirname, "output", "community-summary-cache");

const int = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? Math.round(n) : d; };
const trimSlash = (s) => String(s).replace(/\/+$/, "");
// 18791 은 tailscale serve 의 HTTPS 게이트다(로컬 원본 포트는 8791 http) — http 로 보내면 400 "HTTP request to an HTTPS server".
export const communityBase = () => trimSlash(process.env.COMMUNITY_BASE_URL ?? "https://pop-os.tailcff214.ts.net:18791");

export function kstDate(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}
export function kstClock(now = new Date()) {
  return new Date(now.getTime() + 9 * 3600 * 1000).toISOString().slice(11, 16);
}
/** 'A005930' → '005930'(KR 6자리). 그 외(US 코드 등)는 그대로. 보유종목 code·피크 코드와 맞춘다. */
export const stockCode6 = (c) => (/^A\d{6}$/.test(String(c ?? "")) ? String(c).slice(1) : String(c ?? ""));
const sameCode = (a, b) => stockCode6(a) === stockCode6(b);

// ---------------------------------------------------------------- 코드 가드 (프롬프트 README 의 4가지)

const TONE_LABEL = { panic: "패닉", fear: "공포", neutral: "중립", hope: "희망", euphoria: "과열" };
/** 개수만으로 tone 계산 — 중립·노이즈 ≥70%면 neutral, r=P/(P+N) 5단계, panic 은 부정이 절반 이상일 때만. */
export function codeTone(P, N, Z) {
  const tot = Math.max(1, P + N + Z);
  const r = P / Math.max(1, P + N);
  if (Z / tot >= 0.7 && Math.abs(P - N) / tot < 0.15) return "neutral";
  if (r >= 0.75) return "euphoria";
  if (r >= 0.6) return "hope";
  if (r >= 0.4) return "neutral";
  return N / tot >= 0.5 ? "panic" : "fear";
}
export const toneLabel = (t) => TONE_LABEL[t] ?? t;

const KEYWORD_BANNED = [
  /산타|크리스마스|메리|연말|앱|토스|체결|지연|호가|커뮤니티|게시판/,
  /손절|로스컷|물타기|익절|음전|양전|평단|상폐|개잡주|불안|후회|급락|급등|레버리지|단타|재진입|매집|본전|탈출|존버|데이짱|데이장|장외거래|OTC/,
];
export function cleanKeywords(list, name) {
  const out = [];
  for (const k of (Array.isArray(list) ? list : [])) {
    const s = String(k ?? "").trim();
    if (!s || s.length > 24 || s === name) continue;
    if (/^[\d.,%~:\s원만억]+$/.test(s)) continue; // 가격·비율 조각("713", "100%", "4만원")은 사실이 아니라 숫자 조각이다
    if (KEYWORD_BANNED.some((re) => re.test(s))) continue;
    if (out.some((x) => x.includes(s) || s.includes(x))) continue; // 한 사실 쪼개기·중복
    out.push(s);
    if (out.length === 3) break;
  }
  return out.length ? out : ["투자정보없음"];
}

/** LLM 원 출력 → 정규화된 요약. n=글 개수. 모델이 놓친 가드를 코드가 닫는다. */
export function applyGuards(raw, n, { name = "" } = {}) {
  const r = raw && typeof raw === "object" ? raw : {};
  const P = Math.max(0, Math.round(Number(r.sentiment?.positive) || 0));
  const N = Math.max(0, Math.round(Number(r.sentiment?.negative) || 0));
  const Z = Math.max(0, n - P - N);
  const noInfo = P + N <= 5 || Z >= n * 0.95;
  const catalysts = Array.isArray(r.catalysts) ? r.catalysts : [];
  const confirmed = catalysts.filter((c) => c && (c.type === "event" || c.type === "plan") && c.event).map((c) => String(c.event));
  let keyEvent = typeof r.key_event === "string" && r.key_event.trim() && r.key_event.trim() !== "없음" ? r.key_event.trim() : "없음";
  if (keyEvent === "없음" && confirmed.length) keyEvent = confirmed[0];
  const points = (arr) => (Array.isArray(arr) ? arr : []).filter((p) => p && typeof p === "object").slice(0, 3)
    .map((p) => ({ point: String(p.point ?? "").trim(), posts: Array.isArray(p.posts) ? p.posts.slice(0, 3) : [] })).filter((p) => p.point);
  return {
    sentiment: noInfo ? { positive: 0, negative: 0, neutral: n } : { positive: P, negative: N, neutral: Z },
    noise_ratio: noInfo ? 1 : Math.min(1, Math.max(0, Number(r.noise_ratio) || 0)),
    tone: noInfo ? "neutral" : codeTone(P, N, Z),
    summary: noInfo ? "투자 정보 없음." : String(r.summary ?? "").trim() || "(요약 없음)",
    keywords: noInfo ? ["투자정보없음"] : cleanKeywords(r.keywords, name),
    bull: noInfo ? [] : points(r.bull),
    bear: noInfo ? [] : points(r.bear),
    key_event: noInfo ? "없음" : keyEvent,
    catalysts: noInfo ? [] : catalysts.slice(0, 3),
    noInfo,
  };
}

export function parseJsonObject(text) {
  let t = String(text ?? "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const a = t.indexOf("{"), b = t.lastIndexOf("}");
  if (a < 0 || b <= a) throw new Error(`JSON 객체 없음: ${t.slice(0, 80)}`);
  return JSON.parse(t.slice(a, b + 1));
}

// ---------------------------------------------------------------- tossjongto API

async function jget(url, timeoutMs = 30000) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) }).catch((e) => { throw new Error(`연결 실패 ${url}: ${e.message}`); });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(body).slice(0, 160)}`);
  return body;
}

/** 아침 브리핑(핫 TOP10 ∪ 실시간 인기 TOP10) → 없으면 핫 TOP10 */
export async function fetchTopStocks(base = communityBase()) {
  const m = await jget(`${base}/api/morning`).catch(() => null);
  const list = m?.report?.report?.stocks;
  if (Array.isArray(list) && list.length) {
    return list.map((s, i) => ({
      subjectId: s.subjectId, code: s.code, name: s.name,
      hotRank: s.hotRank ?? null, rtRank: s.rtRank ?? null, order: i + 1,
      recentCommentCount: s.recentCommentCount ?? null, fluctuation: s.fluctuation ?? null, risk: Boolean(s.risk),
    }));
  }
  const h = await jget(`${base}/api/hot`);
  return (h?.boards ?? []).map((b, i) => ({
    subjectId: b.subjectId, code: b.stockCode, name: b.stockName, hotRank: b.rank ?? i + 1, rtRank: null, order: i + 1,
    recentCommentCount: b.recentCommentCount ?? null, fluctuation: b.fluctuation ?? null, risk: Boolean(b.risk),
  }));
}

/** 코드 일괄 조회 → 커뮤니티 종목(틀은 핫 피드와 같다). 못 찾은 코드는 빠진다. */
export async function lookupStocks(base, codes) {
  const list = [...new Set((codes ?? []).map((c) => String(c ?? "").trim().toUpperCase()).filter((c) => /^[0-9A-Z._-]{1,12}$/.test(c)))];
  if (!list.length) return [];
  const out = [];
  for (let i = 0; i < list.length; i += 40) {
    const d = await jget(`${base}/api/lookup?codes=${list.slice(i, i + 40).map(encodeURIComponent).join(",")}`, 45000);
    for (const r of d?.results ?? []) {
      if (!r?.found || !r.subjectId) continue;
      out.push({
        subjectId: r.subjectId, code: r.stockCode || r.code, name: r.name || r.code, order: out.length + 1,
        hotRank: r.hotRank ?? null, rtRank: r.rtRank ?? null, recentCommentCount: null, fluctuation: null, risk: false, lookedUp: true,
      });
    }
  }
  return out;
}

export async function fetchComments(base, subjectId, pages) {
  // 캐시 미스 시 tossjongto 가 Toss 에서 순차 조회한다 — 미국 종목은 30초를 넘기는 경우가 있었다(2026-12-29 실측) → 60초·1회 재시도
  const url = `${base}/api/comments?subjectType=STOCK&subjectId=${encodeURIComponent(subjectId)}&sort=RECENT&pages=${pages}`;
  let d;
  try { d = await jget(url, 60000); }
  catch (e) { await new Promise((r) => setTimeout(r, 1500)); d = await jget(url, 60000); }
  const seen = new Set();
  const out = [];
  for (const c of d?.comments ?? []) {
    const id = String(c?.id ?? "");
    const text = String(c?.text ?? "").replace(/\s+/g, " ").trim();
    if (!id || seen.has(id) || !text) continue;
    seen.add(id);
    out.push({ id, title: String(c?.title ?? "").trim(), text, like: Number(c?.like) || 0, createdAt: c?.createdAt ?? null });
  }
  return { comments: out, totalCount: d?.totalCount ?? null };
}

/** 프롬프트 입력 — 프로젝트 규약 "[i](공감 k) 제목 본문" 한 줄(240자) */
export function formatPosts(comments) {
  return comments.map((c, i) => `[${i + 1}](공감 ${c.like}) ${c.title ? `${c.title} ` : ""}${c.text}`.slice(0, 240)).join("\n");
}

// ---------------------------------------------------------------- 캐시·요약

async function readCache(file) {
  try { return JSON.parse(await fs.readFile(file, "utf8")); } catch { return null; }
}
async function writeCache(file, obj) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, JSON.stringify(obj));
}

/** 동시 실행 워커 풀. budgetMs 를 넘기면 아직 시작하지 않은 종목은 null(건너뜀) — 시작한 종목은 끝까지 한다. */
async function pool(items, concurrency, worker, { t0 = Date.now(), budgetMs = 0, onSkip = () => {} } = {}) {
  const results = new Array(items.length);
  let next = 0;
  const run = async () => {
    while (next < items.length) {
      const i = next++;
      if (budgetMs && Date.now() - t0 > budgetMs) { onSkip(items[i]); results[i] = null; continue; }
      results[i] = await worker(items[i], i);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, run));
  return results;
}

/** 시간 예산 — Toss 업스트림이 느려도 턴 타임아웃(일일 스크립트 900초)을 침범하지 않게 한다. 시작한 종목은 끝까지. */
export const HOT_BUDGET_MS = Number(process.env.COMMUNITY_HOT_BUDGET_MS) > 0 ? Number(process.env.COMMUNITY_HOT_BUDGET_MS) : 180_000;
export const LOOKUP_BUDGET_MS = Number(process.env.COMMUNITY_LOOKUP_BUDGET_MS) > 0 ? Number(process.env.COMMUNITY_LOOKUP_BUDGET_MS) : 240_000;

/**
 * 상위 종목 목록 → 종목별 요약(캐시 우선). 반환 { stocks, meta }.
 * stocks[] — code·name·subjectId·hotRank·rtRank·order·recentCommentCount·fluctuation·n + applyGuards 필드 + model·cost·cachedAt
 */
export async function fetchCommunityDigest({
  key = null, base = communityBase(), pages = int(process.env.COMMUNITY_PAGES, 5), maxStocks = int(process.env.COMMUNITY_MAX_STOCKS, 20),
  ttlMin = int(process.env.COMMUNITY_CACHE_TTL_MIN, 180), concurrency = int(process.env.COMMUNITY_LLM_CONCURRENCY, 3),
  model = process.env.AI_TRADER_COMMUNITY_MODEL ?? COMMUNITY_MODEL, refresh = false, limit = null, log = () => {},
  cacheDir = CACHE_DIR, date = kstDate(), now = new Date(),
  hot = true, codes = [], exclude = [], budgetMs = null,
} = {}) {
  const t0 = Date.now();
  const budget = budgetMs ?? (hot ? HOT_BUDGET_MS : LOOKUP_BUDGET_MS);
  const meta = { date, base, model, requested: 0, summarized: 0, llmCalls: 0, cacheHits: 0, cost: 0, promptTokens: 0, completionTokens: 0, lookedUp: 0, skipped: 0 };
  const seen = new Set();
  let top = hot ? await fetchTopStocks(base) : [];
  top = top.filter((s) => s.subjectId && /^[A-Z]{2}[A-Z0-9]{8,14}$/.test(s.subjectId) && !seen.has(s.subjectId) && seen.add(s.subjectId));
  if (limit) top = top.slice(0, limit);
  top = top.slice(0, maxStocks);
  if (codes.length) {
    // 조회 경로 — 핫 피드에 이미 있는 종목(subjectId)은 요약 자체를 하지 않는다(중복 LLM 방지)
    const skip = new Set([...seen, ...exclude.filter(Boolean)]);
    let dropped = 0;
    const extra = (await lookupStocks(base, codes)).filter((s) => {
      if (skip.has(s.subjectId)) { dropped++; return false; }
      skip.add(s.subjectId);
      return true;
    });
    top = [...top, ...extra];
    meta.lookedUp = extra.length;
    meta.excluded = dropped;
  }
  meta.requested = top.length;
  const template = await fs.readFile(PROMPT_PATH, "utf8");
  let llmKey = key;
  const stocks = (await pool(top, concurrency, async (s) => {
    const file = path.join(cacheDir, date, `${s.subjectId}.json`);
    const cached = refresh ? null : await readCache(file);
    if (cached?.summary && Date.now() - Date.parse(cached.cachedAt) < ttlMin * 60_000) {
      meta.cacheHits++;
      return { ...s, ...cached.summary, n: cached.n, model: cached.model, cost: 0, cachedAt: cached.cachedAt, cache: "ttl" };
    }
    let comments = [], totalCount = null;
    try { ({ comments, totalCount } = await fetchComments(base, s.subjectId, pages)); }
    catch (e) {
      if (cached?.summary) { meta.cacheHits++; return { ...s, ...cached.summary, n: cached.n, model: cached.model, cost: 0, cachedAt: cached.cachedAt, cache: "stale" }; }
      log(`댓글 수집 실패 ${s.name}: ${e.message}`);
      return { ...s, ...applyGuards({}, 0), n: 0, totalCount, model: null, cost: 0, cachedAt: null, cache: "error", error: e.message.slice(0, 120) };
    }
    const hash = crypto.createHash("sha1").update(comments.map((c) => c.id).join(",")).digest("hex").slice(0, 12);
    if (cached?.summary && cached.hash === hash) {
      meta.cacheHits++;
      return { ...s, ...cached.summary, n: comments.length, totalCount, model: cached.model, cost: 0, cachedAt: cached.cachedAt, cache: "hash" };
    }
    if (!comments.length) {
      const summary = applyGuards({}, 0);
      await writeCache(file, { cachedAt: now.toISOString(), hash, n: 0, model: null, summary });
      return { ...s, ...summary, n: 0, totalCount, model: null, cost: 0, cachedAt: now.toISOString(), cache: "empty" };
    }
    if (!llmKey) llmKey = await getKey();
    const prompt = template.replace("{name}", s.name).replace("{n}", String(comments.length)).replace("{posts}", formatPosts(comments));
    // 추론 끔·2,000 토큰 한도 — 비추론 소형 모델은 본문 400~700 토큰이면 충분하다(연구 실측)
    const { content, cost, usage } = await chat(llmKey, [{ role: "user", content: prompt }], { label: `community:${stockCode6(s.code)}`, temperature: 0, model, reasoning: false, maxTokens: 2000 });
    meta.llmCalls++; meta.cost += cost;
    meta.promptTokens += usage?.prompt_tokens ?? 0; meta.completionTokens += usage?.completion_tokens ?? 0;
    let raw;
    try { raw = parseJsonObject(content); }
    catch (e) {
      log(`요약 파싱 실패 ${s.name}: ${e.message}`);
      const summary = applyGuards({}, comments.length);
      return { ...s, ...summary, n: comments.length, totalCount, model, cost, cachedAt: now.toISOString(), cache: "parse-error" };
    }
    const summary = applyGuards(raw, comments.length, { name: s.name });
    const rec = { cachedAt: now.toISOString(), hash, n: comments.length, model, summary };
    await writeCache(file, rec).catch((e) => log(`캐시 저장 실패 ${s.name}: ${e.message}`));
    meta.summarized++;
    return { ...s, ...summary, n: comments.length, totalCount, model: rec.model, cost, cachedAt: rec.cachedAt, cache: "new" };
  }, { t0, budgetMs: budget, onSkip: () => { meta.skipped++; } })).filter(Boolean);
  if (meta.skipped) log(`시간 예산 ${Math.round(budget / 1000)}초 소진 — 시작하지 않은 ${meta.skipped}종목 건너뜀`);
  meta.elapsedMs = Date.now() - t0;
  const lookup = stocks.filter((s) => s.lookedUp);
  return { stocks: stocks.filter((s) => !s.lookedUp), lookup, all: stocks, meta };
}

// ---------------------------------------------------------------- 직렬화 (덤프 블록 — 결정적)

const fmtPct = (v) => (v == null || !Number.isFinite(Number(v)) ? "" : ` · 등락 ${Number(v) > 0 ? "+" : ""}${Number(v).toFixed(1)}%`);
const pointsText = (arr) => (Array.isArray(arr) && arr.length ? arr.map((p) => p.point).join(" / ") : "");

/** 종목별 요약 → 덤프 블록. 같은 stocks 배열 → 같은 바이트. */
export function serializeCommunityBlock(stocks, { fetchedAt = null } = {}) {
  const head = "커뮤니티 민심 — 토스증권 종목토론방 상위 종목 · 각 종목 최신 글을 LLM 으로 요약(비공식 API·익명 조회)";
  if (!Array.isArray(stocks) || stocks.length === 0) return ""; // 레지스트리 계약: 빈 데이터 → 빈 블록
  if (stocks.length === 1 && stocks[0].unavailable) return `(커뮤니티 소스 ${stocks[0].unavailable})`;
  const lines = stocks.map((s, i) => {
    const rank = s.hotRank ? `핫 ${s.hotRank}위` : s.rtRank ? `인기 ${s.rtRank}위` : "-";
    const base = `[${i + 1}] ${s.name}(${stockCode6(s.code)}) · ${rank}${s.recentCommentCount != null ? ` · 최근 댓글 ${s.recentCommentCount}` : ""}${fmtPct(s.fluctuation)}${s.risk ? " · 리스크" : ""}`;
    if (s.error) return `${base} · 수집 실패(${s.error})`;
    if (s.noInfo || !s.n) return `${base} · ${s.n ? `게시글 ${s.n}건 중 투자 언급 없음` : "게시글 없음"} — 민심 요약 없음`;
    const { positive: P, negative: N, neutral: Z } = s.sentiment;
    return [
      `${base} · 민심 ${toneLabel(s.tone)}(긍정 ${P}·부정 ${N}·중립 ${Z} / ${s.n}건)`,
      `요약: ${s.summary}`,
      `키워드: ${s.keywords.join(" · ")}`,
      [s.bull?.length ? `강세: ${pointsText(s.bull)}` : null, s.bear?.length ? `약세: ${pointsText(s.bear)}` : null].filter(Boolean).join(" / ") || null,
      s.key_event && s.key_event !== "없음" ? `사건: ${s.key_event}` : null,
    ].filter(Boolean).join("\n");
  });
  return [head + (fetchedAt ? ` · 수집 ${fetchedAt}` : ""), ...lines].join("\n\n");
}

// ---------------------------------------------------------------- CLI

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const flag = (n) => args.includes(n);
  const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
  const codes = val("--codes", "") ? val("--codes", "").split(",").map((s) => s.trim()).filter(Boolean) : [];
  const digest = await fetchCommunityDigest({
    pages: int(val("--pages", process.env.COMMUNITY_PAGES), 5), limit: int(val("--limit", null), null), refresh: flag("--refresh"),
    hot: !flag("--codes") && codes.length === 0 ? true : !flag("--lookup-only"), codes,
    log: (m) => console.error(`[community] ${m}`),
  });
  const out = flag("--json")
    ? JSON.stringify(digest, null, 2)
    : `${serializeCommunityBlock([...digest.stocks, ...digest.lookup], { fetchedAt: `${digest.meta.date} ${kstClock()}` })}\n\n-- meta: ${JSON.stringify(digest.meta)}`;
  process.stdout.write(`${out}\n`);
}
