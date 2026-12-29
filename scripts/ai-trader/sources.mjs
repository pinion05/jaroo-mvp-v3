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
import { getKey } from "./llm.mjs";
import { fetchCommunityDigest, serializeCommunityBlock, stockCode6, toneLabel, communityBase, kstDate } from "./community-summary.mjs";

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

// ---------------------------------------------------------------- 뉴스 종목 확인 ([뉴스 종목 — 내 소스로 확인] 블록)
//
// 뉴스는 모든 트레이더가 공통으로 보는 후보 풀이다. 거기서 뽑은 종목을 각 트레이더가
// 자기 소스로 "돌려본다" — 패턴 점수는 차트를 보는 트레이더만, 배당은 다람이만.
// 소스 블록(상위 N개)은 그대로 두고, fetch 가 함께 받은 조회용 전체 리스트(lookup)에서 코드를 찾는다.
// 리스트 밖이면 "N위 밖" 로 사실대로 적는다 — 상위 목록에 없다고 "권외" 라고 말하지 않게.

const lookupRow = (rows, code, key = "symbol") => (rows ?? []).find((r) => String(r[key]) === String(code)) ?? null;
const score1 = (v) => (Number.isFinite(Number(v)) ? Number(v).toFixed(1) : "?");

/** 차트 패턴 — 스크리너와 같은 고정 파라미터·같은 rank 식이라 상위 목록의 점수와 비교할 수 있다.
 *  상위 500 안은 전체 순위로, 실시간으로 채운 행(live)은 "상위 500 밖"으로, 둘 다 없으면 "500위 밖"(돌려보지 못함)으로 말한다. */
const newsEvidenceChart = (h, d) => {
  const row = lookupRow(d.chartLookup, h.code);
  if (!row) return `패턴 종합 ${CHART_LOOKUP_TOP}위 밖`;
  const p = row.top ?? {};
  const pat = p.kind && p.active !== false ? `${p.kind}(${p.direction ?? "?"}·${p.status ?? "?"} ${score1(p.score)})` : "활성 패턴 없음";
  const pos = row.live ? `상위 ${CHART_LOOKUP_TOP} 밖` : `전체 ${row.no}위`;
  return `패턴 종합 ${score1(row.rank)}점(${pos}) · ${pat} · ${row.bias ?? "?"} ${row.net ?? "?"} · ${row.trend_label ?? "?"} · MA20 ${row.above_ma20 ? "위" : "아래"}`;
};
const newsEvidenceFinance = (h, d) => {
  const row = lookupRow(d.financeLookup, h.code, "code");
  return row ? `재무 ${score1(row.score)}점${row.grade ? `(${row.grade})` : ""} · 전체 ${row.no}위` : `재무 ${FINANCE_LOOKUP_TOP}위 밖`;
};
const newsEvidenceDisclosure = (h, d) => {
  const row = lookupRow(d.disclosureLookup, h.code, "code");
  if (!row) return `공시 점수 없음(${DISCLOSURE_PARAMS.days}거래일)`;
  const top = row.events?.[0];
  return `공시 ${Number(row.score) >= 0 ? "+" : ""}${row.score} · 전체 ${row.no}위${top ? ` · ${shortDisclosureTitle(top.report_nm)}` : ""}`;
};
const newsEvidenceDividend = (h, d) => {
  const row = lookupRow(d.dividendLookup, h.code, "code");
  return row?.notices?.length ? `배당 공시 ${row.notices.length}건 · 최근 [${mmddCompact(row.notices[0].date)}] ${shortDisclosureTitle(row.notices[0].reportNm)}` : `배당 공시 없음(${DIVIDEND_PARAMS.days}거래일)`;
};
/** 거래량·등락 — 자기 상위 목록에 없으면 차트 조회 리스트(같은 당일 스캔)의 배율·등락으로 말한다 */
const newsEvidenceVolume = (h, d) => {
  const r = evidenceRanked("거래량 상위", (x) => `${numField(x.vr20)?.toFixed(2) ?? "?"}배`)(h, d.volumeRows ?? []);
  if (!r.endsWith("밖")) return r;
  const row = lookupRow(d.chartLookup, h.code);
  return row ? `배율 ${numField(row.vr20)?.toFixed(2) ?? "?"}배 · 평균 초과 ${row.vol_streak ?? "?"}일 · 전일 ${signed(row.change_pct)}%` : r;
};
const newsEvidenceChange = (label, rowsKey) => (h, d) => {
  const r = evidenceRanked(label, (x) => `${signed(x.change_pct)}%`)(h, d[rowsKey] ?? []);
  if (!r.endsWith("밖")) return r;
  const row = lookupRow(d.chartLookup, h.code);
  return row ? `전일 ${signed(row.change_pct)}%` : r;
};

/** 코드 하나를 소스 하나로 확인한 한 줄 — 소스마다 newsEvidence 훅, 없으면 보유 종목 증거와 같은 evidence */
export function newsStockEvidence(key, stock, sourceData = {}) {
  const src = getSource(key);
  if (src.dataKey != null && sourceData[src.dataKey] == null) return null; // 오늘 가져오지 않은 소스
  return src.newsEvidence?.(stock, sourceData) ?? src.evidence?.(stock, sourceData) ?? null;
}

// ---------------------------------------------------------------- 커뮤니티 민심 ([커뮤니티] 증거)
//
// 토스증권 종목토론방 상위 종목의 LLM 요약(SOURCES.community — 탑승이·메뚜기의 자기 소스) + 타 소스 종목 조회(communityLookup).
// 보유 종목이 오늘 상위 목록에 있으면 민심·긍/부정 개수·키워드, 없으면 "상위 목록 없음" — 뉴스의 "언급 없음"처럼 사실대로.
export function communityStockLine(s) {
  if (!s) return null;
  if (s.unavailable) return "수집 실패";
  if (s.error) return "수집 실패";
  if (s.noInfo || !s.n) return "요약 없음";
  return `민심 ${toneLabel(s.tone)}(${s.sentiment.positive}/${s.sentiment.negative}) · ${s.keywords.slice(0, 2).join(" ")}`;
}
/** 보유/뉴스 종목의 커뮤니티 요약 — 핫 피드(communityStocks) 먼저, 없으면 조회 결과(communityLookup, 타 소스 종목을 tossjongto 에 넣어 받은 것) */
const findCommunityStock = (d, code) => {
  const c = stockCode6(code);
  return (d?.communityStocks ?? []).find((x) => stockCode6(x.code) === c) ?? (d?.communityLookup ?? []).find((x) => stockCode6(x.code) === c) ?? null;
};
const evidenceCommunity = (h, d) => {
  const s = findCommunityStock(d, h.code);
  return s ? communityStockLine(s) : "상위 목록 없음";
};
const communityNewsEvidence = (stock, d) => {
  const s = findCommunityStock(d, stock.code);
  return s && !s.unavailable ? communityStockLine(s) : null;
};
/** 조회 상한(환경변수 오버라이드) — 기본은 COMMUNITY_LOOKUP_DEFAULT_MAX. 종목당 약 $0.0001·수 초 */
export const COMMUNITY_LOOKUP_MAX = Number(process.env.COMMUNITY_LOOKUP_MAX) > 0 ? Math.round(Number(process.env.COMMUNITY_LOOKUP_MAX)) : 0;

/** 조회 상한 기본 24 — 보유(≤~6) + 자기 소스 후보(소스당 8) + 뉴스 종목(채우기). 종목당 약 $0.0001. */
export const COMMUNITY_LOOKUP_DEFAULT_MAX = 24;

/**
 * 커뮤니티 조회 대상 코드(순서 = 우선순위) — 보유 종목 → 자기 소스 후보(각 소스 상위 8) → 뉴스 종목(언급 많은 순).
 * "타 소스에서 뽑은 종목을 tossjongto 에 넣어 민심을 본다"의 대상 선정. [{code, why}] — why 는 덤프 줄에 그대로 붙는다.
 */
export function communityLookupTargets({ sourceData = {}, sources = [], holdings = [], newsStocks = [], max = COMMUNITY_LOOKUP_DEFAULT_MAX } = {}) {
  const out = [];
  const why = new Map();
  const push = (code, reason) => {
    const c = String(code ?? "").trim().toUpperCase();
    if (!c || why.has(c) || !/^[0-9A-Z._-]{1,12}$/.test(c)) return;
    why.set(c, reason);
    out.push(c);
  };
  for (const h of holdings) push(h.code, "보유");
  for (const key of sources) {
    if (key === "community" || key === "news") continue;
    const src = SOURCES[key];
    if (!src) continue;
    const rows = sourceData[src.dataKey] ?? [];
    rows.slice(0, 8).forEach((r, i) => push(r.symbol ?? r.code, `${src.evidenceLabel} ${r.no ?? i + 1}위`));
  }
  for (const s of newsStocks) push(s.code, `뉴스 ${s.articleNos.length}건`);
  return out.slice(0, max).map((code) => ({ code, why: why.get(code) }));
}

/**
 * [커뮤니티 민심 — 내 후보·보유 종목 조회] 블록 — 조회 결과를 줄당 1~2줄로. 보유가 0인 계좌에서도 증거 줄 밖에 보일 자리가 없어서
 * 이 섹션이 필요하다(2026-12-29 드라이런: 7픽이 전부 volume:N 만 인용). 인용은 "community:조회N".
 */
export function serializeCommunityLookupSection(lookup, targets = []) {
  const head = "## 커뮤니티 민심 — 내 후보·보유 종목 조회";
  const rows = (lookup ?? []).filter((s) => s && !s.error && !s.unavailable);
  if (!rows.length) return `${head}\n(오늘 조회 결과 없음)`;
  const whyOf = (s) => targets.find((t) => stockCode6(t.code) === stockCode6(s.code))?.why ?? null;
  const lines = rows.map((s, i) => {
    const base = `[조회 ${i + 1}] ${s.name}(${stockCode6(s.code)})${whyOf(s) ? ` · ${whyOf(s)}` : ""}`;
    if (s.noInfo || !s.n) return `${base} · ${s.n ? `게시글 ${s.n}건 중 투자 언급 없음` : "게시글 없음"} — 민심 없음`;
    const { positive: P, negative: N } = s.sentiment;
    return `${base} · 민심 ${toneLabel(s.tone)}(긍정 ${P}·부정 ${N} / ${s.n}건) · ${s.keywords.join(" · ")}${s.key_event && s.key_event !== "없음" ? ` · 사건: ${s.key_event}` : ""}\n  요약: ${s.summary}`;
  });
  return [head, "타 소스(내 후보·보유·뉴스)에서 고른 종목을 토스증권 종목토론방 민심으로 돌려본 줄이다(LLM 요약·비공식 API·최신 글 기준). 사실이고 사고 파는 건 네가 정한다. 인용은 community:조회N.", ...lines].join("\n");
}

/**
 * 패턴분석기의 completeChartLookup 과 같은 자리 — 커뮤니티를 자기 소스로 가진 트레이더가
 * 타 소스(뉴스 종목·보유 종목)에서 뽑은 코드를 tossjongto /api/lookup 에 넣어 민심 요약을 채운다.
 * sourceData.communityLookup 에 추가(핫 피드에 이미 있는 종목은 제외). 커뮤니티 소스를 가져오지 않은 턴이면 0.
 */
export async function completeCommunityLookup(sourceData, codes, { key = null, log = () => {}, limit = Math.max(COMMUNITY_LOOKUP_MAX, COMMUNITY_LOOKUP_DEFAULT_MAX), base = communityBase(), cacheDir = null, date = kstDate() } = {}) {
  if (!Array.isArray(sourceData?.communityStocks)) return 0;
  const wanted = [...new Set((codes ?? []).map((c) => String((typeof c === "object" ? c?.code : c) ?? "").trim().toUpperCase()).filter((c) => /^[0-9A-Z._-]{1,12}$/.test(c)))].slice(0, limit);
  if (!wanted.length) return 0;
  const have = new Set([...sourceData.communityStocks, ...(sourceData.communityLookup ?? [])].map((s) => s.subjectId).filter(Boolean));
  const { lookup, meta } = await fetchCommunityDigest({ key, hot: false, codes: wanted, exclude: [...have], log, base, date, ...(cacheDir ? { cacheDir } : {}) });
  const added = lookup.filter((s) => !have.has(s.subjectId));
  sourceData.communityLookup = [...(sourceData.communityLookup ?? []), ...added];
  const resolved = meta.lookedUp;
  const skipped = meta.excluded ?? 0; // 조회 전에 거른 핫 피드·기존 조회 종목
  log(`커뮤니티 조회: ${added.length}종목(LLM ${meta.llmCalls}회 · 캐시 ${meta.cacheHits} · $${meta.cost.toFixed(4)} · ${Math.round(meta.elapsedMs / 1000)}초) — 뉴스·보유 종목 ${wanted.length}개${skipped ? ` · 핫/기존 ${skipped}개 제외` : ""}${meta.skipped ? ` · 시간 예산으로 ${meta.skipped}개 건너뜀` : ""}${resolved < wanted.length - skipped - meta.skipped ? ` · 미해결 ${wanted.length - skipped - meta.skipped - resolved}` : ""}`);
  return added.length;
}

// ---------------------------------------------------------------- 라이브 어댑터 공용

const trimSlash = (u) => u.replace(/\/+$/, "");
const krchartBase = () => trimSlash(process.env.KRCHART_BASE_URL ?? "http://localhost:13100");
const newsBase = () => trimSlash(process.env.NEWS_BASE_URL ?? "http://pop-os.tailcff214.ts.net:13020");
const financeBase = () => trimSlash(process.env.FINANCE_BASE_URL ?? "http://localhost:8088");
/**
 * 재무 점수 캐시 유효기간 — dart-fs-refresh 타이머가 매일 04:30 에 raw 를 통째로 교체한다(#400).
 * raw 는 자동 갱신이 없어서 11/17 수집분이 3분기 공시 뒤에도 3주간 그대로 쓰였다
 * (2026-12-07 재수집 실측: 랭킹 2,094종목 중 408종목 점수 변동).
 */
export const FINANCE_TTL_MS = 24 * 60 * 60 * 1000;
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
/** 조회용 전체 리스트 상한 — 뉴스 종목 확인([뉴스 종목 — 내 소스로 확인])용. 소스 블록은 위 상위 N개 그대로다.
 *  차트 500 은 krchart /api/screener 의 top 상한, 재무·공시 1000 은 랭크 API 가 주는 최대 개수(2026-12-22 실측)다. */
const CHART_LOOKUP_TOP = 500;
const FINANCE_LOOKUP_TOP = 1000;
const DISCLOSURE_LOOKUP_TOP = 1000;
/** 급등(전일 대비) — +5% 이상·거래대금 3억 이상 (메뚜기 테마 대장주 후보) */
const SURGE_PARAMS = { top: 30, minChangePct: 5, minValueMn: 300 };
/** 대형주 — 코스피 시가총액 상위 (소심이) */
const LARGECAP_PARAMS = { top: 50 };
/** 배당 공시 — 최근 수집 10거래일, 종목 상위 25 (다람이) */
const DIVIDEND_PARAMS = { days: 10, top: 25 };
const NAVER_UA = "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36";
const naverStockBase = () => "https://m.stock.naver.com";
/** "177,800" → 178800 (쉼표 제거) */
const numKo = (v) => Number(String(v ?? "").replace(/,/g, ""));
/** 시가총액(백만원) → "1,068조" / "87,749억" */
const capText = (mn) => (mn == null ? "?" : mn >= 1_000_000 ? `${Math.round(mn / 1_000_000).toLocaleString("en-US")}조` : `${Math.round(mn / 100).toLocaleString("en-US")}억`);
const corpMarket = (cls) => ({ Y: "KOSPI", K: "KOSDAQ", N: "KOSDAQ", E: "기타" })[String(cls ?? "").toUpperCase()] ?? "?";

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
    newsEvidence: newsEvidenceChart,
    /** 차트 패턴 점수 상위 — 상승 25 + 하락 15 (krchart /api/screener). 함께 받는 chartLookup(종합 순위 상위 500 = API 상한)은
     *  소스 블록에 싣지 않는다 — 뉴스 종목 확인처럼 임의 종목의 점수를 같은 스캔에서 찾는 용도다.
     *  상위 500 밖인 종목은 completeChartLookup 이 실시간 분석으로 채운다. */
    async fetch() {
      const base = krchartBase();
      const [bull, bear, all] = await Promise.all([
        j(`${base}/api/screener?top=25&direction=bullish&sort=rank`, null, 150000),
        j(`${base}/api/screener?top=15&direction=bearish&sort=rank`, null, 150000),
        j(`${base}/api/screener?top=${CHART_LOOKUP_TOP}&sort=rank`, null, 150000),
      ]);
      requireResults(bull);
      requireResults(bear);
      requireResults(all);
      const chartRows = [
        ...(bull.results ?? []).map((r) => ({ ...r, side: "상승" })),
        ...(bear.results ?? []).map((r) => ({ ...r, side: "하락" })),
      ];
      const chartLookup = (all.results ?? []).map((r, i) => ({ ...r, no: i + 1 }));
      return {
        sourceData: { chartRows, chartLookup },
        nameToCode: namesFrom(chartRows, (r) => r.symbol),
        priceOf: screenerPrice(chartRows),
        log: `차트 덤프: 상승 ${bull.results.length} + 하락 ${bear.results.length} (${basisOf(bull)} 기준)\n차트 조회용: 종합 순위 상위 ${chartLookup.length}행`,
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
    newsEvidence: newsEvidenceFinance,
    /** 재무 스코어 상위 30 (dart-fs-crawler /api/scores/rank). 랭크 API 는 total_score desc 정렬이므로
     *  한 번에 상위 1000 을 받아 앞 30 은 소스 블록(financeItems), 전체는 뉴스 종목 확인용(financeLookup)으로 쓴다. */
    async fetch() {
      const d = await j(`${financeBase()}/api/scores/rank?top=${FINANCE_LOOKUP_TOP}`, null, 120000);
      if (!Array.isArray(d?.list)) throw new Error(`재무 스코어 응답에 list 없음: ${JSON.stringify(d).slice(0, 200)}`);
      // generated_at 은 raw/ 가 바뀐 뒤 처음 계산한 시각이다 — 하루를 넘으면 갱신이 멈춘 것이다
      const ageMs = Date.now() - Date.parse(d.generated_at ?? "");
      if (!(ageMs <= FINANCE_TTL_MS)) throw new Error(`재무 스코어 캐시 만료(TTL 24시간) — generated_at=${d.generated_at ?? "?"}. dart-fs-refresh 타이머와 :8088 서버 점검 필요`);
      const financeItems = d.list.slice(0, 30).map((r, i) => ({
        no: i + 1, code: r.stock_code, name: r.corp_name, market: r.market,
        score: r.total_score, grade: r.grade ?? "", basis: r.basis ?? "", fscore: r.fscore ?? null,
        cats: Array.isArray(r.categories) ? Object.fromEntries(r.categories.map((c) => [c.name, c.points])) : null,
      }));
      const financeLookup = d.list.map((r, i) => ({ no: r.rank ?? i + 1, code: r.stock_code, name: r.corp_name, score: r.total_score, grade: r.grade ?? "" }));
      return {
        sourceData: { financeItems, financeLookup },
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
    newsEvidence: newsEvidenceVolume,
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
    newsEvidence: newsEvidenceChange("급락 상위", "dropRows"),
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
    newsEvidence: newsEvidenceDisclosure,
    /** 공시 점수 상위 호재 25 + 하위 악재 10 (dart-disclosure-crawler /api/scores/rank).
     *  각각 상위 1000 까지 받아 앞 25·10 은 소스 블록, 전체(점수 내림차순)는 뉴스 종목 확인용 disclosureLookup 으로 쓴다. */
    async fetch() {
      const base = disclosureBase();
      const p = DISCLOSURE_PARAMS;
      const [pos, neg] = await Promise.all([
        j(`${base}/api/scores/rank?top=${DISCLOSURE_LOOKUP_TOP}&days=${p.days}&min_score=1&include_zero=0`, null, 60000),
        j(`${base}/api/scores/rank?top=${DISCLOSURE_LOOKUP_TOP}&days=${p.days}&max_score=-1&sort=asc&include_zero=0`, null, 60000),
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
      const onlyOnce = (it) => {
        if (!it.code || seen.has(it.code)) return false;
        seen.add(it.code);
        return true;
      };
      const disclosureItems = [
        ...pos.list.slice(0, p.posTop).map(mapRow("호재")),
        ...neg.list.slice(0, p.negTop).map(mapRow("악재")),
      ]
        .filter(onlyOnce)
        .map((it, i) => ({ ...it, no: i + 1 }));
      const seenAll = new Set();
      const disclosureLookup = [
        ...pos.list.map(mapRow("호재")),
        ...neg.list.map(mapRow("악재")),
      ]
        .filter((it) => {
          if (!it.code || seenAll.has(it.code)) return false;
          seenAll.add(it.code);
          return true;
        })
        .sort((a, b) => Number(b.score) - Number(a.score))
        .map((it, i) => ({ ...it, no: i + 1 }));
      const win = pos.window ?? neg.window;
      const winStr = win?.from && win?.to ? `${win.from}~${win.to}, ${win.trading_days ?? p.days}거래일` : `${p.days}거래일`;
      return {
        sourceData: { disclosureItems, disclosureLookup },
        nameToCode: namesFrom(disclosureItems, (r) => r.code),
        priceOf: quoteClose,
        log: `공시 덤프: 호재 ${pos.list.length} + 악재 ${neg.list.length} (${winStr} 기준)`,
      };
    },
  },
  // ---------------------------------------------------------------- 인격 에이전트용 소스 (12/16 캐릭터 기획 — 레거시 label/slug 없음)
  surge: {
    key: "surge",
    title: "급등 종목",
    unit: "후보",
    dataKey: "surgeRows",
    evidenceLabel: "[급등]",
    serialize: (d) => serializeScreenerBlock(d.surgeRows ?? [], (_r, no) => `[급등 상위 ${no}위]`),
    count: (d) => (d.surgeRows ?? []).length,
    evidence: (h, d) => evidenceRanked("급등 상위", (r) => `${signed(r.change_pct)}%`)(h, d.surgeRows ?? []),
    newsEvidence: newsEvidenceChange("급등 상위", "surgeRows"),
    /** 전일 대비 급등폭 순 — krchart sort=change (메뚜기: 테마 대장주 급등 → 관련주) */
    async fetch() {
      const p = SURGE_PARAMS;
      const { d, rows } = await fetchScreener(
        p,
        `sort=change&min_value=${p.minValueMn}`,
        (r) => typeof r?.change_pct === "number" && r.change_pct >= p.minChangePct && typeof r?.vr20 === "number",
        "krchart가 급등 정렬(sort=change)을 적용하지 않음 — 구버전이 파라미터를 무시하고 있다. krchart 배포·재스캔 필요",
      );
      return {
        sourceData: { surgeRows: rows },
        nameToCode: namesFrom(rows, (r) => r.symbol),
        priceOf: screenerPrice(rows),
        log: `급등 덤프: ${rows.length}종목 · 전일 대비 +${p.minChangePct}% 이상 · 거래대금 ${p.minValueMn}백만원 이상 (${basisOf(d)} 기준)`,
      };
    },
  },
  largecap: {
    key: "largecap",
    title: "대형주(시가총액 상위)",
    unit: "후보",
    dataKey: "largecapRows",
    evidenceLabel: "[대형주]",
    serialize: (d) =>
      (d.largecapRows ?? [])
        .map((r) => `[${r.no}] ${r.name}(${r.symbol}·${r.market}) [시총 ${r.no}위]\n시가총액 ${capText(r.valueMn)} · 전일 ${signed(r.change_pct)}% · 종가 ${won(r.close)}`)
        .join("\n\n"),
    count: (d) => (d.largecapRows ?? []).length,
    evidence: (h, d) => {
      const row = (d.largecapRows ?? []).find((r) => String(r.symbol) === String(h.code));
      return row ? `시총 ${row.no}위 · 전일 ${signed(row.change_pct)}%` : "대형주 밖";
    },
    /** 코스피 시가총액 상위 50 — 네이버 m.stock.naver.com marketValue (소심이: 누구나 아는 대형 우량주만) */
    async fetch() {
      const d = await j(`${naverStockBase()}/api/stocks/marketValue/KOSPI?page=1&pageSize=${LARGECAP_PARAMS.top}`, { headers: { "User-Agent": NAVER_UA } }, 30000);
      const list = Array.isArray(d?.stocks) ? d.stocks : null;
      if (!list) throw new Error(`네이버 시총 응답에 stocks 없음: ${JSON.stringify(d).slice(0, 200)}`);
      const largecapRows = list
        .filter((it) => /^\d{6}$/.test(String(it.itemCode ?? "")))
        .map((it, i) => ({
          no: i + 1, symbol: String(it.itemCode), name: it.stockName, market: "KOSPI",
          close: numField(numKo(it.closePrice)), change_pct: numField(numKo(it.fluctuationsRatio)),
          // 네이버 marketValue 는 억원(삼성전자 "10,681,151" = 1,068조) — 백만원 단위로 맞춘다(×100)
          valueMn: numField(numKo(it.marketValue) * 100),
        }));
      if (largecapRows.length === 0) throw new Error("네이버 시총 응답에서 상장 종목을 못 찾음");
      const closes = new Map(largecapRows.map((r) => [r.symbol, r.close]));
      return {
        sourceData: { largecapRows },
        nameToCode: namesFrom(largecapRows, (r) => r.symbol),
        priceOf: async (code) => closes.get(code) ?? quoteClose(code),
        log: `대형주 덤프: 코스피 시총 상위 ${largecapRows.length}종목 (네이버 시가총액 순)`,
      };
    },
  },
  dividend: {
    key: "dividend",
    title: "배당 관련 공시",
    unit: "후보",
    dataKey: "dividendRows",
    evidenceLabel: "[배당]",
    serialize: (d) =>
      (d.dividendRows ?? [])
        .map((r) => [
          `[${r.no}] ${r.name}(${r.code}·${r.market}) [배당 공시 ${r.notices.length}건]`,
          `  ${r.notices.slice(0, 3).map((n) => `[${mmddCompact(n.date)}] ${shortDisclosureTitle(n.reportNm)}`).join(" · ")}`,
        ].join("\n"))
        .join("\n\n"),
    count: (d) => (d.dividendRows ?? []).length,
    evidence: (h, d) => {
      const row = (d.dividendRows ?? []).find((r) => String(r.code) === String(h.code));
      return row ? `배당 공시 ${row.notices.length}건 · 최근 [${mmddCompact(row.notices[0].date)}] ${shortDisclosureTitle(row.notices[0].reportNm)}` : null;
    },
    newsEvidence: newsEvidenceDividend,
    /** 최근 수집 10거래일의 '배당' 보고명 공시 — dart-disclosure-crawler /api/days + /api/notices?q=배당 (다람이)
     *  배당금액·배당락일은 이 경로에 없다(공시 사실만) — 배당수익률 순위는 후속 과제. */
    async fetch() {
      const base = disclosureBase();
      const days = await j(`${base}/api/days?page_no=1&page_count=${DIVIDEND_PARAMS.days}`, null, 30000);
      const dates = (Array.isArray(days?.list) ? days.list : []).filter((x) => x?.complete && x.date).map((x) => String(x.date));
      const pages = await Promise.all(dates.map((date) => j(`${base}/api/notices?date=${date}&q=${encodeURIComponent("배당")}&page_count=100`, null, 30000).catch(() => null)));
      const byCode = new Map();
      for (const page of pages) {
        for (const n of Array.isArray(page?.list) ? page.list : []) {
          const code = String(n.stock_code ?? "");
          if (!/^\d{6}$/.test(code) || !/배당/.test(String(n.report_nm ?? "")) || /자기주식/.test(String(n.report_nm ?? ""))) continue;
          if (!byCode.has(code)) byCode.set(code, { code, name: n.corp_name, market: corpMarket(n.corp_cls), notices: [] });
          byCode.get(code).notices.push({ date: String(n.rcept_dt ?? ""), reportNm: String(n.report_nm ?? "") });
        }
      }
      // 전체(dividendLookup)는 뉴스 종목 확인용 — 소스 블록(dividendRows)은 공시 많은 상위 25 그대로다
      const dividendLookup = [...byCode.values()]
        .map((r) => ({ ...r, notices: r.notices.sort((a, b) => b.date.localeCompare(a.date)) }))
        .sort((a, b) => b.notices.length - a.notices.length || b.notices[0].date.localeCompare(a.notices[0].date));
      const dividendRows = dividendLookup.slice(0, DIVIDEND_PARAMS.top).map((r, i) => ({ ...r, no: i + 1 }));
      return {
        sourceData: { dividendRows, dividendLookup },
        nameToCode: namesFrom(dividendRows, (r) => r.code),
        priceOf: quoteClose,
        log: `배당 공시 덤프: ${dividendRows.length}종목 · 최근 수집 ${dates.length}일(${dates[0] ?? "?"} 기준) · 배당금액·배당락일 미포함`,
      };
    },
  },
  community: {
    key: "community",
    title: "커뮤니티 민심(토스증권 종목토론방)",
    unit: "후보",
    dataKey: "communityStocks",
    evidenceLabel: "[커뮤니티]",
    serialize: (d) => serializeCommunityBlock(d.communityStocks ?? [], { fetchedAt: d.communityMeta?.date }),
    count: (d) => (d.communityStocks ?? []).filter((s) => !s.unavailable).length,
    evidence: evidenceCommunity,
    newsEvidence: communityNewsEvidence,
    /** 토스증권 종목토론방 상위 종목(핫 TOP10 ∪ 실시간 인기 TOP10, 최대 20) — tossjongto(:18791)가 원문을,
     *  community-summary.mjs 가 LLM 요약(프롬프트 v8·코드 가드·날짜별 캐시)을 맡는다(네이버 뉴스 50건과 같은 책임 분리).
     *  공통 피드가 아니라 **커뮤니티를 자기 소스로 가진 트레이더(탑승이·메뚜기)**만 싣는다. 타 소스 종목의 민심은 completeCommunityLookup.
     *  실패 시 기본은 빈 블록+사유로 턴을 지킨다 — COMMUNITY_SOURCE_REQUIRED=1 이면 throw. */
    async fetch() {
      const base = communityBase();
      const logLines = [];
      try {
        const key = await getKey();
        const digest = await fetchCommunityDigest({ key, base, log: (m) => logLines.push(m) });
        const m = digest.meta;
        // 뉴스 종목코드 표기용 이름표는 KR 6자리 코드만 — 미국 종목의 토스 내부 코드(AMX0230302004 등)는 티커가 아니다
        const nameToCode = new Map(digest.stocks.filter((s) => /^A\d{6}$/.test(String(s.code))).map((s) => [s.name, stockCode6(s.code)]));
        return {
          sourceData: { communityStocks: digest.stocks, communityMeta: m },
          nameToCode,
          priceOf: null,
          log: [
            `커뮤니티 덤프: ${digest.stocks.length}종목 · LLM ${m.llmCalls}회(신규) · 캐시 ${m.cacheHits}${m.skipped ? ` · 시간 예산으로 ${m.skipped}종목 건너뜀` : ""} · $${m.cost.toFixed(4)} · ${Math.round(m.elapsedMs / 1000)}초`,
            ...logLines,
          ].join("\n"),
        };
      } catch (e) {
        if (process.env.COMMUNITY_SOURCE_REQUIRED === "1") throw e;
        const reason = String(e?.message ?? e).slice(0, 200);
        return {
          sourceData: { communityStocks: [{ code: null, name: "커뮤니티 소스", unavailable: `수집 실패 — ${reason}` }], communityMeta: { error: reason } },
          nameToCode: new Map(),
          priceOf: null,
          log: `커뮤니티 덤프: 수집 실패(빈 블록) — ${reason}`,
        };
      }
    },
  },
};

/** 보유 종목 증거 줄에 놓는 순서 — 앞 세 개는 데이터가 없어도 고정 문구로 나간다(기존 덤프 포맷·골든 불변) */
export const EVIDENCE_LINE_ORDER = ["chart", "finance", "news", "volume", "drop", "disclosure", "surge", "largecap", "dividend", "community"];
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
 * namesBySource — 소스별 자기 종목명표(뉴스 종목코드 표기용).
 */
export function mergeSourceResults(keys, results) {
  const normalized = normalizeSourceKeys(keys);
  if (normalized.length !== results.length) throw new Error("소스 키와 fetch 결과 개수가 다르다");
  const sourceData = {};
  const nameToCode = new Map();
  const namesBySource = {};
  const priceFns = [];
  const logs = [];
  for (let i = 0; i < normalized.length; i++) {
    const r = results[i] ?? {};
    for (const [k, v] of Object.entries(r.sourceData ?? {})) {
      if (Object.hasOwn(sourceData, k)) throw new Error(`소스 데이터 키 충돌: ${k} (${normalized[i]})`);
      sourceData[k] = v;
    }
    namesBySource[normalized[i]] = r.nameToCode ?? new Map();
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
  return { sourceData, nameToCode, namesBySource, priceOf, logs, log: logs.join("\n") };
}

/** 인격 에이전트 공통 규칙 "뉴스는 모두가 본다" — 모든 인격 에이전트 덤프의 마지막 공통 블록 */
export const COMMON_NEWS_SOURCE = "news";

/**
 * 뉴스 기사에 종목코드를 표기한다 — 혼합 덤프에서 뉴스 종목은 코드·시세가 없어 선택에서 밀린다
 * (2026-12-20 실험: 코드 없는 뉴스는 비중 70% 를 명시해도 픽의 5% 에 그쳤다).
 * priorityNames(다른 소스에 오늘 등장한 종목명 → 코드)에 있는 이름만, 가장 긴 이름부터,
 * 이미 표기한 구간 안쪽은 건너뛴다. 입력 배열은 바꾸지 않는다.
 */
export function annotateNewsCodes(articles, priorityNames) {
  if (!Array.isArray(articles) || !priorityNames?.size) return articles;
  const names = [...priorityNames.keys()]
    .filter((n) => n && n.length >= 2 && !NEWS_NEEDLE_BLOCKLIST.includes(n))
    .sort((a, b) => b.length - a.length);
  return articles.map((a) => {
    let text = String(a.text ?? "");
    const spans = [];
    for (const name of names) {
      const latin = /^[A-Za-z0-9]+$/.test(name);
      let from = 0;
      for (;;) {
        const i = text.indexOf(name, from);
        if (i < 0) break;
        const end = i + name.length;
        from = end;
        if (spans.some(([s0, e0]) => i < e0 && end > s0)) continue; // 더 긴 이름의 일부
        if (/[가-힣A-Za-z0-9]/.test(text[i - 1] ?? "")) continue; // 앞이 다른 이름·단어와 붙어 있다("포스코인터내셔널" 의 경우는 아래)
        if (!acceptableAfter(text, end, latin)) continue; // 뒤가 다른 이름("삼성전자우", "HD현대오일뱅크")
        const code = priorityNames.get(name);
        text = `${text.slice(0, end)}(${code})${text.slice(end)}`;
        spans.push([i, end + code.length + 2]);
        from = end + code.length + 2;
      }
    }
    return text === a.text ? a : { ...a, text };
  });
}

/** 조사 — 이름 뒤에 이어질 수 있는 한글(긴 것부터 검사). 조사 뒤에 또 한글이 이어지면 다른 단어다. */
const KR_PARTICLES = ["이라는", "이라고", "이랑", "이나", "이며", "이고", "인데", "에서", "으로", "부터", "까지", "라고", "라는", "하고", "이었", "는데", "인", "가", "는", "이", "을", "를", "에", "의", "와", "과", "도", "만", "로", "나", "랑", "라", "데", "요", "죠", "네", "여", "고", "며", "면", "서", "지", "기"];
const isHangulChar = (ch) => Boolean(ch) && /[가-힣]/.test(ch);

/** 이름이 `end` 에서 끝날 때 그 뒤가 이어지는 다른 이름이 아닌가 */
function acceptableAfter(text, end, latin) {
  const after = text[end] ?? "";
  if (!after) return true;
  if (!isHangulChar(after)) return !/[A-Za-z0-9]/.test(after); // 라틴·숫자가 바로 붙으면 다른 이름(GS25)
  if (latin) return false; // 라틴 이름 뒤에 한글이 붙으면 다른 종목(SK하이닉스)
  const particle = KR_PARTICLES.find((p) => after.startsWith(p));
  if (!particle) return false; // 조사가 아닌 한글이 붙는다 → 더 긴 이름(삼성전자우·포스코인터내셔널)
  const rest = text.slice(end + particle.length);
  return rest.length === 0 || !isHangulChar(rest[0]);
}
const NEWS_NEEDLE_BLOCKLIST = ["대상", "보통주"]; // 일반 명사와 겹쳐 오탐이 확인된 사명("대상"은 stock-comm-crawler 실측, "보통주"는 2026-12-22 뉴스 실측)

/** 뉴스 종목 뽑기 — 2글자 이름은 일반어와 겹치는 것이 많아(남성·대교·도움·주일·성우·진영·신화·태양·수성·대우·한화·리드·나노…)
 *  잘 아는 대형주만 허용한다. 그 밖의 2글자 이름·별칭(SK증권의 '증권', SKAI의 'AI', SOOP의 '숲')은 뽑지 않는다. */
const NEWS_SHORT_NAME_ALLOWLIST = new Set(["기아", "두산", "농심", "한화", "SK", "LG", "GS", "LS", "CJ", "E1", "NC"]);
/** [뉴스 종목 — 내 소스로 확인] 블록에 싣는 종목 수 상한 — 언급 기사 수 내림차순으로 자른다 */
export const NEWS_STOCKS_MAX = 40;

const isNewsNeedle = (name) => {
  if (!name || name.length < 2 || NEWS_NEEDLE_BLOCKLIST.includes(name)) return false;
  return name.length >= 3 || NEWS_SHORT_NAME_ALLOWLIST.has(name);
};

/**
 * 오늘 뉴스에서 종목을 뽑는다 — nameToCode(종목명·별칭 → 코드, 뉴스 소스가 유니버스에서 만든 전체표)로 기사 본문을 훑는다.
 * 경계 규칙은 annotateNewsCodes 와 같다(앞이 다른 글자면 안 됨 · 뒤에 조사만 허용 · 더 긴 이름 안쪽은 건너뜀).
 * 기사 하나에서 한 종목은 한 번만 센다. 반환 { stocks, matched, all } — all 은 언급 기사 수 내림차순 전체, stocks 는 그 앞 max 개
 *   (블록에 싣는 수). 기사 본문 코드 표기는 all 로 한다.
 *   stock = { code, name(가장 긴 표기), names(오늘 발견된 표기 전부), articleNos(1-based 기사 번호) }
 */
export function extractNewsStocks(articles, nameToCode, { max = NEWS_STOCKS_MAX } = {}) {
  const names = [...(nameToCode?.keys() ?? [])].filter(isNewsNeedle).sort((a, b) => b.length - a.length);
  const byCode = new Map();
  (Array.isArray(articles) ? articles : []).forEach((a, idx) => {
    const text = String(a?.text ?? "");
    const spans = [];
    const seen = new Set();
    for (const name of names) {
      const latin = /^[A-Za-z0-9]+$/.test(name);
      let from = 0;
      for (;;) {
        const i = text.indexOf(name, from);
        if (i < 0) break;
        const end = i + name.length;
        from = end;
        if (spans.some(([s0, e0]) => i < e0 && end > s0)) continue;
        if (/[가-힣A-Za-z0-9]/.test(text[i - 1] ?? "")) continue;
        if (!acceptableAfter(text, end, latin)) continue;
        spans.push([i, end]);
        const code = String(nameToCode.get(name));
        if (seen.has(code)) continue;
        seen.add(code);
        let s = byCode.get(code);
        if (!s) byCode.set(code, (s = { code, names: [], articleNos: [] }));
        if (!s.names.includes(name)) s.names.push(name);
        s.articleNos.push(idx + 1);
      }
    }
  });
  const all = [...byCode.values()]
    .map((s) => ({ ...s, name: [...s.names].sort((a, b) => b.length - a.length)[0] }))
    .sort((a, b) => b.articleNos.length - a.articleNos.length || a.code.localeCompare(b.code));
  return { stocks: all.slice(0, max), matched: all.length, all };
}

/** 일봉 고가 리셋 — krchart /api/fchart (네이버 일봉 프록시, EUC-KR XML) */
const high52Cache = new Map();
export async function fetchHigh52w(code, days = 260) {
  if (high52Cache.has(code)) return high52Cache.get(code);
  const res = await fetch(`${krchartBase()}/api/fchart?symbol=${code}&count=${days}`, { signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error(`HTTP ${res.status} fchart ${code}`);
  const xml = new TextDecoder("euc-kr").decode(await res.arrayBuffer());
  const rows = [...xml.matchAll(/data="(\d{8})\|([\d.]+)\|([\d.]+)\|([\d.]+)\|([\d.]+)\|([\d.]+)"/g)]
    .map((m) => ({ date: m[1], open: Number(m[2]), high: Number(m[3]), low: Number(m[4]), close: Number(m[5]), volume: Number(m[6]) }));
  if (rows.length < 20) throw new Error(`fchart 일봉 부족(${rows.length}) — ${code}`);
  const hi = rows.reduce((acc, r) => (r.high > acc.high ? r : acc), rows[0]);
  // lows — 진입일 이후 일봉 저가(본전 근처 규칙이 '물렸던 적'을 확인하는 용도)
  const out = { high: hi.high, highDate: hi.date, close: rows.at(-1).close, lastDate: rows.at(-1).date, bars: rows.length, lows: rows.map((r) => ({ date: r.date, low: r.low })), vols: rows.map((r) => ({ date: r.date, volume: r.volume })) };
  high52Cache.set(code, out);
  return out;
}

// ---------------------------------------------------------------- 차트 실시간 조회 (스크리너 상위 500 밖인 뉴스 종목용)

/** 스크리너 고정 파라미터(krchart DetectionConfig::default). /api/analyze 는 기본이 종목별 추천 파라미터(자동 모드)라
 *  스크리너 점수와 비교하려면 이 값으로 수동 모드로 불러야 한다. 종목당 약 0.1~1.5초(2026-12-22 실측). */
export const CHART_SCREENER_PARAMS = { pivot_k: 4, tol_pct: 2.5, min_span: 15 };
const VOL_AVG_WINDOW = 20; // krchart screener.rs VOL_AVG_WINDOW

/** 스크리너 종합 점수(rank) — krchart screener.rs 와 같은 식(신호강도 × (0.55 + 0.30·방향확신 + 0.15·추세정합)).
 *  저장된 상위 500 행 전부와 일치를 확인했다(2026-12-22, 500/500). */
export function screenerRank({ net, trend, bullish_score, bearish_score }) {
  const bull = Number(net) >= 50;
  const strength = Number(bull ? bullish_score : bearish_score);
  const conf = Math.min(1, Math.max(0, Math.abs(Number(net) - 50) / 50));
  const fit = bull ? Number(trend) : 1 - Number(trend);
  return Math.round(strength * (0.55 + 0.30 * conf + 0.15 * fit) * 10) / 10;
}

/** 거래량 배율(vr20)·평균 초과 연속 봉 수 — krchart volume_stats 와 같은 정의. bars 는 오래된 순 [{volume}]. */
export function volumeStats(bars) {
  const c = bars ?? [];
  const n = c.length;
  if (n <= VOL_AVG_WINDOW) return [0, 0];
  const avgBefore = (i) => c.slice(i - VOL_AVG_WINDOW, i).reduce((sum, x) => sum + Number(x.volume), 0) / VOL_AVG_WINDOW;
  const avg = avgBefore(n - 1);
  if (!(Number(c[n - 1].volume) > 0) || !(avg > 0)) return [0, 0];
  let streak = 0;
  for (let i = n - 1; i >= VOL_AVG_WINDOW; i--) {
    const a = avgBefore(i);
    if (a > 0 && Number(c[i].volume) > a) streak += 1;
    else break;
  }
  return [Math.round((Number(c[n - 1].volume) / avg) * 100) / 100, streak];
}

/** 한 종목을 스크리너와 같은 조건으로 실시간 분석해 조회 리스트 행을 만든다(live: true — 전체 순위는 모른다). */
async function analyzeLive(code) {
  const p = CHART_SCREENER_PARAMS;
  const base = krchartBase();
  const [a, hist] = await Promise.all([
    j(`${base}/api/analyze?symbol=${code}&pivot_k=${p.pivot_k}&tol_pct=${p.tol_pct}&min_span=${p.min_span}`, null, 60000),
    fetchHigh52w(code, 40),
  ]);
  if (!a?.signal || !Array.isArray(a.patterns)) throw new Error(`analyze 응답 모양이 다름: ${JSON.stringify(a).slice(0, 120)}`);
  const s = a.signal;
  // 대표 패턴 — 활성 패턴 우선, 그중 최고 점수(screener.rs 와 같다)
  let top = null;
  for (const q of a.patterns) {
    const better = !top || (q.active && !top.active) || (q.active === top.active && Number(q.score) > Number(top.score));
    if (better) top = q;
  }
  const [vr20, vol_streak] = volumeStats(hist.vols);
  return {
    live: true, symbol: String(a.symbol ?? code), name: a.name ?? "", market: a.market ?? "",
    close: a.last_close, change_pct: a.change_pct, last_date: a.last_date,
    rank: screenerRank(s), net: s.net, bias: s.bias,
    bullish_score: s.bullish_score, bearish_score: s.bearish_score, bullish_count: s.bullish_count, bearish_count: s.bearish_count,
    trend: s.trend, trend_label: s.trend_label, ma20: s.ma20, above_ma20: s.ma20 != null && Number(a.last_close) > Number(s.ma20),
    top_score: top ? top.score : 0,
    top: top ? { code: top.code, kind: top.kind, direction: top.direction, status: top.status, score: top.score, active: top.active, start: top.start, end: top.end, target: top.target, stop: top.stop } : null,
    vr20, vol_streak,
  };
}

/**
 * 뉴스 종목 중 스크리너 상위 500 에 없는 종목을 실시간으로 분석해 sourceData.chartLookup 에 채운다.
 * 스크리너와 같은 고정 파라미터·같은 rank 식이라 상위 목록의 점수와 비교할 수 있다 — 전체 순위는 알 수 없어 "상위 500 밖".
 * 한 종목 실패는 그 종목만 건너뛴다(그 종목은 "500위 밖"으로 나온다). 반환 = 채운 종목 수.
 */
export async function completeChartLookup(sourceData, codes, { log = () => {}, concurrency = 4 } = {}) {
  const lookup = sourceData?.chartLookup;
  if (!Array.isArray(lookup)) return 0;
  const have = new Set(lookup.map((r) => String(r.symbol)));
  const missing = [...new Set((codes ?? []).map(String))].filter((c) => /^\d{6}$/.test(c) && !have.has(c));
  let next = 0, done = 0, failed = 0;
  const worker = async () => {
    while (next < missing.length) {
      const code = missing[next++];
      try {
        lookup.push(await analyzeLive(code));
        have.add(code);
        done += 1;
      } catch (e) {
        failed += 1;
        log(`차트 실시간 분석 실패 ${code}: ${String(e).slice(0, 100)}`);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, worker));
  if (missing.length) log(`차트 실시간 분석: ${done}종목${failed ? ` (실패 ${failed})` : ""} — 스크리너 상위 ${CHART_LOOKUP_TOP} 밖인 뉴스 종목`);
  return done;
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
