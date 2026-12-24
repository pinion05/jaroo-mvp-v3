#!/usr/bin/env node
/**
 * AI 트레이더 v2 — 컨텍스트 덤프 빌더 (2.5a, 시안 v2 §4 구현)
 *
 * ② 흥미 선정 턴과 ⑤ 매매 결정 턴이 같은 [소스 블록 + 보유종목 섹션] prefix를
 * 바이트 단위로 공유해야 DeepSeek prefix 캐시가 hit한다. 그래서 이 모듈의 직렬화는:
 *   - 순수 함수: 시간·랜덤·로케일 의존 없음(asOf는 호출자가 명시적으로 넘긴다)
 *   - 같은 입력 → 항상 같은 바이트 → sha256 해시로 검증(골든 테스트)
 *
 * 포맷은 discovery.mjs(#369)의 소스 블록을 그대로 승계한다. 신규는 보유종목 섹션뿐.
 * 소스 정의(어느 소스가 있고 어떻게 직렬화하는지)는 레지스트리 sources.mjs 가 들고 있다.
 *
 * 사용:
 *   node scripts/ai-trader/dump-builder.mjs --source chart \
 *     [--source news ...] [--holdings holdings.json] [--as-of 2026-11-19] [--out output/dump-...]
 *   node scripts/ai-trader/dump-builder.mjs --self-test  (고정 픽스처로 해시 안정성 확인)
 *
 * holdings.json 형태(장부 스냅샷 — paper-trade GET 에서 뽑는 값):
 *   [{ code, name, market, quantity, avgPriceKrw, currentPriceKrw, openedAt,
 *      thesis: { entryReasons: [...], source }, }]
 */

import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { EVIDENCE_ALWAYS, EVIDENCE_LINE_ORDER, SOURCE_KEYS, getSource, normalizeSourceKeys, SOURCES, annotateNewsCodes, newsStockEvidence } from "./sources.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DUMP_SCHEMA_VER = 1;

// ---------------------------------------------------------------- 숫자·날짜 (결정적 포맷)

const won = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
const pct = (from, to) => {
  const v = ((to - from) / from) * 100;
  return `${v >= 0 ? "+" : ""}${v.toFixed(1)}`;
};
const dayIndex = (isoDate) => Math.floor(Date.parse(`${String(isoDate).slice(0, 10)}T00:00:00Z`) / 86400000);
const daysBetween = (fromIso, toIso) => dayIndex(toIso) - dayIndex(fromIso);
export const sha256 = (text) => crypto.createHash("sha256").update(text, "utf8").digest("hex");

// ---------------------------------------------------------------- 소스 블록 직렬화
// 정의는 소스 레지스트리(sources.mjs)에 있다 — 이 모듈은 조립만 담당한다.
// 아래 세 export 는 기존 사용처 호환용 재export 다.

export { serializeNewsBlock, serializeChartBlock, serializeFinanceBlock, serializeDisclosureBlock } from "./sources.mjs";

// ---------------------------------------------------------------- 보유종목 섹션 (시안 §4.2 — 신규)

/**
 * holdings: [{ code, name, market, quantity, avgPriceKrw, currentPriceKrw, openedAt,
 *              thesis: { entryReasons: string[] },
 *              evidence: { chart, finance, news, …소스키 } | undefined }]
 * evidence가 없으면 해당 줄은 "수집 안 됨"으로 나간다(빈 문자열보다 덤프가 자명하다).
 * 꼬리표 순서는 EVIDENCE_LINE_ORDER — 차트·재무·뉴스는 항상 표시(기존 덤프 포맷·골든 불변),
 * 그 밖의 소스(거래량·급락)는 evidence 값이 있을 때만 뒤에 붙는다.
 */
export function serializeHoldingsSection(holdings, asOf) {
  const head = "## 보유 종목 — 매도/홀드 심사 대상";
  if (!holdings || holdings.length === 0) return `${head}\n(없음 — 오늘은 신규 진입만 고려한다)`;
  const cards = [...holdings]
    .sort((a, b) => String(a.code).localeCompare(String(b.code)))
    .map((h) => {
      const days = daysBetween(h.openedAt, asOf);
      const reasons = h.thesis?.entryReasons?.length ? h.thesis.entryReasons.join(" + ") : "기록 없음";
      const ev = h.evidence ?? {};
      const line = (label, v) => (v == null || v === "" ? `${label} 수집 안 됨` : `${label} ${v}`);
      const evidenceLine = EVIDENCE_LINE_ORDER
        .filter((k) => EVIDENCE_ALWAYS.has(k) || ev[k] != null)
        .map((k) => line(SOURCES[k].evidenceLabel, ev[k]))
        .join(" · ");
      return [
        h.currentPriceKrw == null
          ? `### ${h.name} (${h.code}) · 보유 ${h.quantity}주 · 진입 ${days}일째 · 평단 ${won(h.avgPriceKrw)} · 현재가 — (오늘 시세 없음: 손익 판단 불가)`
          : `### ${h.name} (${h.code}) · 보유 ${h.quantity}주 · 진입 ${days}일째 · 평단 ${won(h.avgPriceKrw)} · 현재 ${won(h.currentPriceKrw)} (${pct(h.avgPriceKrw, h.currentPriceKrw)}%)`,
        `- 진입 근거(${days}일 전): ${reasons}`,
        `- 오늘 소스 증거: ${evidenceLine}`,
      ].join("\n");
    });
  return [head, ...cards].join("\n\n");
}

/**
 * [뉴스 종목 — 내 소스로 확인] (인격 에이전트) — 뉴스(공통 후보 풀)에서 뽑은 종목을 이 트레이더의 소스로 확인한 줄.
 * stocks — extractNewsStocks 결과. sources — 이 트레이더의 소스(뉴스는 기사 번호로 이미 있어 제외).
 * 소스는 "네 것"만 나온다 — 패턴 점수는 차트를 보는 트레이더의 블록에만 있다.
 */
export function serializeNewsStocksSection(stocks, sources, sourceData = {}) {
  const head = "## 뉴스 종목 — 내 소스로 확인";
  if (!stocks?.length) return head;
  const keys = normalizeSourceKeys(sources).filter((k) => k !== "news");
  const lines = stocks.map((s, i) => {
    const stock = { code: s.code, name: s.name };
    const ev = keys
      .map((k) => {
        const v = newsStockEvidence(k, stock, sourceData);
        return v == null ? null : `${SOURCES[k].evidenceLabel} ${v}`;
      })
      .filter(Boolean);
    return `[${i + 1}] ${s.name}(${s.code}) · 기사 ${s.articleNos.join(",")}(${s.articleNos.length}건)${ev.length ? ` · ${ev.join(" · ")}` : ""}`;
  });
  return [
    head,
    keys.length
      ? `오늘 뉴스에서 뽑은 종목을 네 소스(${keys.map((k) => SOURCES[k].evidenceLabel).join(" ")})로 확인한 줄이다. 기사 번호는 뉴스 블록 기준. 확인 결과는 사실이고 사고 파는 건 네가 정한다.`
      : "오늘 뉴스에서 뽑은 종목이다. 기사 번호는 뉴스 블록 기준.",
    ...lines,
  ].join("\n");
}

// ---------------------------------------------------------------- 덤프 조립

/**
 * buildDump({ source, sources, sourceData, holdings, asOf, extraBlocks, annotate }) → { text, hash, meta }
 * text가 ②·⑤ 프롬프트의 반고정층 그 자체다. meta는 프롬프트에 못 박지 않는다(캐시 보전).
 * sources(배열) 또는 source(단일 키) — 캐릭터 조합은 여러 소스를 선언 순서대로 싣는다.
 * 단일 소스는 기존 바이트 그대로(블록 헤더 없음), 다중 소스는 `## 소스 — title [key]` 헤더로 구분한다.
 * extraBlocks — 소스 블록 뒤·보유 섹션 앞에 두는 계좌 파생 블록(예: 내가 손절한 종목).
 * annotate — 종목명→코드 Map. 주면 뉴스 기사의 해당 종목명 뒤에 (코드) 를 표기한다(인격 에이전트 공통 규칙).
 * alwaysHeader — 소스가 하나여도 "## 소스 —" 헤더를 단다(뉴스를 system 으로 뺀 인격 에이전트 — 지시문이 헤더를 찾는다).
 * 모르는 키는 getSource 가 후보를 나열하며 throw 한다.
 */
export function buildDump({ source, sources, sourceData = {}, holdings = [], asOf, extraBlocks = [], annotate = null, alwaysHeader = false }) {
  const keys = normalizeSourceKeys(sources ?? source);
  if (!asOf) throw new Error("asOf(YYYY-MM-DD) 필수 — 직렬화 결정성 요건");
  if (annotate && keys.includes("news") && Array.isArray(sourceData.articles)) {
    sourceData = { ...sourceData, articles: annotateNewsCodes(sourceData.articles, annotate) };
  }
  const sourceCounts = {};
  const blocks = keys.map((key) => {
    const src = getSource(key);
    sourceCounts[key] = src.count(sourceData);
    const block = src.serialize(sourceData);
    return keys.length === 1 && extraBlocks.length === 0 && !alwaysHeader ? block : `## 소스 — ${src.title} [${key}]\n\n${block}`;
  });
  const sourceText = [...blocks, ...extraBlocks].join("\n\n");
  const holdingsText = serializeHoldingsSection(holdings, asOf);
  const text = `${sourceText}\n\n${holdingsText}`;
  const sourceCount = Object.values(sourceCounts).reduce((a, b) => a + b, 0);
  return {
    text,
    hash: sha256(text),
    meta: {
      schemaVer: DUMP_SCHEMA_VER,
      source: keys.length === 1 ? keys[0] : keys.join("+"),
      sources: keys,
      asOf,
      hash: sha256(text),
      bytes: Buffer.byteLength(text, "utf8"),
      sourceCount,
      sourceCounts,
      holdingsCount: holdings.length,
    },
  };
}

// ---------------------------------------------------------------- 소스 증거 수집 (보유종목용 — 실측 어댑터)

/**
 * 이미 수집한 소스 데이터에서 보유 종목의 오늘 증거를 뽑는다(추가 API 호출 없음).
 * 소스별 계산은 레지스트리의 evidence() — 수집한 데이터에 종목이 없으면 그 소스의 고정 문구
 * ("상위권 이탈"·"권외"·"언급 없음")가 나온다. sourceData 에 없는 소스는 키 자체가 없고,
 * 보유 섹션은 그 자리를 "수집 안 됨"으로 그린다 — "권외"(찾았는데 없음)와 구분된다.
 */
export function collectEvidence(holding, sourceData = {}) {
  const ev = {};
  for (const key of EVIDENCE_LINE_ORDER) {
    const src = SOURCES[key];
    if (sourceData[src.dataKey] == null) continue;
    const v = src.evidence?.(holding, sourceData);
    if (v != null) ev[key] = v;
  }
  return ev;
}

export function withEvidence(holdings, sourceData) {
  return holdings.map((h) => ({ ...h, evidence: collectEvidence(h, sourceData) }));
}

// ---------------------------------------------------------------- CLI

async function main() {
  const args = process.argv.slice(2);
  const argOf = (name, dflt) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 && args[i + 1] ? args[i + 1] : dflt;
  };

  if (args.includes("--self-test")) {
    const asOf = "2026-11-19";
    const mk = () => buildDump({
      source: "chart",
      sourceData: { chartRows: [
        { name: "케이아이엔엑스", symbol: "093320", market: "KOSDAQ", side: "상승", top_score: 78.4, bias: "상승 우위", top: { kind: "하강 쐐기", direction: "bullish", status: "확정", target: 153116, stop: 118943 }, trend_label: "상승", above_ma20: true, change_pct: 2.1, bullish_count: 4, patterns: 6, bearish_count: 1, rank: 3 },
      ] },
      holdings: [{ code: "093320", name: "케이아이엔엑스", market: "KOSDAQ", quantity: 10, avgPriceKrw: 118943, currentPriceKrw: 114000, openedAt: "2026-11-05", thesis: { entryReasons: ["하강 쐐기 확정"] }, evidence: { chart: "상승 후보 3위 · 스코어 78.4 · 하강 쐐기", finance: "total 71 (88위) · B+", news: "언급 없음" } }],
      asOf,
    });
    const a = mk();
    const b = mk();
    if (a.hash !== b.hash) { console.error("해시 불안정!"); process.exit(1); }
    console.log(`OK hash=${a.hash.slice(0, 16)}… bytes=${a.meta.bytes}`);
    return;
  }

  // --source 는 반복 가능(선언 순서 = 덤프 블록 순서) — 캐릭터 조합 수동 재현용.
  const sources = [];
  for (let i = 0; i < args.length; i++) if (args[i] === "--source" && args[i + 1]) { sources.push(args[i + 1]); i++; }
  if (!sources.length) sources.push(...(argOf("sources")?.split(",").map((s) => s.trim()).filter(Boolean) ?? []));
  if (!sources.length) { console.error(`--source ${SOURCE_KEYS.join("|")} 필수(반복 가능) 또는 --sources a,b (또는 --self-test)`); process.exit(1); }
  const asOf = argOf("as-of", new Date().toISOString().slice(0, 10));
  const holdingsPath = argOf("holdings");
  const holdings = holdingsPath ? JSON.parse(await fs.readFile(holdingsPath, "utf8")) : [];

  // 소스 데이터: discovery.mjs가 output/ 에 남긴 스냅샷을 재사용(있으면) — 없으면 빈 블록으로 골격만
  const snapPath = argOf("source-snapshot");
  const sourceData = snapPath ? JSON.parse(await fs.readFile(snapPath, "utf8")) : {};

  const dump = buildDump({ sources, sourceData, holdings, asOf });
  const out = argOf("out");
  if (out) {
    await fs.mkdir(path.dirname(out), { recursive: true });
    await fs.writeFile(out, dump.text);
    await fs.writeFile(`${out}.meta.json`, `${JSON.stringify(dump.meta, null, 2)}\n`);
    console.error(`썼음: ${out} (${dump.meta.bytes}B hash=${dump.hash.slice(0, 12)})`);
  } else {
    process.stdout.write(dump.text);
    process.stderr.write(`\n[meta] ${JSON.stringify(dump.meta)}\n`);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
