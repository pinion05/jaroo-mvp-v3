#!/usr/bin/env node
/**
 * 소스 레지스트리 — AI 트레이더 발굴 소스의 단일 정의.
 *
 * #369(멀티소스 v1)·#394(거래량)·#395(급락). 소스 하나를 추가할 때 바꿀 곳은
 * 이 파일 하나(+ 페르소나 카드·캐릭터 시드 각 1항목)다. 그전에는 소스 정의가
 * run-turn-live·dump-builder·turns·characters·daily.sh·status-message·api.test
 * 일곱 곳에 흩어져 있었고, 마지막 else 분기가 재무 전용이라 새 소스를 넣고
 * 분기를 빠뜨리면 재무 데이터를 다른 이름으로 내보내는 일이 에러 없이 일어났다
 * (2026-12-01 조사).
 *
 * 각 소스 항목(serialize·count·evidence 는 순수 함수 — import 만으로 I/O 가 없다):
 *   key       레지스트리 키 = CLI --source 값 = 덤프 meta.source
 *   title     사람이 읽는 소스 이름 — 다중 소스 덤프 블록의 제목(캐릭터명과 분리)
 *   unit      ② 흥미 지시문이 후보를 부르는 말("후보"/"기사")
 *   dataKey   sourceData 에 담기는 키(증거 수집·카운트가 찾는 키)
 *   evidenceLabel  보유 종목 증거 줄에 쓰는 꼬리표("[차트]" 등)
 *   serialize(sourceData)            소스 블록 텍스트 — 결정적(같은 입력 → 같은 바이트)
 *   count(sourceData)                덤프 meta.sourceCount
 *   evidence(holding, sourceData)    보유 종목의 오늘 증거 1줄, 없으면 null
 *   fetch()                          라이브 어댑터 — { sourceData, nameToCode, priceOf, log }
 *                                    (네트워크는 이 함수 안에서만)
 *   label / slug  [레거시] 1:1 단일 소스 캐릭터(--source 모드·--labels) 호환용.
 *                 새 소스는 채우지 않아도 된다 — 캐릭터→소스 조합은 turns.mjs PERSONAS 의
 *                 sources 배열이 소유한다. 소스는 여러 캐릭터가 공유할 수 있다.
 *
 * 새 소스 추가 절차:
 *   1) SOURCES 에 항목 추가
 *   2) turns.mjs PERSONAS 의 쓰는 캐릭터 카드에 sources: ['키', ...] 추가
 *   3) 새 캐릭터면 packages/ai-trader/src/characters.ts 에 시드 추가
 *   → test/sources.test.mjs 가 PERSONAS.sources ↔ SOURCES ↔ characters.ts 시드가
 *     서로 맞는지 검증한다. daily.sh 의 레거시 소스 목록은 여기서 파생된다.
 *
 * 환경변수(fetch 안에서만 읽는다):
 *   KRCHART_BASE_URL(기본 http://localhost:13100) · NEWS_BASE_URL · FINANCE_BASE_URL · DISCLOSURE_BASE_URL
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const UNIVERSE_PATH = path.resolve(__dirname, "..", "..", "src/lib/data/instrument-universe.json");

// ---------------------------------------------------------------- 결정적 포맷 (소스 블록 공용)

const won = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
/** 부호 붙은 고정 소수 — "+8.49" / "-18.65" */
const signed = (v, digits = 2) => `${Number(v) >= 0 ? "+" : ""}${Number(v).toFixed(digits)}`;
/** 백만원 → 억원(100 백만원 미만은 백만원 그대로) */
const eok = (mn) => (mn == null ? "?" : mn >= 100 ? `${Math.round(mn / 100)}억` : `${Math.round(mn)}백만`);
const numField = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);

// ---------------------------------------------------------------- 소스 블록 직렬화 (discovery.mjs 포맷 승계)

/** 뉴스 — `[n]\n본문` 연결 */
export function serializeNewsBlock(articles) {
  return articles.map((a, i) => `[${i + 1}]\n${a.text}`).join("\n\n");
}

/** 차트 — 3행 카드 (discovery.mjs fetchChart 포맷) */
export function serializeChartBlock(rows) {
  return rows
    .map((r, i) => {
      const p = r.top ?? {};
      const tgt = [p.target ? `목표 ${p.target}` : null, p.stop ? `손절 ${p.stop}` : null].filter(Boolean).join("·");
      return [
        `[${i + 1}] ${r.name}(${r.symbol}·${r.market}) [${r.side} 후보]`,
        `스코어 ${r.top_score} · ${r.bias} · 최상 패턴: ${p.kind ?? "?"}(${p.direction ?? "?"}·${p.status ?? "?"})${tgt ? " · " + tgt : ""}`,
        `추세 ${r.trend_label ?? "?"} · MA20 ${r.above_ma20 ? "위" : "아래"} · 전일 ${r.change_pct}% · 상승패턴 ${r.bullish_count}/${r.patterns}개 · 하락패턴 ${r.bearish_count}/${r.patterns}개`,
      ].join("\n");
    })
    .join("\n\n");
}

/** 원화 금액(원) → 짧은 표기("100억" / "32.6억" / "50백만") */
const krwEok = (wonAmt) => {
  if (wonAmt == null || !Number.isFinite(Number(wonAmt)) || Number(wonAmt) <= 0) return null;
  const n = Number(wonAmt);
  if (n >= 10_000_000_000) return `${Math.round(n / 1e8)}억`;
  if (n >= 100_000_000) return `${(n / 1e8).toFixed(1).replace(/\.0$/, "")}억`;
  return `${Math.round(n / 1e6)}백만`;
};
const mmddCompact = (dt) => {
  const s = String(dt ?? "");
  return s.length === 8 ? `${s.slice(4, 6)}/${s.slice(6, 8)}` : s;
};
const shortDisclosureTitle = (nm) => {
  let t = String(nm ?? "").trim().replace(/^(\[[^\]]*\]\s*)+/, "").replace(/\s+/g, " ");
  if (t.startsWith("주요사항보고서(") && t.endsWith(")")) t = t.slice("주요사항보고서(".length, -1);
  return t;
};
const formatDisclosureEvent = (e) => {
  const pts = `${Number(e.points) >= 0 ? "+" : ""}${e.points}`;
  const details = [
    pts,
    e.detail || null,
    numField(e.burn_ratio_pct) != null ? `소각 ${Number(e.burn_ratio_pct).toFixed(2)}%` : null,
    krwEok(e.amount),
    e.acq_method || null,
  ].filter(Boolean);
  const dt = mmddCompact(e.rcept_dt);
  return `${dt ? `[${dt}] ` : ""}${shortDisclosureTitle(e.report_nm)}(${details.join(" · ")})`;
};

/** 공시 — 최근 10거래일 호재·악재 점수 및 본문 보정 사건 카드 (dart-disclosure-crawler) */
export function serializeDisclosureBlock(items) {
  return items
    .map((it, i) => {
      const scoreStr = `${Number(it.score) >= 0 ? "+" : ""}${it.score}`;
      const cats = it.cats
        ? Object.entries(it.cats).map(([k, v]) => `${k} ${Number(v) >= 0 ? "+" : ""}${v}`).join(" · ")
        : "";
      const evs = (it.events ?? []).slice(0, 4).map(formatDisclosureEvent).join(" · ");
      const head = `[${i + 1}] ${it.name}(${it.code}·${it.market}) [${it.side} ${it.rank ?? i + 1}위] 점수 ${scoreStr}${cats ? ` · ${cats}` : ""}`;
      return evs ? `${head}\n  사건: ${evs}` : head;
    })
    .join("\n\n");
}

/** 재무 — 총점·등급·F-Score·카테고리 (discovery.mjs blockFinance 포맷) */
export function serializeFinanceBlock(items) {
  return items
    .map((it) => {
      const cats = it.cats ? Object.entries(it.cats).map(([k, v]) => `${k} ${v}`).join(" · ") : "";
      return `[${it.no ?? "?"}] ${it.name}(${it.code}·${it.market}) 총점 ${it.score} · ${it.grade} · F-Score ${it.fscore ?? "?"} · 결산 ${it.basis}${cats ? `\n  ${cats}` : ""}`;
    })
    .join("\n\n");
}

/**
 * krchart 스크리너 기반 소스(거래량·급락) 공용 카드.
 * lead(r, no) — 첫 줄 꼬리("[거래량 상위 3위]") — 로 소스마다 머리말만 바꾼다.
 * 배율(vr20) = 최근 봉 거래량 ÷ 직전 20봉 평균. 연속(vol_streak) = 평균을 넘은 연속 봉 수.
 */
function serializeScreenerBlock(rows, lead) {
  return rows
    .map((r, i) => {
      const p = r.top ?? {};
      const pattern = p.kind ? `${p.kind}(${p.direction ?? "?"}·${p.status ?? "?"})` : null;
      const vr = numField(r.vr20);
      return [
        `[${i + 1}] ${r.name}(${r.symbol}·${r.market}) ${lead(r, i + 1)}`,
        `거래량 배율 ${vr == null ? "?" : vr.toFixed(2)}배 · 평균 초과 ${r.vol_streak ?? "?"}일 연속 · 전일 ${signed(r.change_pct)}% · 거래대금 ${eok(r.value_mn)} · 종가 ${won(r.close)}`,
        `추세 ${r.trend_label ?? "?"} · MA20 ${r.above_ma20 ? "위" : "아래"} · 상승패턴 ${r.bullish_count ?? "?"}/${r.patterns ?? "?"}개 · 하락패턴 ${r.bearish_count ?? "?"}/${r.patterns ?? "?"}개${pattern ? ` · 대표 패턴: ${pattern}` : ""}`,
      ].join("\n");
    })
    .join("\n\n");
}

// ---------------------------------------------------------------- 보유 종목 증거 (이미 수집한 소스 데이터에서만)

const evidenceChart = (h, chartRows) => {
  const row = chartRows.find((r) => String(r.symbol) === String(h.code));
  return row ? `${row.side} 후보 ${row.rank}위 · 스코어 ${row.top_score} · ${row.top?.kind ?? "?"}` : "상위권 이탈";
};
const evidenceFinance = (h, items) => {
  const it = items.find((x) => String(x.code) === String(h.code));
  return it ? `total ${it.score} (${it.no}위) · ${it.grade}` : "권외";
};
const evidenceDisclosure = (h, items) => {
  const it = items.find((x) => String(x.code) === String(h.code));
  if (!it) return "상위권 밖";
  const scoreStr = `${Number(it.score) >= 0 ? "+" : ""}${it.score}`;
  const top = it.events?.[0];
  const ev = top ? ` · ${shortDisclosureTitle(top.report_nm)}(${Number(top.points) >= 0 ? "+" : ""}${top.points})` : "";
  return `${it.side} ${it.rank ?? it.no}위 · 점수 ${scoreStr}${ev}`;
};
const evidenceNews = (h, articles) => {
  const hits = articles
    .map((a, i) => (String(a.text || "").includes(h.name) ? i + 1 : 0))
    .filter((n) => n > 0);
  return hits.length > 0 ? `언급 ${hits.length}건(${hits.slice(0, 5).join(", ")})` : "언급 없음";
};
const evidenceRanked = (label, render) => (h, rows) => {
  const row = rows.find((r) => String(r.symbol) === String(h.code));
  return row ? `${label} ${row.no}위 · ${render(row)}` : `${label} 밖`;
};

// ---------------------------------------------------------------- 라이브 어댑터 공용

const trimSlash = (u) => u.replace(/\/+$/, "");
const krchartBase = () => trimSlash(process.env.KRCHART_BASE_URL ?? "http://localhost:13100");
const newsBase = () => trimSlash(process.env.NEWS_BASE_URL ?? "http://pop-os.tailcff214.ts.net:13020");
const financeBase = () => trimSlash(process.env.FINANCE_BASE_URL ?? "http://localhost:8088");
const disclosureBase = () => trimSlash(process.env.DISCLOSURE_BASE_URL ?? "http://localhost:8089");

/** JSON GET/POST 헬퍼 — 논-200 은 본문 앞부분과 함께 throw */
export async function j(url, opts, timeoutMs = 60000) {
  const res = await fetch(url, { ...opts, signal: AbortSignal.timeout(timeoutMs) });
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}: ${JSON.stringify(body).slice(0, 200)}`);
  return body;
}

/** 뉴스·재무 소스의 실행 시세 — krchart 종목별 분석의 last_close (캐시) */
const quoteCache = new Map();
export async function quoteClose(code) {
  if (quoteCache.has(code)) return quoteCache.get(code);
  let v = null;
  try { v = (await j(`${krchartBase()}/api/analyze?symbol=${code}`, null, 60000))?.last_close ?? null; } catch { v = null; }
  quoteCache.set(code, v);
  return v;
}

/** 종목명 → 6자리 코드 (②픽 해석용) — 먼저 본 이름이 이긴다 */
function namesFrom(rows, codeOf) {
  const m = new Map();
  for (const r of rows) if (r.name && !m.has(r.name)) m.set(r.name, String(codeOf(r)));
  return m;
}
/** 스크리너 행의 종가 → 없으면 krchart 종가 폴백 (가격 부재로 매도가 스킵되는 사고 방지, 2026-11-27) */
function screenerPrice(rows) {
  const byCode = new Map(rows.map((r) => [String(r.symbol), r]));
  return async (code) => byCode.get(code)?.close ?? (await quoteClose(code));
}
/** 스크리너 응답에 results 배열이 있는지 — 없으면 throw, 있으면 그 배열 */
function requireResults(d) {
  if (!Array.isArray(d?.results)) throw new Error(`krchart 스크리너 응답에 results 없음: ${JSON.stringify(d).slice(0, 200)}`);
  return d.results;
}
/** 스크리너 응답 가드 — 구버전 krchart 는 모르는 정렬·필터를 에러 없이 무시하므로 행 조건까지 확인한다 */
function guardScreener(d, check, why) {
  if (!requireResults(d).every(check)) throw new Error(why);
}
const basisOf = (d) => d.results[0]?.last_date ?? String(d.started_at ?? "").slice(0, 10) ?? "?";

// ---------------------------------------------------------------- 거래량·급락 파라미터 (2026-12-01 전종목 실측 기준)

/** 배율 상위 — 2,535종목 중 배율 5배 이상·거래대금 3억 이상 54종목 */
const VOLUME_PARAMS = { top: 30, minVr: 5, minValueMn: 300 };
/** 급락(전일 대비) — -5% 이하·거래대금 3억 이상(유동성 없는 소형주 제외) */
const DROP_PARAMS = { top: 30, maxChangePct: -5, minValueMn: 300 };
/** 공시 점수 — 최근 10거래일 호재 상위 25 + 악재 하위 10 (pinion05/dart-disclosure-crawler) */
const DISCLOSURE_PARAMS = { days: 10, posTop: 25, negTop: 10 };

async function fetchScreener(params, query, check, why) {
  const d = await j(`${krchartBase()}/api/screener?top=${params.top}&${query}`, null, 150000);
  guardScreener(d, check, why);
  const rows = d.results.map((r, i) => ({ ...r, no: i + 1 }));
  return { d, rows };
}

// ================================================================ 레지스트리

export const SOURCES = {
  chart: {
    key: "chart",
    title: "차트 패턴 후보",
    label: "차트콕",
    slug: "chart-cok",
    unit: "후보",
    dataKey: "chartRows",
    evidenceLabel: "[차트]",
    serialize: (d) => serializeChartBlock(d.chartRows ?? []),
    count: (d) => (d.chartRows ?? []).length,
    evidence: (h, d) => evidenceChart(h, d.chartRows ?? []),
    /** 차트 패턴 점수 상위 — 상승 25 + 하락 15 (krchart /api/screener) */
    async fetch() {
      const base = krchartBase();
      const [bull, bear] = await Promise.all([
        j(`${base}/api/screener?top=25&direction=bullish&sort=rank`, null, 150000),
        j(`${base}/api/screener?top=15&direction=bearish&sort=rank`, null, 150000),
      ]);
      requireResults(bull);
      requireResults(bear);
      const chartRows = [
        ...(bull.results ?? []).map((r) => ({ ...r, side: "상승" })),
        ...(bear.results ?? []).map((r) => ({ ...r, side: "하락" })),
      ];
      return {
        sourceData: { chartRows },
        nameToCode: namesFrom(chartRows, (r) => r.symbol),
        priceOf: screenerPrice(chartRows),
        log: `차트 덤프: 상승 ${bull.results.length} + 하락 ${bear.results.length} (${basisOf(bull)} 기준)`,
      };
    },
  },
  news: {
    key: "news",
    title: "뉴스 기사",
    label: "뉴스콕",
    slug: "news-cok",
    unit: "기사",
    dataKey: "articles",
    evidenceLabel: "[뉴스]",
    serialize: (d) => serializeNewsBlock(d.articles ?? []),
    count: (d) => (d.articles ?? []).length,
    evidence: (h, d) => evidenceNews(h, d.articles ?? []),
    /** 네이버 메인뉴스 50건 — 업스트림이 pageSize>20 을 400 으로 거부(2026-11-20 실측)해 20씩 3페이지로 조립 */
    async fetch() {
      const base = newsBase();
      const pages = await Promise.all([1, 2, 3].map((p) => j(`${base}/api/news?fresh=1&limit=20&page=${p}`, null, 60000)));
      const seen = new Set();
      const articles = pages
        .flatMap((d) => d.articles ?? [])
        .filter((a) => {
          if (seen.has(a.url)) return false;
          seen.add(a.url);
          return true;
        })
        .slice(0, 50);
      const universe = JSON.parse(await fs.readFile(UNIVERSE_PATH, "utf8"));
      const nameToCode = new Map();
      for (const it of universe) {
        if (it.locale !== "KR" || it.kind !== "stock") continue;
        if (!nameToCode.has(it.name)) nameToCode.set(it.name, it.code);
        for (const alias of it.aliases ?? []) if (!nameToCode.has(alias)) nameToCode.set(alias, it.code);
      }
      return {
        sourceData: { articles },
        nameToCode,
        priceOf: quoteClose,
        log: `뉴스 덤프: ${articles.length}건(${pages.length}페이지 병합) · 유니버스 매칭표 ${nameToCode.size}항목`,
      };
    },
  },
  finance: {
    key: "finance",
    title: "재무 스코어",
    label: "재무콕",
    slug: "finance-cok",
    unit: "후보",
    dataKey: "financeItems",
    evidenceLabel: "[재무]",
    serialize: (d) => serializeFinanceBlock(d.financeItems ?? []),
    count: (d) => (d.financeItems ?? []).length,
    evidence: (h, d) => evidenceFinance(h, d.financeItems ?? []),
    /** 재무 스코어 상위 30 (dart-fs-crawler /api/scores/rank) */
    async fetch() {
      const d = await j(`${financeBase()}/api/scores/rank?top=30`, null, 120000);
      if (!Array.isArray(d?.list)) throw new Error(`재무 스코어 응답에 list 없음: ${JSON.stringify(d).slice(0, 200)}`);
      const financeItems = d.list.map((r, i) => ({
        no: i + 1, code: r.stock_code, name: r.corp_name, market: r.market,
        score: r.total_score, grade: r.grade ?? "", basis: r.basis ?? "", fscore: r.fscore ?? null,
        cats: Array.isArray(r.categories) ? Object.fromEntries(r.categories.map((c) => [c.name, c.points])) : null,
      }));
      return {
        sourceData: { financeItems },
        nameToCode: namesFrom(financeItems, (r) => r.code),
        priceOf: quoteClose,
        log: `재무 덤프: ${financeItems.length}종목 (${d.generated_at ?? "?"} 생성, ${d.basis ?? d.filter?.sort ?? ""})`,
      };
    },
  },
  volume: {
    key: "volume",
    title: "거래량 급증 종목",
    label: "거래량콕",
    slug: "volume-cok",
    unit: "후보",
    dataKey: "volumeRows",
    evidenceLabel: "[거래량]",
    serialize: (d) => serializeScreenerBlock(d.volumeRows ?? [], (_r, no) => `[거래량 상위 ${no}위]`),
    count: (d) => (d.volumeRows ?? []).length,
    evidence: (h, d) => evidenceRanked("거래량 상위", (r) => `${numField(r.vr20)?.toFixed(2) ?? "?"}배`)(h, d.volumeRows ?? []),
    /** 평소(20일 평균) 거래량의 배율 순 — krchart sort=volume (pinion05/krchart#1) */
    async fetch() {
      const p = VOLUME_PARAMS;
      const { d, rows } = await fetchScreener(
        p,
        `sort=volume&min_vr=${p.minVr}&min_value=${p.minValueMn}`,
        (r) => typeof r?.vr20 === "number" && typeof r?.vol_streak === "number",
        "krchart가 거래량 배율(vr20)을 주지 않음 — 구버전이 sort=volume 을 무시하고 있다. krchart#1 배포·재스캔 필요",
      );
      return {
        sourceData: { volumeRows: rows },
        nameToCode: namesFrom(rows, (r) => r.symbol),
        priceOf: screenerPrice(rows),
        log: `거래량 덤프: ${rows.length}종목 · 배율 ${p.minVr}배 이상 · 거래대금 ${p.minValueMn}백만원 이상 (${basisOf(d)} 기준)`,
      };
    },
  },
  drop: {
    key: "drop",
    title: "급락 종목",
    label: "급락콕",
    slug: "drop-cok",
    unit: "후보",
    dataKey: "dropRows",
    evidenceLabel: "[급락]",
    serialize: (d) => serializeScreenerBlock(d.dropRows ?? [], (_r, no) => `[급락 상위 ${no}위]`),
    count: (d) => (d.dropRows ?? []).length,
    evidence: (h, d) => evidenceRanked("급락 상위", (r) => `${signed(r.change_pct)}%`)(h, d.dropRows ?? []),
    /** 전일 대비 급락폭 순 — krchart sort=change_asc&max_change (pinion05/krchart#1) */
    async fetch() {
      const p = DROP_PARAMS;
      const { d, rows } = await fetchScreener(
        p,
        `sort=change_asc&max_change=${p.maxChangePct}&min_value=${p.minValueMn}`,
        (r) => typeof r?.change_pct === "number" && r.change_pct <= p.maxChangePct && typeof r?.vr20 === "number",
        "krchart가 급락 정렬(change_asc·max_change)을 적용하지 않음 — 구버전이 파라미터를 무시하고 있다. krchart#1 배포·재스캔 필요",
      );
      return {
        sourceData: { dropRows: rows },
        nameToCode: namesFrom(rows, (r) => r.symbol),
        priceOf: screenerPrice(rows),
        log: `급락 덤프: ${rows.length}종목 · 전일 대비 ${p.maxChangePct}% 이하 · 거래대금 ${p.minValueMn}백만원 이상 (${basisOf(d)} 기준)`,
      };
    },
  },
  disclosure: {
    key: "disclosure",
    title: "공시 점수",
    label: "공시콕",
    slug: "disclosure-cok",
    unit: "후보",
    dataKey: "disclosureItems",
    evidenceLabel: "[공시]",
    serialize: (d) => serializeDisclosureBlock(d.disclosureItems ?? []),
    count: (d) => (d.disclosureItems ?? []).length,
    evidence: (h, d) => evidenceDisclosure(h, d.disclosureItems ?? []),
    /** 공시 점수 상위 호재 25 + 하위 악재 10 (dart-disclosure-crawler /api/scores/rank) */
    async fetch() {
      const base = disclosureBase();
      const p = DISCLOSURE_PARAMS;
      const [pos, neg] = await Promise.all([
        j(`${base}/api/scores/rank?top=${p.posTop}&days=${p.days}&min_score=1&include_zero=0`, null, 60000),
        j(`${base}/api/scores/rank?top=${p.negTop}&days=${p.days}&max_score=-1&sort=asc&include_zero=0`, null, 60000),
      ]);
      if (!Array.isArray(pos?.list)) throw new Error(`공시 스코어(호재) 응답에 list 없음: ${JSON.stringify(pos).slice(0, 200)}`);
      if (!Array.isArray(neg?.list)) throw new Error(`공시 스코어(악재) 응답에 list 없음: ${JSON.stringify(neg).slice(0, 200)}`);
      const mapRow = (side) => (r, i) => ({
        rank: r.rank ?? i + 1,
        side,
        code: r.stock_code,
        name: r.corp_name,
        market: r.market,
        score: r.total_score,
        signal: r.signal ?? "neutral",
        cats: Array.isArray(r.categories) ? Object.fromEntries(r.categories.map((c) => [c.name, c.points])) : null,
        events: Array.isArray(r.events) ? r.events : [],
      });
      const seen = new Set();
      const disclosureItems = [
        ...pos.list.map(mapRow("호재")),
        ...neg.list.map(mapRow("악재")),
      ]
        .filter((it) => {
          if (!it.code || seen.has(it.code)) return false;
          seen.add(it.code);
          return true;
        })
        .map((it, i) => ({ ...it, no: i + 1 }));
      const win = pos.window ?? neg.window;
      const winStr = win?.from && win?.to ? `${win.from}~${win.to}, ${win.trading_days ?? p.days}거래일` : `${p.days}거래일`;
      return {
        sourceData: { disclosureItems },
        nameToCode: namesFrom(disclosureItems, (r) => r.code),
        priceOf: quoteClose,
        log: `공시 덤프: 호재 ${pos.list.length} + 악재 ${neg.list.length} (${winStr} 기준)`,
      };
    },
  },
};

/** 보유 종목 증거 줄에 놓는 순서 — 앞 세 개는 데이터가 없어도 고정 문구로 나간다(기존 덤프 포맷·골든 불변) */
export const EVIDENCE_LINE_ORDER = ["chart", "finance", "news", "volume", "drop", "disclosure"];
export const EVIDENCE_ALWAYS = new Set(["chart", "finance", "news"]);

export const SOURCE_KEYS = Object.keys(SOURCES);

/** 키 → 소스. 모르는 키는 후보 전체를 나열하며 throw — 조용한 폴백(=재무 취급)은 없다. */
export function getSource(key) {
  const src = SOURCES[key];
  if (!src) throw new Error(`알 수 없는 소스 '${key}' — 가능한 값: ${SOURCE_KEYS.join(" | ")}`);
  return src;
}

// ---------------------------------------------------------------- 소스 조합 (다중 소스)

/** 단일 키도 배열로 정규화. 빈 값·중복·모르는 키는 즉시 throw. */
export function normalizeSourceKeys(sources) {
  const keys = Array.isArray(sources) ? sources : [sources];
  if (keys.length === 0 || keys.some((k) => typeof k !== "string" || !k)) {
    throw new Error("소스 키가 비어 있다 — source: 'chart' 또는 sources: ['chart', ...]");
  }
  if (new Set(keys).size !== keys.length) throw new Error(`소스 키 중복: ${keys.join(", ")}`);
  for (const key of keys) getSource(key);
  return [...keys];
}

/**
 * 소스별 fetch 결과를 하나의 턴 입력으로 합친다.
 * sourceData 키는 소스별로 고유해야 하고(충돌은 throw), nameToCode 는 선언 순서 우선,
 * priceOf 는 앞 소스가 null 이면 다음 소스로 폴백한다(시세 조회 캐시는 호출마다 1회).
 */
export function mergeSourceResults(keys, results) {
  const normalized = normalizeSourceKeys(keys);
  if (normalized.length !== results.length) throw new Error("소스 키와 fetch 결과 개수가 다르다");
  const sourceData = {};
  const nameToCode = new Map();
  const priceFns = [];
  const logs = [];
  for (let i = 0; i < normalized.length; i++) {
    const r = results[i] ?? {};
    for (const [k, v] of Object.entries(r.sourceData ?? {})) {
      if (Object.hasOwn(sourceData, k)) throw new Error(`소스 데이터 키 충돌: ${k} (${normalized[i]})`);
      sourceData[k] = v;
    }
    for (const [name, code] of r.nameToCode ?? []) if (!nameToCode.has(name)) nameToCode.set(name, code);
    if (typeof r.priceOf === "function") priceFns.push(r.priceOf);
    if (r.log) logs.push(r.log);
  }
  const priceCache = new Map();
  const priceOf = async (code) => {
    if (priceCache.has(code)) return priceCache.get(code);
    let price = null;
    for (const fn of priceFns) {
      try { price = await fn(code); } catch { price = null; }
      if (price != null) break;
    }
    priceCache.set(code, price);
    return price;
  };
  return { sourceData, nameToCode, priceOf, logs, log: logs.join("\n") };
}

/** 소스 조합을 병렬로 fetch 후 병합한다. 각 fetch() 의 실패는 그대로 throw. */
export async function fetchSources(sources) {
  const keys = normalizeSourceKeys(sources);
  const results = await Promise.all(keys.map((key) => getSource(key).fetch()));
  return mergeSourceResults(keys, results);
}

/** CLI — `node sources.mjs --list` → "chart news finance volume drop" / `--labels` → "chart=차트콕 …" (daily.sh 용, 레거시 매핑 있는 소스만) */
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  if (args.includes("--labels")) {
    for (const k of SOURCE_KEYS) {
      if (SOURCES[k].label && SOURCES[k].slug) process.stdout.write(`${k}=${SOURCES[k].label}\n`);
    }
  } else if (args.includes("--json")) {
    const out = SOURCE_KEYS.map((k) => ({
      key: k, title: SOURCES[k].title,
      ...(SOURCES[k].label ? { label: SOURCES[k].label, slug: SOURCES[k].slug } : {}),
    }));
    process.stdout.write(`${JSON.stringify(out, null, 2)}\n`);
  } else {
    process.stdout.write(`${SOURCE_KEYS.join(" ")}\n`);
  }
}
