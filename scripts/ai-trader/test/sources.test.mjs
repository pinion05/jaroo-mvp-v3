// 소스 레지스트리 테스트 — 세 곳(레지스트리·페르소나 카드·캐릭터 시드)의 일치와
// 거래량·급락 덤프의 바이트 재현성(골든)을 보증한다.
//
// 실행: node --experimental-transform-types --disable-warning=ExperimentalWarning \
//         --test scripts/ai-trader/test/sources.test.mjs
//       (캐릭터 시드가 .ts 라 transform 플래그가 필요하다 — test:ai-trader 에서 같은 명령으로 돈다)
// 골든 갱신: UPDATE_GOLDEN=1 + 위 명령

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { EVIDENCE_LINE_ORDER, SOURCES, SOURCE_KEYS, getSource, normalizeSourceKeys, mergeSourceResults, fetchSources, completeChartLookup, completeCommunityLookup, communityLookupTargets, serializeCommunityLookupSection, screenerRank, volumeStats, CHART_SCREENER_PARAMS } from "../sources.mjs";
import { applyGuards, fetchCommunityDigest } from "../community-summary.mjs";
import { PERSONAS, getPersonaSources } from "../turns.mjs";
import { PERSONA_AGENTS, personaSources } from "../personas.mjs";
import { buildDump, collectEvidence, serializeHoldingsSection, withEvidence } from "../dump-builder.mjs";
import { DEFAULT_CHARACTERS } from "../../../packages/ai-trader/src/characters.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const FIX = JSON.parse(await fs.readFile(path.join(__dirname, "fixtures", "screener-fixtures.json"), "utf8"));
const AS_OF = FIX.asOf;

const goldenPath = (name) => path.join(__dirname, "golden", `${name}-dump.md`);
async function assertGolden(name, text) {
  const p = goldenPath(name);
  if (process.env.UPDATE_GOLDEN || !(await fs.stat(p).then(() => true, () => false))) {
    await fs.mkdir(path.dirname(p), { recursive: true });
    await fs.writeFile(p, text);
    return;
  }
  assert.equal(text, await fs.readFile(p, "utf8"), `${name} 골든 불일치 — 포맷을 바꿨다면 UPDATE_GOLDEN=1 로 갱신`);
}

const dataOf = (key) => ({ [SOURCES[key].dataKey]: FIX[SOURCES[key].dataKey] ?? FIX[`${key}Rows`] });
const dumpOf = (key, holdings = FIX.holdings) =>
  buildDump({ source: key, sourceData: dataOf(key), holdings: withEvidence(holdings, dataOf(key)), asOf: AS_OF });

// ---------------------------------------------------------------- 레지스트리 구조

test("레지스트리 — 모든 항목이 계약 필드를 갖고 title·dataKey 는 고유하다", () => {
  assert.deepEqual(SOURCE_KEYS, ["chart", "news", "finance", "volume", "drop", "disclosure", "surge", "largecap", "dividend", "community"]);
  const uniq = (f) => new Set(SOURCE_KEYS.map((k) => f(SOURCES[k]))).size === SOURCE_KEYS.length;
  for (const key of SOURCE_KEYS) {
    const s = SOURCES[key];
    assert.equal(s.key, key);
    for (const f of ["title", "unit", "dataKey", "evidenceLabel"]) assert.equal(typeof s[f], "string", `${key}.${f}`);
    assert.ok(s.title && s.unit && s.dataKey && s.evidenceLabel, `${key} 빈 문자열 필드`);
    // label·slug 는 레거시 --source 호환용(선택). 있으면 둘 다 문자열이어야 한다.
    assert.equal(Boolean(s.label), Boolean(s.slug), `${key} label/slug 는 짝으로 존재해야 한다`);
    if (s.label) assert.equal(typeof s.label, "string", `${key}.label`);
    if (s.slug) assert.equal(typeof s.slug, "string", `${key}.slug`);
    assert.equal(typeof s.serialize, "function", `${key}.serialize`);
    assert.equal(typeof s.count, "function", `${key}.count`);
    assert.equal(typeof s.evidence, "function", `${key}.evidence`);
    assert.equal(typeof s.fetch, "function", `${key}.fetch`);
  }
  assert.ok(uniq((s) => s.title), "title 중복");
  assert.ok(uniq((s) => s.dataKey), "dataKey 중복");
  const legacyLabels = SOURCE_KEYS.map((k) => SOURCES[k].label).filter(Boolean);
  assert.equal(new Set(legacyLabels).size, legacyLabels.length, "label 중복");
  const legacySlugs = SOURCE_KEYS.map((k) => SOURCES[k].slug).filter(Boolean);
  assert.equal(new Set(legacySlugs).size, legacySlugs.length, "slug 중복");
  assert.deepEqual(EVIDENCE_LINE_ORDER.slice(0, 3), ["chart", "finance", "news"], "증거 줄 앞 세 표시 순서는 기존 덤프 포맷 계약");
  assert.deepEqual([...EVIDENCE_LINE_ORDER].sort(), [...SOURCE_KEYS].sort(), "증거 줄은 레지스트리 전원을 담는다");
});

test("모르는 소스는 후보를 나열하며 throw — 조용한 재무 폴백은 없다", () => {
  assert.throws(() => getSource("volum"), /알 수 없는 소스 'volum'.*chart \| news \| finance \| volume \| drop \| disclosure/);
  assert.throws(() => buildDump({ source: "volum", sourceData: {}, holdings: [], asOf: AS_OF }), /알 수 없는 소스/);
});

test("흥미 지시문 단위 — 뉴스만 '기사', 나머지는 '후보'", () => {
  assert.equal(SOURCES.news.unit, "기사");
  for (const key of SOURCE_KEYS.filter((k) => k !== "news")) assert.equal(SOURCES[key].unit, "후보", key);
});

test("커뮤니티 소스 — 블록 결정성·보유 증거·뉴스 종목 확인·실패 블록", () => {
  const src = SOURCES.community;
  const rows = [
    { code: "A005930", name: "삼성전자", hotRank: 1, recentCommentCount: 438, fluctuation: 1.8, n: 100,
      sentiment: { positive: 10, negative: 64, neutral: 26 }, tone: "fear", summary: "외국인 매도·음봉 불만이 우세하다.", keywords: ["외국인 매도", "자사주", "117~119만원"],
      bull: [{ point: "저가 매수 의지", posts: [{ idx: 11 }, { idx: 47 }] }], bear: [{ point: "외국인 매도 압박", posts: [{ idx: 4 }, { idx: 26 }] }], key_event: "12/25 자사주 매입 예정" },
    { code: "US19990122001", name: "엔비디아", rtRank: 4, n: 0, noInfo: true, sentiment: { positive: 0, negative: 0, neutral: 0 }, tone: "neutral", summary: "투자 정보 없음.", keywords: ["투자정보없음"], bull: [], bear: [], key_event: "없음" },
  ];
  const d = { communityStocks: rows, communityMeta: { date: "2026-12-29" } };
  const text = src.serialize(d);
  assert.equal(src.serialize(JSON.parse(JSON.stringify(d))), text, "같은 입력 → 같은 바이트");
  assert.ok(text.startsWith("커뮤니티 민심 — 토스증권 종목토론방 상위 종목 · 각 종목 최신 글을 LLM 으로 요약(비공식 API·익명 조회) · 수집 2026-12-29\n\n[1] 삼성전자(005930) · 핫 1위 · 최근 댓글 438 · 등락 +1.8% · 민심 공포(긍정 10·부정 64·중립 26 / 100건)\n요약: 외국인 매도·음봉 불만이 우세하다."), text.slice(0, 200));
  assert.match(text, /키워드: 외국인 매도 · 자사주 · 117~119만원\n강세: 저가 매수 의지 \/ 약세: 외국인 매도 압박\n사건: 12\/25 자사주 매입 예정/);
  assert.match(text, /\[2\] 엔비디아\(US19990122001\) · 인기 4위 · 게시글 없음 — 민심 요약 없음/);
  assert.equal(src.count(d), 2);
  const h = { code: "005930", name: "삼성전자" };
  assert.equal(src.evidence(h, d), "민심 공포(10/64) · 외국인 매도 자사주");
  assert.equal(src.evidence({ code: "000001", name: "A" }, d), "상위 목록 없음");
  assert.equal(src.newsEvidence({ code: "005930", name: "삼성전자" }, d), "민심 공포(10/64) · 외국인 매도 자사주");
  assert.equal(src.newsEvidence({ code: "000001", name: "A" }, d), null);
  assert.equal(src.newsEvidence({ code: "005930", name: "삼성전자" }, {}), null, "오늘 가져오지 않은 소스는 null");
  const fail = src.serialize({ communityStocks: [{ code: null, name: "커뮤니티 소스", unavailable: "수집 실패 — HTTP 502" }] });
  assert.equal(fail, "(커뮤니티 소스 수집 실패 — HTTP 502)");
  assert.equal(src.count({ communityStocks: [{ unavailable: "x" }] }), 0, "실패 플레이스홀더는 개수에서 뺀다");
  // 보유 섹션 증거 줄 — 라벨은 [커뮤니티], 커뮤니티 데이터가 없으면 줄 자체가 없다
  const holdings = withEvidence([{ code: "005930", name: "삼성전자", quantity: 1, avgPriceKrw: 80000, currentPriceKrw: 80817, openedAt: "2026-12-15" }], d);
  assert.match(serializeHoldingsSection(holdings, "2026-12-29"), /\[커뮤니티\] 민심 공포\(10\/64\) · 외국인 매도 자사주/);
  const noCommunity = withEvidence([{ code: "005930", name: "삼성전자", quantity: 1, avgPriceKrw: 80000, currentPriceKrw: 80817, openedAt: "2026-12-15" }], {});
  assert.doesNotMatch(serializeHoldingsSection(noCommunity, "2026-12-29"), /커뮤니티/);
});

// ---------------------------------------------------------------- 캐릭터→소스 조합 (이 테스트가 shotgun surgery 를 막는다)

test("캐릭터 소스 조합 — PERSONAS.sources ↔ SOURCES ↔ characters.ts 시드", () => {
  // 캐릭터 시드 전원: 카드 존재·표시명 일치·소스 조합이 전부 실제 소스
  for (const seed of DEFAULT_CHARACTERS) {
    if (PERSONA_AGENTS[seed.slug]) { // 인격 에이전트 — personas.mjs 스키마는 persona.test.mjs 가 검증한다
      for (const key of personaSources(PERSONA_AGENTS[seed.slug])) assert.ok(SOURCE_KEYS.includes(key), `인격 ${seed.slug} 소스 ${key}`);
      assert.deepEqual(getPersonaSources(seed.slug), personaSources(PERSONA_AGENTS[seed.slug]));
      continue;
    }
    const persona = PERSONAS[seed.displayName];
    assert.ok(persona, `turns.mjs PERSONAS 에 '${seed.displayName}' 카드 없음 (시드 ${seed.slug})`);
    assert.ok(Array.isArray(persona.sources) && persona.sources.length > 0, `PERSONAS['${seed.displayName}'].sources 가 비어 있다`);
    for (const key of persona.sources) {
      assert.ok(SOURCE_KEYS.includes(key), `PERSONAS['${seed.displayName}'].sources 의 '${key}' 가 SOURCES 에 없다`);
    }
    assert.deepEqual(getPersonaSources(seed.displayName), persona.sources);
  }
  // 카드가 있는데 시드가 없는 페르소나는 오타/잔재 — 캐릭터 시드와 1:1
  for (const personaKey of Object.keys(PERSONAS)) {
    assert.ok(DEFAULT_CHARACTERS.some((c) => c.displayName === personaKey), `PERSONAS '${personaKey}' 에 대응하는 characters.ts 시드 없음`);
  }
  // 레거시 --source 모드의 1:1 source↔character 매핑 (daily.sh 호환) — 매핑 있는 소스만
  for (const key of SOURCE_KEYS) {
    const s = SOURCES[key];
    if (!s.label || !s.slug) continue;
    const persona = PERSONAS[s.label];
    assert.ok(persona, `turns.mjs PERSONAS 에 '${s.label}' 카드 없음 (소스 ${key})`);
    assert.ok(persona.sources.includes(key), `PERSONAS['${s.label}'].sources 에 '${key}' 없음`);
    const seed = DEFAULT_CHARACTERS.find((c) => c.slug === s.slug);
    assert.ok(seed, `characters.ts 에 slug '${s.slug}' 시드 없음 (소스 ${key})`);
    assert.equal(seed.displayName, s.label, `시드 '${s.slug}'.displayName 가 '${s.label}' 이 아님`);
  }
});

test("소스 키 정규화 — 단일·배열, 빈 값·중복·모르는 키는 throw", () => {
  assert.deepEqual(normalizeSourceKeys("chart"), ["chart"]);
  assert.deepEqual(normalizeSourceKeys(["chart", "news"]), ["chart", "news"]);
  assert.throws(() => normalizeSourceKeys([]), /비어/);
  assert.throws(() => normalizeSourceKeys(undefined), /비어/);
  assert.throws(() => normalizeSourceKeys(["chart", "chart"]), /중복/);
  assert.throws(() => normalizeSourceKeys(["chart", "nope"]), /알 수 없는 소스/);
  assert.deepEqual(getPersonaSources("차트콕"), PERSONAS["차트콕"].sources);
  assert.throws(() => getPersonaSources("없는페르소나"), /알 수 없는 페르소나/);
});

test("소스 조합 — 다중 소스 덤프: 선언 순서·헤더·메타, 단일 소스는 기존 바이트 그대로", () => {
  const sources = ["volume", "drop", "disclosure"];
  const sourceData = { volumeRows: FIX.volumeRows, dropRows: FIX.dropRows, disclosureItems: FIX.disclosureItems };
  const merged = buildDump({ sources, sourceData, holdings: [], asOf: AS_OF });
  const again = buildDump({ sources, sourceData, holdings: [], asOf: AS_OF });
  assert.equal(merged.text, again.text);
  assert.equal(merged.hash, again.hash);
  assert.deepEqual(merged.meta.sources, sources);
  assert.equal(merged.meta.source, "volume+drop+disclosure");
  assert.equal(merged.meta.sourceCount, sources.reduce((n, k) => n + (FIX[SOURCES[k].dataKey]?.length ?? 0), 0));
  assert.deepEqual(Object.keys(merged.meta.sourceCounts), sources);
  const iVolume = merged.text.indexOf("## 소스 — 거래량 급증 종목 [volume]");
  const iDrop = merged.text.indexOf("## 소스 — 급락 종목 [drop]");
  const iDisclosure = merged.text.indexOf("## 소스 — 공시 점수 [disclosure]");
  assert.ok(iVolume === 0 && iVolume < iDrop && iDrop < iDisclosure, "선언 순서대로 블록 헤더");
  assert.ok(merged.text.endsWith("## 보유 종목 — 매도/홀드 심사 대상\n(없음 — 오늘은 신규 진입만 고려한다)"));

  const single = buildDump({ source: "volume", sourceData, holdings: [], asOf: AS_OF });
  const viaArray = buildDump({ sources: ["volume"], sourceData, holdings: [], asOf: AS_OF });
  assert.equal(single.text, viaArray.text, "단일 소스는 source/sources 어느 쪽이든 기존 바이트");
  assert.equal(single.meta.source, "volume");
  assert.ok(!single.text.startsWith("## 소스 —"), "단일 소스에는 헤더를 붙이지 않는다");
});

test("소스 결과 병합 — sourceData·nameToCode 우선순위·priceOf 폴백·로그", async () => {
  const a = {
    sourceData: { chartRows: [{ symbol: "093320" }] },
    nameToCode: new Map([["공통", "111111"], ["케이아이엔엑스", "093320"]]),
    priceOf: async (code) => (code === "093320" ? 100 : null),
    log: "차트 덤프",
  };
  const b = {
    sourceData: { articles: [{ text: "뉴스" }] },
    nameToCode: new Map([["공통", "222222"], ["삼성전자", "005930"]]),
    priceOf: async (code) => (code === "005930" ? 200 : null),
    log: "뉴스 덤프",
  };
  const m = mergeSourceResults(["chart", "news"], [a, b]);
  assert.deepEqual(Object.keys(m.sourceData).sort(), ["articles", "chartRows"]);
  assert.equal(m.nameToCode.get("공통"), "111111", "선언 순서 우선");
  assert.equal(m.nameToCode.get("삼성전자"), "005930");
  assert.equal(await m.priceOf("093320"), 100);
  assert.equal(await m.priceOf("005930"), 200, "앞 소스 null 이면 다음 소스 폴백");
  assert.equal(await m.priceOf("000000"), null);
  assert.deepEqual(m.logs, ["차트 덤프", "뉴스 덤프"]);
  assert.match(m.log, /차트 덤프\n뉴스 덤프/);
  assert.throws(() => mergeSourceResults(["chart", "news"], [a]), /개수/);
  assert.throws(() => mergeSourceResults(["chart", "news"], [a, { ...b, sourceData: { chartRows: [] } }]), /충돌/);
});

test("fetchSources — 여러 소스 fetch 를 병렬 병합한 한 턴 입력", async () => {
  const { result } = await withFetch({
    "sort=volume": { results: [{ ...krchartRow({}), vr20: 30.15, vol_streak: 3 }], started_at: "2026-12-01 16:10:26" },
    "change_asc": { results: [krchartRow({ symbol: "032350", name: "롯데관광개발", change_pct: -18.65, vr20: 6.83, close: 21250 })], started_at: "2026-12-01 16:10:26" },
  }, () => fetchSources(["volume", "drop"]));
  assert.equal(result.sourceData.volumeRows.length, 1);
  assert.equal(result.sourceData.dropRows.length, 1);
  assert.equal(result.nameToCode.get("케이씨에스"), "115500");
  assert.equal(result.nameToCode.get("롯데관광개발"), "032350");
  assert.equal(await result.priceOf("115500"), 7860);
  assert.equal(await result.priceOf("032350"), 21250);
  assert.equal(result.logs.length, 2);
});

// ---------------------------------------------------------------- 직렬화·골든

test("거래량·급락·공시 골든 — 같은 입력 → 같은 바이트", async () => {
  for (const key of ["volume", "drop", "disclosure"]) {
    const a = dumpOf(key);
    const b = dumpOf(key);
    assert.equal(a.text, b.text);
    assert.equal(a.hash, b.hash);
    assert.equal(a.meta.source, key);
    assert.equal(a.meta.sourceCount, (FIX[SOURCES[key].dataKey] ?? FIX[`${key}Rows`]).length);
    await assertGolden(key, a.text);
  }
});

test("거래량 덤프 — 배율·연속·등락·거래대금(억원)·종가 포맷", () => {
  const t = SOURCES.volume.serialize(dataOf("volume"));
  assert.match(t, /^\[1\] 케이씨에스\(115500·KOSPI\) \[거래량 상위 1위\]\n거래량 배율 30\.15배 · 평균 초과 3일 연속 · 전일 \+14\.99% · 거래대금 414억 · 종가 7,860\n/m);
  assert.match(t, /추세 상승 · MA20 위 · 상승패턴 3\/14개 · 하락패턴 1\/14개 · 대표 패턴: 상승 삼각형\(상승·확정\)/);
  // 1억 미만은 억 단위로 반올림하면 0억 이 되므로 백만원으로 나간다
  assert.match(t, /거래대금 11억 · 종가 8,940/);
  // 대표 패턴 없음(null) — 꼬리표 없이 끝난다
  assert.match(t, /\n추세 혼조 · MA20 아래 · 상승패턴 2\/12개 · 하락패턴 2\/12개$/);
});

test("급락 덤프 — 음수 등락률·배율(공포 매도 구분용)", () => {
  const t = SOURCES.drop.serialize(dataOf("drop"));
  assert.match(t, /^\[1\] 롯데관광개발\(032350·KOSPI\) \[급락 상위 1위\]\n거래량 배율 6\.83배 · 평균 초과 1일 연속 · 전일 -18\.65% · 거래대금 323억 · 종가 21,250\n/m);
  assert.match(t, /\[2\] 퀀텀레일\(070300·KOSDAQ\) \[급락 상위 2위\]\n거래량 배율 8\.55배 · 평균 초과 2일 연속 · 전일 -16\.07% · 거래대금 42억/);
});

test("공시 덤프 — 호재·악재 점수, 카테고리, 본문 보정(비중·금액·목적) 직렬화", () => {
  const t = SOURCES.disclosure.serialize(dataOf("disclosure"));
  assert.match(t, /^\[1\] 코리아에프티\(123410·KOSDAQ\) \[호재 1위\] 점수 \+10 · 주주환원 \+10\n  사건: \[12\/10\] 주식소각결정\(\+6 · 소각 6\.36% · 100억 · 기취득 자기주식\) · \[12\/10\] 자기주식취득신탁계약체결결정\(\+4 · 주주가치 제고 · 50억\)/m);
  assert.match(t, /\[3\] 스코넥\(276040·KOSDAQ\) \[악재 1위\] 점수 -24 · 거래소 조치 -12 · 경영 리스크 -12\n  사건: \[12\/09\] 회생절차개시결정\(-8\) · \[12\/02\] 횡령ㆍ배임혐의발생\(-8\)/);
});

test("모든 소스 — 빈 데이터면 빈 블록 + sourceCount 0, 보유 섹션만 남는다", () => {
  for (const key of SOURCE_KEYS) {
    const d = buildDump({ source: key, sourceData: {}, holdings: [], asOf: AS_OF });
    assert.equal(d.meta.sourceCount, 0, key);
    assert.equal(d.meta.source, key);
    assert.equal(d.text, `\n\n## 보유 종목 — 매도/홀드 심사 대상\n(없음 — 오늘은 신규 진입만 고려한다)`, key);
    assert.equal(SOURCES[key].count({}), 0, key);
  }
});

// ---------------------------------------------------------------- 보유 종목 증거

test("보유 증거 줄 — 차트·재무·뉴스 고정 3표시는 유지, 거래량·급락은 값이 있을 때만", () => {
  const base = "- 오늘 소스 증거: [차트] 수집 안 됨 · [재무] 수집 안 됨 · [뉴스] 수집 안 됨";
  const h = FIX.holdings;
  const plain = serializeHoldingsSection(h, AS_OF);
  assert.ok(plain.includes(base), "evidence 없음 → 기존 3표시만");
  assert.doesNotMatch(plain, /\[거래량\]|\[급락\]|\[공시\]/);

  // 기존 소스 데이터(차트·재무·뉴스)만 있을 때 — 거래량·급락 키는 생기지 않는다
  const evChart = collectEvidence(h[1], { chartRows: [], articles: [], financeItems: [] });
  assert.deepEqual(Object.keys(evChart).sort(), ["chart", "finance", "news"]);

  // 거래량 데이터가 있으면 보유 종목이 상위권인지 알려준다
  const withVol = withEvidence(h, dataOf("volume"));
  const lineOf = (x) => serializeHoldingsSection([x], AS_OF).split("\n").find((l) => l.startsWith("- 오늘 소스 증거"));
  assert.equal(lineOf(withVol[0]), `${base} · [거래량] 거래량 상위 1위 · 30.15배`);
  assert.equal(lineOf(withVol[1]), `${base} · [거래량] 거래량 상위 밖`);

  const withDrop = collectEvidence(h[0], dataOf("drop"));
  assert.equal(withDrop.drop, "급락 상위 밖");
  assert.equal(collectEvidence({ code: "032350", name: "롯데관광개발" }, dataOf("drop")).drop, "급락 상위 1위 · -18.65%");
  assert.equal(withDrop.volume, undefined, "급락 데이터만 있으면 거래량 키는 없다");

  const withDisc = withEvidence(h, dataOf("disclosure"));
  assert.equal(lineOf(withDisc[0]), `${base} · [공시] 호재 2위 · 점수 +5 · 자기주식취득결정(+5)`);
  assert.equal(lineOf(withDisc[1]), `${base} · [공시] 상위권 밖`);
});

// ---------------------------------------------------------------- CLI (daily.sh 가 소스 목록을 여기서 파생한다)

test("CLI — 기본 출력은 공백 구분 키 목록, --labels 는 레거시 key=라벨", () => {
  const cli = (...a) => execFileSync(process.execPath, [path.join(__dirname, "..", "sources.mjs"), ...a], { encoding: "utf8" });
  assert.equal(cli().trim(), "chart news finance volume drop disclosure surge largecap dividend community");
  assert.equal(cli("--labels"), "chart=차트콕\nnews=뉴스콕\nfinance=재무콕\nvolume=거래량콕\ndrop=급락콕\ndisclosure=공시콕\n");
  const json = JSON.parse(cli("--json"));
  assert.deepEqual(json.map((x) => x.key), SOURCE_KEYS);
  assert.deepEqual(json.filter((x) => x.slug).map((x) => x.slug), SOURCE_KEYS.map((k) => SOURCES[k].slug).filter(Boolean));
});

// ---------------------------------------------------------------- fetch 어댑터 (fetch 스텁 — 네트워크 없음)

/** 전역 fetch 를 경로별 JSON 응답으로 바꾸고, fn 이 끝나면 원복한다. 호출 URL 도 기록한다. */
async function withFetch(routes, fn) {
  const orig = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const hit = Object.entries(routes).find(([re]) => new RegExp(re).test(String(url)));
    if (!hit) return new Response(JSON.stringify({ error: "no route" }), { status: 404 });
    const val = typeof hit[1] === "function" ? await hit[1](String(url)) : hit[1]; // async 라우트(지연 흉내) 지원
    return new Response(typeof val === "string" ? val : JSON.stringify(val), { status: 200, headers: { "content-type": typeof val === "string" ? "text/plain" : "application/json" } });
  };
  try { return { result: await fn(), calls }; } finally { globalThis.fetch = orig; }
}
const krchartRow = (o) => ({
  symbol: "115500", name: "케이씨에스", market: "KOSPI", close: 7860, change_pct: 14.99, value_mn: 41400, candles: 2000,
  last_date: "2026-12-01", volume: 1280000, vr20: 30.15, vol_streak: 3, trend: 0.8, trend_label: "상승", ma20: 7100.0,
  above_ma20: true, net: 70.0, bias: "상승 우위", bullish_score: 60.0, bearish_score: 10.0, bullish_count: 3, bearish_count: 1,
  rank: 60.2, top_score: 75.0, top: null, patterns: 14, pivot_k: 4, tol_pct: 2.5, min_span: 15, ...o,
});

test("fetch 거래량 — krchart sort=volume 호출·no 부여·이름표·시세·로그", async () => {
  const { result, calls } = await withFetch({ "/api/screener\\?": { results: [krchartRow({}), krchartRow({ symbol: "006570", name: "대림통상", vr20: 21.42 })], started_at: "2026-12-01 16:10:26" } }, () => SOURCES.volume.fetch());
  assert.equal(calls.length, 1);
  assert.match(calls[0], /\/api\/screener\?top=30&sort=volume&min_vr=5&min_value=300$/);
  assert.deepEqual(result.sourceData.volumeRows.map((r) => r.no), [1, 2]);
  assert.equal(result.sourceData.volumeRows[0].symbol, "115500");
  assert.equal(result.nameToCode.get("케이씨에스"), "115500");
  assert.equal(await result.priceOf("115500"), 7860);
  assert.equal(result.log, "거래량 덤프: 2종목 · 배율 5배 이상 · 거래대금 300백만원 이상 (2026-12-01 기준)");
});

test("fetch 급락 — krchart sort=change_asc&max_change 호출", async () => {
  const { result, calls } = await withFetch({ "/api/screener\\?": { results: [krchartRow({ symbol: "032350", name: "롯데관광개발", change_pct: -18.65, vr20: 6.83 })] } }, () => SOURCES.drop.fetch());
  assert.match(calls[0], /\/api\/screener\?top=30&sort=change_asc&max_change=-5&min_value=300$/);
  assert.equal(result.sourceData.dropRows.length, 1);
  assert.equal(result.log, "급락 덤프: 1종목 · 전일 대비 -5% 이하 · 거래대금 300백만원 이상 (2026-12-01 기준)");
});

test("fetch 가드 — 구버전 krchart 가 파라미터를 무시하면 에러 없이 넘기지 않고 throw 한다", async () => {
  // 구버전: sort=volume 을 무시하고 vr20 없는 기본 랭킹 행을 돌려준다
  await assert.rejects(
    () => withFetch({ "/api/screener\\?": { results: [krchartRow({ vr20: undefined, vol_streak: undefined })] } }, () => SOURCES.volume.fetch()),
    /krchart#1 배포·재스캔 필요/,
  );
  // 구버전: max_change 를 무시하고 오른 종목을 섞어 돌려준다
  await assert.rejects(
    () => withFetch({ "/api/screener\\?": { results: [krchartRow({ change_pct: 1.5 })] } }, () => SOURCES.drop.fetch()),
    /krchart#1 배포·재스캔 필요/,
  );
  // results 자체가 없으면
  await assert.rejects(() => withFetch({ "/api/screener\\?": { error: "스캔 결과가 없습니다" } }, () => SOURCES.volume.fetch()), /results 없음/);
});

test("fetch 기존 소스 — 차트(상승 25+하락 15)·재무(list→financeItems) 모양 유지, 조회용 전체 리스트는 소스 블록 밖", async () => {
  const chart = await withFetch({
    "direction=bullish": { results: [krchartRow({})], started_at: "2026-12-01 16:10:26" },
    "direction=bearish": { results: [krchartRow({ symbol: "006570", name: "대림통상", rank: 1 })] },
    "top=500&sort=rank": { results: [krchartRow({ rank: 69.5 }), krchartRow({ symbol: "005930", name: "삼성전자", rank: 48.5 })] },
  }, () => SOURCES.chart.fetch());
  assert.deepEqual(chart.result.sourceData.chartRows.map((r) => r.side), ["상승", "하락"]);
  assert.equal(chart.calls.length, 3);
  assert.match(chart.calls[2], /\/api\/screener\?top=500&sort=rank$/);
  assert.deepEqual(chart.result.sourceData.chartLookup.map((r) => [r.no, r.symbol]), [[1, "115500"], [2, "005930"]]);
  assert.equal(SOURCES.chart.count(chart.result.sourceData), 2, "조회 리스트는 소스 블록 개수에 안 센다");
  assert.equal(chart.result.log, "차트 덤프: 상승 1 + 하락 1 (2026-12-01 기준)\n차트 조회용: 종합 순위 상위 2행");

  // 뉴스 종목이 스크리너 상위 500 에 없으면 실시간 분석으로 채운다 — 고정 파라미터(스크리너와 같은 조건)·같은 rank 식·활성 패턴 우선
  const bars = Array.from({ length: 25 }, (_, i) => ({ date: `202611${String(i + 1).padStart(2, "0")}`, volume: 100 }));
  bars[24] = { date: "20261221", volume: 453 };
  const xml = `<result>${bars.map((b) => `  <item data="${b.date}|100|110|90|100|${b.volume}"/>`).join("\n")}</result>`;
  const logs = [];
  const live = await withFetch({
    "/api/analyze\\?symbol=005380": {
      symbol: "005380", name: "현대차", market: "KOSPI", last_close: 322500, change_pct: 15.41, last_date: "2026-12-21",
      signal: { net: 85.8, trend: 1.0, bullish_score: 76.0, bearish_score: 0.0, bullish_count: 1, bearish_count: 0, bias: "상승 우위", trend_label: "상승 정배열", ma20: 294000 },
      patterns: [
        { code: "double_top", kind: "이중천장", direction: "하락", status: "확정", score: 90, active: false },
        { code: "falling_wedge", kind: "하강 쐐기", direction: "상승", status: "확정", score: 81, active: true, start: "2026-09-16", end: "2026-11-23", target: 3862, stop: 1970 },
      ],
    },
    "/api/analyze\\?symbol=000000": { error: "no such stock" },
    "/api/fchart\\?symbol=005380": xml,
    "/api/fchart\\?symbol=000000": xml,
  }, async () => {
    const sd = { chartLookup: [{ symbol: "115500", rank: 69.5, no: 1 }] };
    const n = await completeChartLookup(sd, ["005380", "115500", "000000", "abc"], { log: (l) => logs.push(l) });
    return { n, sd };
  });
  assert.equal(live.result.n, 1, "상위 500 에 이미 있는 종목·6자리 아닌 코드는 건너뛴다");
  assert.deepEqual(live.calls.filter((u) => u.includes("/api/analyze")).map((u) => u.replace(/^.*\?/, "")), [
    `symbol=005380&pivot_k=${CHART_SCREENER_PARAMS.pivot_k}&tol_pct=${CHART_SCREENER_PARAMS.tol_pct}&min_span=${CHART_SCREENER_PARAMS.min_span}`,
    "symbol=000000&pivot_k=4&tol_pct=2.5&min_span=15",
  ]);
  const row = live.result.sd.chartLookup.at(-1);
  assert.equal(row.live, true);
  assert.equal(row.symbol, "005380");
  assert.equal(row.rank, 69.5, "스크리너와 같은 rank 식(상위 500 저장 행 500/500 일치)");
  assert.equal(row.above_ma20, true);
  assert.deepEqual([row.top.code, row.top.kind, row.top.score, row.top_score], ["falling_wedge", "하강 쐐기", 81, 81], "활성 패턴이 비활성 고득점(90)보다 우선");
  assert.deepEqual([row.vr20, row.vol_streak], [4.53, 1], "krchart volume_stats 와 같은 정의(직전 20봉 평균)");
  assert.equal(live.result.sd.chartLookup.length, 2, "실패한 종목은 넣지 않는다");
  assert.equal(logs.length, 2);
  assert.match(logs[0], /^차트 실시간 분석 실패 000000: /);
  assert.equal(logs[1], "차트 실시간 분석: 1종목 (실패 1) — 스크리너 상위 500 밖인 뉴스 종목");
  assert.equal(await completeChartLookup({}, ["005380"]), 0, "차트를 받지 않았으면 아무것도 안 한다");

  const fresh = new Date(Date.now() - 2 * 3600e3).toISOString(); // TTL(FINANCE_TTL_MS 24시간) 안
  const fin = await withFetch({ "/api/scores/rank": { basis: "2025/12", generated_at: fresh, list: [{ stock_code: "093320", corp_name: "케이아이엔엑스", market: "KOSDAQ", total_score: 71.2, grade: "B+", basis: "2025/12", fscore: 7, categories: [{ name: "수익성", points: 24.5 }] }, { rank: 887, stock_code: "005930", corp_name: "삼성전자", market: "KOSPI", total_score: 41.25, grade: "B" }] } }, () => SOURCES.finance.fetch());
  assert.match(fin.calls[0], /\/api\/scores\/rank\?top=1000$/);
  assert.deepEqual(fin.result.sourceData.financeItems.map((x) => [x.no, x.code]), [[1, "093320"], [2, "005930"]]);
  assert.deepEqual(fin.result.sourceData.financeLookup.map((x) => [x.no, x.code, x.score]), [[1, "093320", 71.2], [887, "005930", 41.25]], "조회용은 API 순위·소스 블록은 앞 30");
  assert.equal(fin.result.sourceData.financeItems[0].cats["수익성"], 24.5);
  assert.equal(fin.result.nameToCode.get("케이아이엔엑스"), "093320");
  assert.equal(fin.result.log, `재무 덤프: 2종목 (${fresh} 생성, 2025/12)`);
  await assert.rejects(() => withFetch({ "/api/scores/rank": { error: "x" } }, () => SOURCES.finance.fetch()), /list 없음/);
});

test("fetch 가드 — 재무 점수 캐시는 하루만 믿는다: 24시간을 넘거나 generated_at 이 없으면 어제 데이터를 오늘 자료로 쓰지 않는다", async () => {
  const rank = (generated_at) => ({ "/api/scores/rank": { generated_at, list: [{ stock_code: "093320", corp_name: "케이아이엔엑스", total_score: 71.2 }] } });
  await assert.rejects(() => withFetch(rank(new Date(Date.now() - 25 * 3600e3).toISOString()), () => SOURCES.finance.fetch()), /TTL 24시간.*dart-fs-refresh/);
  await assert.rejects(() => withFetch(rank(undefined), () => SOURCES.finance.fetch()), /TTL 24시간/);
  // 경계 바로 안쪽은 통과 — 타이머(04:30)가 교체한 하루 전 분을 다음 날 턴이 쓸 수 있는 여유
  const ok = await withFetch(rank(new Date(Date.now() - 24 * 3600e3 + 60e3).toISOString()), () => SOURCES.finance.fetch());
  assert.equal(ok.result.sourceData.financeItems.length, 1);
});

test("fetch 공시 — dart-disclosure-crawler 호재 25 + 악재 10 병합·중복제거·에러 가드", async () => {
  const { result, calls } = await withFetch({
    "min_score=1": {
      status: "000",
      window: { days: 10, from: "20261130", to: "20261211", trading_days: 10 },
      list: [{
        rank: 1, stock_code: "123410", corp_name: "코리아에프티", market: "KOSDAQ",
        total_score: 10, signal: "positive",
        categories: [{ name: "주주환원", points: 10 }],
        events: [{ rcept_dt: "20261210", report_nm: "주식소각결정", key: "i_burn", points: 6, burn_ratio_pct: 6.358, amount: 10000151415 }],
      }],
    },
    "max_score=-1": {
      status: "000",
      window: { days: 10, from: "20261130", to: "20261211", trading_days: 10 },
      list: [{
        rank: 1, stock_code: "276040", corp_name: "스코넥", market: "KOSDAQ",
        total_score: -24, signal: "negative",
        categories: [{ name: "거래소 조치", points: -12 }],
        events: [{ rcept_dt: "20261209", report_nm: "회생절차개시결정", key: "i_reorg_start_b", points: -8 }],
      }],
    },
  }, () => SOURCES.disclosure.fetch());
  assert.equal(calls.length, 2);
  assert.match(calls[0], /\/api\/scores\/rank\?top=1000&days=10&min_score=1&include_zero=0$/);
  assert.match(calls[1], /\/api\/scores\/rank\?top=1000&days=10&max_score=-1&sort=asc&include_zero=0$/);
  assert.deepEqual(result.sourceData.disclosureItems.map((x) => [x.no, x.side, x.code]), [
    [1, "호재", "123410"],
    [2, "악재", "276040"],
  ]);
  assert.deepEqual(result.sourceData.disclosureLookup.map((x) => [x.no, x.code, x.score]), [[1, "123410", 10], [2, "276040", -24]], "조회용은 점수 내림차순 전체");
  assert.equal(result.nameToCode.get("코리아에프티"), "123410");
  assert.equal(result.log, "공시 덤프: 호재 1 + 악재 1 (20261130~20261211, 10거래일 기준)");
  await assert.rejects(() => withFetch({ "/api/scores/rank": { error: "down" } }, () => SOURCES.disclosure.fetch()), /list 없음/);
});


test("스크리너 종합 점수·거래량 통계 식 — krchart 와 같다(저장 행 실측값)", () => {
  // 모비스(250060) 2026-12-21 저장 행: net 85.8 · bullish_score 76.0 · trend 1.0 → rank 69.5
  assert.equal(screenerRank({ net: 85.8, trend: 1.0, bullish_score: 76.0, bearish_score: 0.0 }), 69.5);
  // 하락 우위는 bearish_score · 추세정합은 (1 − trend): 67.4 × (0.55 + 0.30·0.434 + 0.15·0.75) = 53.4
  assert.equal(screenerRank({ net: 28.3, trend: 0.25, bullish_score: 0.0, bearish_score: 67.4 }), 53.4);
  assert.deepEqual(volumeStats([]), [0, 0]);
  assert.deepEqual(volumeStats(Array.from({ length: 21 }, () => ({ volume: 100 }))), [1, 0], "평균과 같으면 초과 아님");
  // 22봉 100 → 3봉 150: 마지막 봉 기준 직전 20봉 평균 105 → 1.43배, 최근 3봉이 각각 자기 직전 20봉 평균(105·107.5·100)을 넘는다
  assert.deepEqual(volumeStats([...Array.from({ length: 22 }, () => ({ volume: 100 })), ...Array.from({ length: 3 }, () => ({ volume: 150 }))]), [1.43, 3]);
});


test("커뮤니티 조회 — 타 소스 종목(뉴스·보유)을 tossjongto 에 넣어 민심 채우기(캐시 히트·LLM 신규·미해결·핫 중복 제외)", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "community-lookup-"));
  // SK하이닉스는 캐시에 이미 있음 → LLM 0회. 케이아이엔엑스는 캐시 없음 → LLM 1회(스텁). 핫 피드의 삼성전자는 제외. 999999 는 미해결.
  const cachedSummary = { ...applyGuards({ sentiment: { positive: 12, negative: 3, neutral: 40 }, summary: "HBM 호조 기대.", keywords: ["HBM", "업황"] }, 55, { name: "SK하이닉스" }) };
  await fs.mkdir(path.join(tmp, AS_OF), { recursive: true });
  await fs.writeFile(path.join(tmp, AS_OF, "KR7000660001.json"), JSON.stringify({ cachedAt: new Date().toISOString(), hash: "abc", n: 55, model: "test", summary: cachedSummary }));
  const llmJson = { noise_idx: [], noise_ratio: 0.2, sentiment: { positive: 30, negative: 5, neutral: 20 }, catalysts: [{ idx: 1, event: "12/30 실적 발표", type: "event" }],
    summary: "실적 발표 기대감.", keywords: ["실적", "발표"], bull: [{ point: "실적 기대", posts: [{ idx: 1 }] }], bear: [], key_event: "없음" };
  const routes = {
    "^https://comm/api/lookup\\?codes=": { results: [
      { code: "005930", stockCode: "A005930", subjectId: "KR7005930003", name: "삼성전자", found: true },
      { code: "000660", stockCode: "A000660", subjectId: "KR7000660001", name: "SK하이닉스", found: true },
      { code: "093320", stockCode: "A093320", subjectId: "KR7093320000", name: "케이아이엔엑스", found: true },
      { code: "999999", stockCode: null, subjectId: null, name: null, found: false },
    ] },
    "^https://comm/api/comments": { comments: Array.from({ length: 22 }, (_, i) => ({ id: `c${i}`, title: "", text: `글 ${i}`, like: i, createdAt: null })), totalCount: 22 },
    "^https://openrouter\\.ai/api/v1/chat/completions": { choices: [{ message: { content: "```json\n" + JSON.stringify(llmJson) + "\n```" } }], usage: { prompt_tokens: 1000, completion_tokens: 100, cost: 0.0001 } },
  };
  const logs = [];
  const sd = { communityStocks: [{ code: "A005930", name: "삼성전자", subjectId: "KR7005930003", n: 50, sentiment: { positive: 10, negative: 20, neutral: 20 }, tone: "fear", keywords: ["외국인 매도", "자사주"], summary: "x", bull: [], bear: [], key_event: "없음" }] };
  const { result, calls } = await withFetch(routes, async () => completeCommunityLookup(sd, ["000660", "093320", "005930", "999999", "005930", "bad code"], { key: "test-key", base: "https://comm", cacheDir: tmp, date: AS_OF, log: (l) => logs.push(l) }));
  assert.equal(result, 2, "핫 피드에 이미 있는 삼성전자·미해결 999999·잘못된 코드는 제외하고 2종목");
  assert.deepEqual(sd.communityLookup.map((x) => [x.code, x.name, x.cache]), [["A000660", "SK하이닉스", "ttl"], ["A093320", "케이아이엔엑스", "new"]], "캐시 히트(ttl)와 LLM 신규(new)");
  assert.equal(sd.communityLookup[1].key_event, "12/30 실적 발표", "신규 분석은 코드 가드를 거친다");
  assert.equal(calls.filter((u) => u.includes("/api/lookup?codes=")).length, 1, "조회는 배치 1회");
  assert.equal(calls.filter((u) => u.includes("chat/completions")).length, 1, "캐시 히트 종목은 LLM 을 부르지 않는다: " + calls.filter((u) => u.includes("chat")).join(" | "));
  assert.ok(calls.some((u) => u.includes("subjectId=KR7093320000")) && !calls.some((u) => u.includes("subjectId=KR7000660001")), "TTL 내 캐시 종목은 댓글 조회도 생략");
  assert.match(logs.at(-1), /커뮤니티 조회: 2종목\(LLM 1회 · 캐시 1 · \$0\.0001 · \d+초\) — 뉴스·보유 종목 4개 · 핫\/기존 1개 제외 · 미해결 1/);
  // 증거 줄 — 보유 종목·뉴스 종목 확인 모두 조회 결과를 읽는다
  assert.equal(SOURCES.community.evidence({ code: "000660", name: "SK하이닉스" }, sd), "민심 과열(12/3) · HBM 업황");
  assert.equal(SOURCES.community.evidence({ code: "093320", name: "케이아이엔엑스" }, sd), "민심 과열(30/5) · 실적 발표");
  assert.equal(SOURCES.community.newsEvidence({ code: "000660", name: "SK하이닉스" }, sd), "민심 과열(12/3) · HBM 업황");
  assert.equal(SOURCES.community.evidence({ code: "005930", name: "삼성전자" }, sd), "민심 공포(10/20) · 외국인 매도 자사주", "핫 피드가 우선");
  assert.equal(await completeCommunityLookup({}, ["000660"], { key: "k" }), 0, "커뮤니티 소스를 받지 않은 턴이면 아무것도 안 한다");
  await fs.rm(tmp, { recursive: true, force: true });
});

test("커뮤니티 조회 대상·섹션 — 보유 → 자기 소스 후보(소스당 8) → 뉴스 종목, 덤프에 보이는 줄", () => {
  const sourceData = {
    volumeRows: FIX.volumeRows.slice(0, 10).map((r, i) => ({ ...r, no: i + 1 })),
    chartRows: [{ symbol: FIX.volumeRows[0].symbol, no: 1 }, { symbol: "093320", no: 2 }], // 첫 행은 거래량과 겹침 → 한 번만
    communityStocks: [],
  };
  const holdings = [{ code: "005930", name: "삼성전자" }];
  const newsStocks = [{ code: "093320", name: "케이아이엔엑스", articleNos: [1, 2, 3] }, { code: "005380", name: "현대차", articleNos: [4] }];
  const t = communityLookupTargets({ sourceData, sources: ["volume", "chart", "community", "news"], holdings, newsStocks, max: 12 });
  assert.deepEqual(t[0], { code: "005930", why: "보유" }, "보유가 최우선");
  assert.equal(t[1].why, "[거래량] 1위"); assert.equal(t[1].code, String(FIX.volumeRows[0].symbol).toUpperCase());
  assert.equal(t.filter((x) => x.code === t[1].code).length, 1, "거래량·차트에 같은 종목이면 한 번");
  const iVol2 = t.findIndex((x) => x.why === "[거래량] 2위"), iChart = t.findIndex((x) => x.code === "093320");
  assert.ok(iChart > iVol2, "자기 소스는 선언 순서(거래량 → 차트)");
  assert.equal(t[iChart].why, "[차트] 2위", "여러 소스에 있으면 처음 등장한 이유(why)를 쓴다");
  assert.deepEqual(t.at(-1), { code: "005380", why: "뉴스 1건" }, "뉴스 종목은 자기 소스 뒤에(언급 많은 순)");
  assert.equal(t.length, 5);
  const sec = serializeCommunityLookupSection([
    { code: "A" + t[1].code, name: FIX.volumeRows[0].name ?? "X", n: 55, sentiment: { positive: 30, negative: 5, neutral: 20 }, tone: "euphoria", keywords: ["실적", "수주"], summary: "실적 기대 우세.", key_event: "12/30 실적" },
    { code: "A005930", name: "삼성전자", n: 0, noInfo: true, sentiment: { positive: 0, negative: 0, neutral: 0 }, tone: "neutral", keywords: ["투자정보없음"], summary: "투자 정보 없음.", key_event: "없음" },
  ], t);
  assert.ok(sec.startsWith("## 커뮤니티 민심 — 내 후보·보유 종목 조회\n타 소스(내 후보·보유·뉴스)에서 고른 종목을 토스증권 종목토론방 민심으로 돌려본 줄이다(LLM 요약·비공식 API·최신 글 기준). 사실이고 사고 파는 건 네가 정한다. 인용은 community:조회N.\n"));
  assert.match(sec, /\[조회 1\] .*\(.*\) · \[거래량\] 1위 · 민심 과열\(긍정 30·부정 5 \/ 55건\) · 실적 · 수주 · 사건: 12\/30 실적\n  요약: 실적 기대 우세\./);
  assert.match(sec, /\[조회 2\] 삼성전자\(005930\) · 보유 · 게시글 없음 — 민심 없음/);
  assert.match(serializeCommunityLookupSection([], t), /\(오늘 조회 결과 없음\)/);
  const dump = buildDump({ sources: ["volume", "community"], sourceData: { volumeRows: [], communityStocks: [] }, holdings: [], asOf: AS_OF, extraBlocks: [sec] });
  assert.ok(dump.text.includes("## 커뮤니티 민심 — 내 후보·보유 종목 조회"), "extraBlocks 로 덤프에 싣는다(보유 0 계좌에서도 보인다)");
  assert.ok(dump.text.indexOf("[조회 1]") < dump.text.indexOf("## 보유 종목"), "보유 섹션 앞");
});

test("커뮤니티 시간 예산 — 넘기면 시작하지 않은 종목은 건너뛴다(턴 타임아웃 보호)", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "community-budget-"));
  const hot = { report: { report: { stocks: Array.from({ length: 6 }, (_, i) => ({ subjectId: `KR70000000${i}`, code: `A0000000${i}`, name: `주식${i}`, hotRank: i + 1 })) } } };
  let chatCalls = 0;
  const routes = {
    "/api/morning": hot,
    "/api/comments": async () => { await new Promise((r) => setTimeout(r, 8)); return { comments: [{ id: "c1", title: "", text: "글", like: 0, createdAt: null }], totalCount: 1 }; }, // 종목당 8ms — 예산 1ms면 첫 종목만 시작
    "chat/completions": () => { chatCalls++; return { choices: [{ message: { content: '{"sentiment":{"positive":1,"negative":1},"summary":"s","keywords":["k"],"bull":[],"bear":[],"key_event":"없음"}' } }], usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0 } }; },
  };
  const { result } = await withFetch(routes, async () => fetchCommunityDigest({ key: "k", base: "http://x", cacheDir: tmp, date: AS_OF, concurrency: 1, budgetMs: 1, log: () => {} }));
  assert.ok(result.stocks.length <= 1, "예산 1ms → 시작한 것(≤1)만 끝까지, 나머지는 건너뜀");
  assert.equal(result.stocks.length + result.meta.skipped, 6); assert.equal(result.meta.requested, 6);
  assert.equal(chatCalls, result.stocks.length, "건너뛴 종목은 LLM 도 부르지 않는다");
  const { result: r2 } = await withFetch(routes, async () => fetchCommunityDigest({ key: "k", base: "http://x", cacheDir: tmp, date: AS_OF, concurrency: 3, budgetMs: 60000, log: () => {} }));
  assert.equal(r2.stocks.length, 6); assert.equal(r2.meta.skipped, 0); assert.equal(chatCalls, 6, "여유 예산에서는 전부 요약");
  await fs.rm(tmp, { recursive: true, force: true });
});
