// 커뮤니티 요약 모듈 테스트 — 코드 가드(무투자 분기·키워드·key_event·tone)·입력 포맷·JSON 파싱·프롬프트 자리표시자.
// 실행: node --test scripts/ai-trader/test/community-summary.test.mjs (test:ai-trader 에 포함)
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { applyGuards, codeTone, toneLabel, cleanKeywords, parseJsonObject, formatPosts, stockCode6, kstDate, serializeCommunityBlock, PROMPT_PATH } from "../community-summary.mjs";

test("tone — 개수만으로 계산, 중립 과반·극단·패닉 조건", () => {
  assert.equal(codeTone(10, 64, 26), "panic");  // r=.135, N/tot=.64 ≥ .5
  assert.equal(codeTone(10, 40, 50), "fear");    // r=.2, N/tot=.4
  assert.equal(codeTone(2, 3, 95), "neutral");   // 중립 95%
  assert.equal(codeTone(60, 20, 20), "euphoria");
  assert.equal(codeTone(40, 25, 35), "hope");
  assert.equal(codeTone(30, 30, 40), "neutral");
  assert.equal(toneLabel("fear"), "공포");
});

test("가드 — 무투자 분기(긍정+부정 ≤5 또는 중립 ≥95%)는 고정 출력", () => {
  const g = applyGuards({ sentiment: { positive: 3, negative: 2, neutral: 95 }, keywords: ["크리스마스", "팬덤", "애니플러스"], summary: "팬덤 농담", bull: [{ point: "x", posts: [1, 2] }], key_event: "없음" }, 100, { name: "애니플러스" });
  assert.equal(g.noInfo, true);
  assert.deepEqual(g.sentiment, { positive: 0, negative: 0, neutral: 100 });
  assert.deepEqual(g.keywords, ["투자정보없음"]);
  assert.deepEqual(g.bull, []); assert.deepEqual(g.bear, []);
  assert.equal(g.key_event, "없음"); assert.equal(g.summary, "투자 정보 없음."); assert.equal(g.noise_ratio, 1); assert.equal(g.tone, "neutral");
  assert.equal(applyGuards({}, 0).noInfo, true, "글 0개도 분기");
});

test("가드 — 감정 합 계산·키워드 금지어/중복/종목명·key_event 채움·포인트 상한", () => {
  const raw = {
    sentiment: { positive: 31, negative: 31 },
    noise_ratio: 0.25, tone: "hope", summary: "민심 팽팽.",
    keywords: ["삼성전자", "산타랠리", "손절", "배당락", "배당락일", "외국인", "6500원", "자사주"],
    catalysts: [{ idx: 3, event: "28일 결산배당 6500원", type: "plan" }, { idx: 9, event: "병합하자는 농담", type: "rumor" }],
    key_event: "없음",
    bull: Array.from({ length: 5 }, (_, i) => ({ point: `p${i}`, posts: [{ idx: 1 }, { idx: 2 }] })),
    bear: [{ point: "", posts: [] }, { point: "ok", posts: [{ idx: 3 }, { idx: 4 }, { idx: 5 }, { idx: 6 }] }],
  };
  const g = applyGuards(raw, 100, { name: "삼성전자" });
  assert.deepEqual(g.sentiment, { positive: 31, negative: 31, neutral: 38 });
  assert.deepEqual(g.keywords, ["배당락", "외국인", "자사주"], "종목명·금지어·숫자 조각(6500원)·한 사실 쪼개기(배당락일⊂배당락) 제거 후 앞 3개");
  assert.equal(g.key_event, "28일 결산배당 6500원", "event/plan 촉매가 있으면 '없음' 금지 — rumor 는 안 쓴다");
  assert.equal(g.bull.length, 3, "포인트는 사이드당 상한 3");
  assert.deepEqual(g.bear, [{ point: "ok", posts: [{ idx: 3 }, { idx: 4 }, { idx: 5 }] }], "빈 포인트 제거·인용 상한 3");
  assert.equal(g.tone, "neutral");
  assert.equal(g.noInfo, false);
  assert.deepEqual(cleanKeywords(["배당락", "배당락일", "외국인", "자사주", "6500원"], "삼성전자"), ["배당락", "외국인", "자사주"], "포함관계 중복(배당락일⊂배당락) 제거 후 상한 3");
  assert.deepEqual(cleanKeywords(["713", "100%", "로스컷", "데이장", "거래정지", "병합"], "X"), ["거래정지", "병합"], "가격·비율 조각과 매매 용어(로스컷·데이장)는 제외(2026-12-29 실측 새어나온 것)");
  assert.deepEqual(cleanKeywords([], "X"), ["투자정보없음"]);
});

test("입력 포맷·파싱·코드·날짜", () => {
  assert.equal(formatPosts([{ id: "1", title: "배당금 11배", text: "주는거 언제\n사야", like: 4 }, { id: "2", title: "", text: "힘을내요 삼성", like: 0 }]),
    "[1](공감 4) 배당금 11배 주는거 언제\n사야\n[2](공감 0) 힘을내요 삼성");
  assert.deepEqual(parseJsonObject("```json\n{\"a\":1}\n```"), { a: 1 });
  assert.deepEqual(parseJsonObject('설명 {"sentiment":{"positive":1}} 끝'), { sentiment: { positive: 1 } });
  assert.throws(() => parseJsonObject("no json"), /JSON 객체 없음/);
  assert.equal(stockCode6("A005930"), "005930"); assert.equal(stockCode6("US19990122001"), "US19990122001"); assert.equal(stockCode6(undefined), "");
  assert.equal(kstDate(new Date("2026-12-28T15:30:00Z")), "2026-12-29", "KST 자정 넘김");
});

test("프롬프트 — 자리표시자 3종과 출력 키 계약 유지", async () => {
  const t = await fs.readFile(PROMPT_PATH, "utf8");
  for (const ph of ["{name}", "{n}", "{posts}"]) assert.ok(t.includes(ph), ph);
  for (const k of ["noise_idx", "noise_ratio", "sentiment", "catalysts", "summary", "keywords", "bull", "bear", "key_event"]) assert.ok(t.includes(`"${k}"`), k);
  assert.ok(Buffer.byteLength(t) < 5000, "튜닝 최종안(3.6KB) — 길이가 늘면 소형 모델 준수율 붕괴(연구 v4·v7)");
});

test("블록 직렬화 — 수집 실패·빈 목록·noInfo 축약", () => {
  assert.equal(serializeCommunityBlock([]), "", "레지스트리 계약: 빈 데이터 → 빈 블록");
  assert.equal(serializeCommunityBlock([{ unavailable: "수집 실패 — HTTP 502" }]), "(커뮤니티 소스 수집 실패 — HTTP 502)");
  const s = serializeCommunityBlock([{ code: "A038500", name: "삼표시멘트", hotRank: 4, n: 0, noInfo: true, sentiment: { positive: 0, negative: 0, neutral: 0 }, tone: "neutral", keywords: [], summary: "", bull: [], bear: [], key_event: "없음" }]);
  assert.match(s, /\[1\] 삼표시멘트\(038500\) · 핫 4위 · 게시글 없음 — 민심 요약 없음/);
  assert.deepEqual(cleanKeywords(["4만원", "3만원", "상한가"], "X"), ["상한가"], "만원 단위 가격 조각도 제외");
  assert.deepEqual(cleanKeywords(["4만원", "3만원", "상한가"], "X"), ["상한가"], "만원 단위 가격 조각도 제외");
});
