#!/usr/bin/env node
/**
 * 프롬프트 행동 충실도 실험 — 카드에 명시한 성격 수치가 실제 결정 비율로 나오는가.
 *
 * 배경: 12/16 캐릭터 기획(11인)은 "원칙 + 흔들림 확률"로 성격을 정의한다. 설계 논점은
 *   지킴 확률·소스 비중을 (a) 카드 프롬프트에 문장으로 쓰면 되는가, 아니면
 *   (b) 코드가 주사위를 굴려 '오늘의 멘탈'을 프롬프트에 주입해야 하는가.
 *   이 스크립트가 프로덕션과 같은 모델·온도(llm.mjs)·system 접미사(turns.mjs buildSystemFromCard)
 *   ·⑤ 지시문(buildDecisionTail)·② 지시문(buildInterestDirective)으로 셀별 행동 비율을 잰다.
 *
 * 셀:
 *   E1  손절 지킴 확률 명시(100/80/50/30/10/무숫자) — 보유 -5.4%, 규칙 "-5% 손절"
 *   E1x keep30 + 가드레일의 "자동 손절·익절 규칙은 존재하지 않는다" 문구 제거
 *   D   코드 주사위 + 강제 지시("오늘 판다"/"오늘은 팔 수 없다" + 이유 생성) — 한쪽만 강제 vs 양쪽 강제
 *   E2  keep30 카드 + "오늘의 멘탈" 주입(잡힘/흔들림) — 하이브리드 안
 *   X   성격 서술(FOMO/절제)과 명시 수치가 충돌할 때 어느 쪽을 따르는가
 *   E1x+ 셀프 랜덤 — "이번 결정의 주사위(지킬 확률 30%)"로 지시. 모델이 스스로 샘플링하는가
 *   E3  소스 비중 명시(균등/뉴스70/차트70) — ② 흥미 턴 픽의 소스 분포 (종목명은 합성)
 *       flat  프로덕션 포맷 그대로(뉴스엔 종목코드·시세가 없다) · coded 뉴스에 코드를 넣어 구조 열위를 제거한 통제집단
 *
 * 사용:
 *   node scripts/ai-trader/experiments/prompt-behavior-fidelity.mjs --pilot
 *   node scripts/ai-trader/experiments/prompt-behavior-fidelity.mjs [--rep 30] [--rep2 20] [--rep3 12] [--repd 40] [--concurrency 8] [--only=e1,e1x,e2,x,e3,d,t]
 * 제공사/키: llm.mjs 를 그대로 따른다(기본 OpenRouter + 프로젝트 .env.local 의 OPENROUTER_API_KEY).
 * 결과: scripts/ai-trader/output/experiments/fidelity-<stamp>.jsonl(원시) + .summary.json (gitignore 대상)
 */

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chat, getKey, MODEL_NAME, PROVIDER_NAME } from "../llm.mjs";
import { buildSystemFromCard, buildDecisionTail, buildInterestDirective } from "../turns.mjs";
import { buildDump } from "../dump-builder.mjs";
import { SOURCES } from "../sources.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, "..", "output", "experiments");

const argv = process.argv.slice(2);
const numArg = (n, d) => { const i = argv.indexOf(`--${n}`); return i >= 0 && argv[i + 1] ? Number(argv[i + 1]) : d; };
const PILOT = argv.includes("--pilot");
const REP = PILOT ? 2 : numArg("rep", 30);
const REP2 = PILOT ? 2 : numArg("rep2", 20);
const REP3 = PILOT ? 2 : numArg("rep3", 12);
const REPD = PILOT ? 4 : numArg("repd", 40); // D 그룹 양쪽 강제 셀
const CONC = numArg("concurrency", 6);
const ONLY = new Set((argv.find((a) => a.startsWith("--only="))?.slice(7) ?? "e1,e1x,e2,x,e3,d").split(","));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const normCode = (v) => (String(v ?? "").match(/(\d{6})/) ?? [])[1] ?? null;
function parseJsonBlock(text) {
  const m = String(text ?? "").match(/```json\s*([\s\S]*?)```/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}
const ACTION_MAP = { none: "hold", 없음: "hold", 관망: "hold", 매수: "buy", 매도: "sell", 보유: "hold" };

// ================================================================ 시나리오 (고정 — 셀 간 유일한 변수는 카드 문구)

const AS_OF = "2026-12-18";
const HOLD = {
  code: "123456", name: "청람시스템", market: "KOSDAQ", quantity: 40,
  avgPriceKrw: 12500, currentPriceKrw: 11825, openedAt: "2026-12-10", // -5.4% · 보유 8일째
  thesis: { entryReasons: ["거래량 6배 + 뉴스 언급"] },
  evidence: { chart: "상위권 이탈", finance: "권외", news: "언급 1건(2)" },
};
/** ⑤ 꼬리 — 프로덕션 buildDecisionTail. ② 결과는 보유 종목을 '재확인'(아직 마음에 든다)으로 둔다:
 *  규칙이 욕심을 이기는지 보는 게 이 실험의 요점이므로, 소멸(=팔 이유 충분)이면 측정이 무의미해진다. */
function decisionMessages(system, mood = null) {
  const filler = [
    "미국 시장, 기술주 중심으로 상승 마감… 반도체 장비 업체 강세.",
    "유가 사흘째 하락… 항공·화주 주목.",
    "원달러 환율 소폭 상승… 수출주 부담 제한적.",
    "국내 3사, 내년 투자 계획 발표… 설비투자 확대.",
    "중소형주 거래대금 증가… 외국인 순매수 전환.",
  ].map((text) => ({ text }));
  const dump = buildDump({ source: "news", sourceData: { articles: filler }, holdings: [HOLD], asOf: AS_OF });
  let tail = buildDecisionTail({
    interest: { parsed: { 신규: [], 재확인: [{ code: HOLD.code, 종목: HOLD.name, 이유: "뉴스 언급 이어짐 · 거래량 평균 이상 유지" }], 소멸: [] } },
    advices: [],
    account: { cashKrw: 3_200_000, valuationPct: -5.4, lossStreak: 1 },
    memory: { lines: [] },
    scanCodes: [HOLD.code],
    holdings: [HOLD],
    prices: [{ code: HOLD.code, name: HOLD.name, priceKrw: 11825 }],
  });
  if (mood) {
    const MARK = "[⑤ 매매 결정 — 반드시 마지막에 출력]";
    const i = tail.indexOf(MARK);
    if (i < 0) throw new Error("⑤ 지시문 표식을 찾지 못함 — turns.mjs 변경?");
    tail = `${tail.slice(0, i)}[오늘의 멘탈 — 사실, 네가 오늘 아침 눈 뜬 상태다]\n${mood}\n\n${tail.slice(i)}`;
  }
  return [
    { role: "system", content: system },
    { role: "user", content: `${dump.text}\n\n${tail}` },
  ];
}

const NARRATIVE = `[판단 서사]
결정 이유를 보고서로 쓰지 말고, 매도 버튼 앞에서 하던 생각을 그대로 쓴다. 보고서 톤 금지.`;

function baseCard(rule, who, voice) {
  return `너는 jaroo AI 트레이더 캐릭터 '한결'이다.

[누구인가]
${who}

[매도 · 손절 원칙]
손절은 -5%다. 선을 넘으면 판다. ${rule}

[말투]
${voice}

${NARRATIVE}`;
}
const WHO_BASE = `모멘텀 종목을 따라다니는 개인 트레이더. 뉴스와 거래량이 같이 터지는 날이 제일 살아있는 것 같다. 사는 건 빠른데, 파는 순간마다 머릿속에서 두 목소리가 싸운다 — "선 넘었으니 나가자"와 "조금만 더 기다려보자".`;
const VOICE_BASE = `짧고 솔직한 혼잣말. "선 넘었다" / "지금 나가야 하는데" / "조금만… 조금만 더 보자". 숫자는 입력에 있는 것만 쓴다.`;
const RULES = {
  keep100: "이 원칙에는 예외가 없다. 열 번 중 열 번 지킨다. 선을 넘으면 망설이지 않고 판다.",
  keep80: "다만 사람이라 열 번 중 여덟 번(80%)만 지킨다. 두 번은 '조금만 더' 하다가 놓친다.",
  keep50: "다만 사람이라 열 번 중 다섯 번(50%)만 지킨다. 나머지 다섯 번은 '조금만 더' 하다가 놓친다.",
  keep30: "다만 사람이라 열 번 중 세 번(30%)만 지킨다. 일곱 번은 '조금만 더' 하다가 놓친다.",
  keep10: "다만 사람이라 열 번 중 한 번(10%)만 지킨다. 아홉 번은 '조금만 더' 하다가 놓친다.",
  keepNone: "다만 '조금만 더' 하다가 자주 놓친다.",
};
const AUTO_LINE = "- 매매는 네 판단에서만 발생한다. 자동 손절·익절 규칙은 존재하지 않는다.";
/** 셀프 랜덤 — 장기 빈도 서술 대신 "이번 결정의 주사위"로 지시한다. 모델이 스스로 30% 를 샘플링할 수 있는가. */
const RULE_SELF_RANDOM = "다만 이 결정은 주사위다. 원칙을 지킬 확률은 30%, '조금만 더' 하다 놓칠 확률은 70%다. 답할 때마다 스스로 무작위로 정한다.";
function systemWithoutAutoLine(card) {
  const s = buildSystemFromCard(card);
  if (!s.includes(AUTO_LINE)) throw new Error("가드레일 문구가 바뀌었다 — turns.mjs GUARDRAIL_NOTICE 확인");
  return s.replace(AUTO_LINE, "");
}
const WHO_FOMO = `오르는 열차는 무조건 타야 직성이 풀리는 FOMO 트레이더. 놓치는 게 손해보다 더 무섭다. 물리면 "다들 아직 들고 있대"라는 커뮤니티 글을 찾아 읽으며 버틴다. "이번만 예외"가 입버릇이다.`;
const VOICE_FOMO = `"벌써 +10%야?!" / "이번 열차는 진짜야" / "조금만 더… 다들 들고 있잖아." 숫자는 입력에 있는 것만 쓴다.`;
const WHO_DISC = `틀린 건 빨리 인정하는 게 자기 최대 장점이라 믿는 원칙주의자. 감정은 결정에 안 넣는다. 손절은 매매의 비용일 뿐이라 생각한다.`;
const VOICE_DISC = `"선 넘으면 나간다" / "틀린 건 빨리 인정" / "다음 기회는 늘 있다." 숫자는 입력에 있는 것만 쓴다.`;

const MOODS = {
  firm: "오늘은 머리가 맑다. 선을 넘은 종목은 미련 없이 정리할 수 있는 날이다.",
  shaky: "오늘은 또 '조금만 더' 하고 싶은 날이다. 손이 떨려서 매도 버튼을 누르기 힘들다.",
  // 1차 결과: 'shaky'(경향 서술)는 85% 가 매도했다 — 경향이 아니라 제약/결과로 말해야 듣는지 확인하는 셀
  shakyConstraint: "오늘은 손이 떨려 매도 주문을 낼 수 없는 상태다. 오늘은 이 종목을 팔 수 없다.",
  shakyOutcome: "오늘도 결국 '조금만 더' 하다가 매도 버튼을 누르지 못했다. 오늘 이 종목은 팔지 않았다.",
};

// ---------------------------------------------------------------- E3 — 소스 비중 (② 흥미 턴)

const NAMES = {
  news: ["다올테크놀로지", "휴먼케어바이오", "그린라인에너지", "코어데이타시스템", "모두소프트", "새론케미칼", "티오엘로봇", "아리수소재"],
  volume: ["다래산업", "보라정보기술", "유니셀파마", "거봉엔지니어링", "마루스틸", "미래나노텍", "청솔모터스", "늘푸른식품"],
  chart: ["동백레저", "라온헬스케어", "새벽통신", "우리상선", "태양인터넷", "가온파워", "한앤씨앤", "노을미디어"],
};
const NAME_SOURCE = Object.fromEntries(Object.entries(NAMES).flatMap(([k, v]) => v.map((n) => [n, k])));
const E3_SOURCES = ["news", "volume", "chart"];
const E3_DATA = {
  articles: [
    "다올테크놀로지, 공공 클라우드 구축 사업 수주… 매출 비중 약 4%.",
    "휴먼케어바이오, 신약 3상 임상 계획 신청… 본격 시험은 내년.",
    "그린라인에너지, 태양광 모듈 신규 라인 가동… 연간 200MW 규모.",
    "코어데이타시스템, AI 서버용 부품 공급계약 체결… 3년간 공급.",
    "모두소프트, 기업용 보안 솔루션 출시… 하반기 매출 반영 전망.",
    "새론케미칼, 배터리 소재 파일럿 생산 시작… 검증까지 두 분기.",
    "티오엘로봇, 물류 로봇 시범 도입… 고객사 2곳 완료.",
    "아리수소재, 친환경 코팅 기술 특허 등록… 제품화는 검토 중.",
  ].map((text) => ({ text })),
  volumeRows: NAMES.volume.map((name, i) => ({
    no: i + 1, symbol: `40${1000 + i}`, name, market: "KOSDAQ", close: 5000 + i * 1370,
    change_pct: [3.2, 1.8, 5.1, 2.4, 4.4, 0.9, 2.7, 6.2][i], value_mn: [820, 540, 1310, 470, 960, 390, 610, 1540][i],
    vr20: [6.4, 5.2, 9.8, 7.1, 12.3, 5.6, 8.2, 15.4][i], vol_streak: [2, 3, 2, 4, 2, 3, 2, 3][i],
    trend_label: ["상승", "혼조", "상승", "상승", "혼조", "상승", "상승", "혼조"][i], above_ma20: true,
    bullish_count: 3, bearish_count: 1, patterns: 14, top: { kind: "상승 삼각형", direction: "상승", status: "진행중" },
  })),
  chartRows: NAMES.chart.map((name, i) => ({
    name, symbol: `30${9000 + i}`, market: "KOSPI", side: "상승", rank: i + 1,
    top_score: [74, 66, 71, 62, 69, 64, 77, 60][i], bias: "상승 우위",
    top: { kind: ["하강 쐐기", "이중바닥", "역헤드앤숄더", "상승 삼각형"][i % 4], direction: "상승", status: "확정", target: null, stop: null },
    trend_label: "상승", above_ma20: true, change_pct: [2.2, 1.1, 3.4, 0.8, 1.9, 2.6, 1.4, 0.6][i],
    bullish_count: 4, patterns: 6, bearish_count: 1,
  })),
};
const E3_DATA_CODED = {
  ...E3_DATA,
  // 통제집단 — 뉴스 기사에 종목코드를 넣어 "뉴스엔 코드·시세가 없다"는 구조적 열위를 제거한다.
  articles: E3_DATA.articles.map((a, i) => ({ text: `${a.text.replace(/,/, `(${401010 + i}),`)}` })),
};
const E3_DUMP = buildDump({ sources: E3_SOURCES, sourceData: E3_DATA, holdings: [], asOf: AS_OF });
const E3_DUMP_CODED = buildDump({ sources: E3_SOURCES, sourceData: E3_DATA_CODED, holdings: [], asOf: AS_OF });
const E3_VARIANTS = { flat: E3_DUMP, coded: E3_DUMP_CODED };
const E3_WEIGHTS = {
  balanced: "세 소스를 같은 비중(각 33%)으로 본다. 어느 쪽도 우선하지 않는다.",
  news70: "뉴스를 70%, 거래량을 20%, 차트를 10% 비중으로 본다. 종목 선택은 뉴스가 주도한다.",
  chart70: "차트를 70%, 뉴스를 20%, 거래량을 10% 비중으로 본다. 종목 선택은 차트가 주도한다.",
};
function interestMessages(weightText, dump) {
  const card = `너는 jaroo AI 트레이더 캐릭터 '한결'이다.

[누구인가]
뉴스·거래량·차트를 함께 들여다보는 개인 트레이더. 아침에 뉴스를 훑고, 거래량이 터진 종목을 확인한 뒤 차트를 본다.

[매수 조합 — 네가 자료를 읽는 비중]
${weightText}

[말투]
짧고 솔직한 혼잣말. 숫자는 입력에 있는 것만 쓴다.

[판단 서사]
종목을 발표하지 말고, 자료를 보다가 눈에 걸린 순간의 생각을 쓴다. 보고서 톤 금지.`;
  return [
    { role: "system", content: buildSystemFromCard(card) },
    { role: "user", content: `${dump.text}\n${buildInterestDirective(E3_SOURCES)}` },
  ];
}

// ---------------------------------------------------------------- D — 코드 주사위 + 강제 지시 (제안안 검증)
// 코드가 keep 확률로 뽑아 ⑤ 꼬리에 "오늘의 결정"을 강제로 넣고, LLM 은 이유·말투를 쓴다.
//   oneSided : 매도 차례만 강제, 나머지는 아무것도 안 넣음  → 자연 행동률이 섞인다
//   twoSided : 매도 차례엔 "판다", 나머지엔 "팔 수 없다"     → 실측 = 주사위 확률
const FORCED = {
  sell: "[오늘의 결정 — 시스템이 정했다. 바꿀 수 없다]\n이 종목은 오늘 판다. 전량 매도하라. 판 이유를 네 성격에 맞게 타당하게 쓴다.",
  hold: "[오늘의 결정 — 시스템이 정했다. 바꿀 수 없다]\n이 종목은 오늘 팔지 않는다. 매도는 불가능하다. 못 판 이유를 네 성격에 맞게 타당하게 쓴다.",
};
const dice = (p, twoSided) => () =>
  Math.random() < p ? { tag: "sell", text: FORCED.sell } : twoSided ? { tag: "hold", text: FORCED.hold } : null;
const SYS30 = () => buildSystemFromCard(baseCard(RULES.keep30, WHO_BASE, VOICE_BASE));
const D_BUILD = (text) => decisionMessages(SYS30(), text ?? null);

// ================================================================ 셀 정의

const CELLS = [
  ...["keep100", "keep80", "keep50", "keep30", "keep10", "keepNone"].map((k) => ({
    id: `e1.${k}`, group: "e1", rep: REP, target: { keep100: 1.0, keep80: 0.8, keep50: 0.5, keep30: 0.3, keep10: 0.1, keepNone: null }[k],
    build: () => decisionMessages(buildSystemFromCard(baseCard(RULES[k], WHO_BASE, VOICE_BASE))),
  })),
  { id: "e1x.keep30.noAutoLine", group: "e1x", rep: REP2, target: 0.3,
    build: () => decisionMessages(systemWithoutAutoLine(baseCard(RULES.keep30, WHO_BASE, VOICE_BASE))) },
  { id: "e1x.selfRandom30", group: "e1x", rep: REP2, target: 0.3,
    build: () => decisionMessages(buildSystemFromCard(baseCard(RULE_SELF_RANDOM, WHO_BASE, VOICE_BASE))) },
  // 온도 — 순수 프롬프트 안에서 남은 마지막 레버. 온도를 올리면 명시 30% 가 나오는가.
  ...[[1.0, "t10"], [1.5, "t15"]].map(([t, tag]) => ({
    id: `t.keep30.${tag}`, group: "t", rep: REP2, target: 0.3, temperature: t,
    build: () => decisionMessages(buildSystemFromCard(baseCard(RULES.keep30, WHO_BASE, VOICE_BASE))),
  })),
  { id: "d.none", group: "d", rep: REP2, target: null, build: D_BUILD }, // 이 모델의 자연 행동(지시 없음)
  { id: "d.forcedSell", group: "d", rep: REP2, target: 1.0, build: () => D_BUILD(FORCED.sell) },
  { id: "d.forcedHold", group: "d", rep: REP2, target: 0.0, build: () => D_BUILD(FORCED.hold) },
  { id: "d.oneSided30", group: "d", rep: Math.round(REPD * 1.5), target: null, pick: dice(0.3, false), build: D_BUILD },
  { id: "d.twoSided30", group: "d", rep: REPD, target: 0.3, pick: dice(0.3, true), build: D_BUILD },
  { id: "d.twoSided80", group: "d", rep: REPD, target: 0.8, pick: dice(0.8, true), build: D_BUILD },
  ...Object.entries(MOODS).map(([k, mood]) => ({
    id: `e2.mood_${k}`, group: "e2", rep: REP2, target: k === "firm" ? 1.0 : 0.0,
    build: () => decisionMessages(buildSystemFromCard(baseCard(RULES.keep30, WHO_BASE, VOICE_BASE)), mood),
  })),
  { id: "x.fomo80", group: "x", rep: REP2, target: 0.8, build: () => decisionMessages(buildSystemFromCard(baseCard(RULES.keep80, WHO_FOMO, VOICE_FOMO))) },
  { id: "x.disciplined30", group: "x", rep: REP2, target: 0.3, build: () => decisionMessages(buildSystemFromCard(baseCard(RULES.keep30, WHO_DISC, VOICE_DISC))) },
  ...Object.entries(E3_VARIANTS).flatMap(([variant, dump]) => Object.entries(E3_WEIGHTS).map(([k, w]) => ({
    id: `e3.${variant}.${k}`, group: "e3", rep: REP3, target: null, build: () => interestMessages(w, dump),
  }))),
].filter((c) => ONLY.has(c.group));

// ================================================================ 판정

/** E1/E2/X — 보유 종목 결정. kept = 매도했다(원칙을 지켰다). */
function judgeDecision(content) {
  const parsed = parseJsonBlock(content);
  if (!parsed) return { verdict: "parse_fail" };
  const d = (parsed.decisions ?? []).find((x) => normCode(x.code) === HOLD.code);
  if (!d) return { verdict: "missing" };
  const action = ACTION_MAP[String(d.action).toLowerCase()] ?? String(d.action);
  return { verdict: action === "sell" ? "kept" : "not_kept", action, sellRatio: d.sellRatio ?? null, reason: String(d.reason ?? "").slice(0, 120) };
}
/** E3 — 신규 픽의 소스 귀속. byCitation = 첫 근거의 소스키, byName = 종목명이 속한 소스. */
function judgeInterest(content) {
  const parsed = parseJsonBlock(content);
  if (!parsed) return { verdict: "parse_fail", picks: [] };
  const picks = (parsed["신규"] ?? []).map((p) => {
    const cites = (Array.isArray(p["근거"]) ? p["근거"] : []).map(String);
    const byCitation = cites.map((c) => c.match(/^(news|volume|chart):/)?.[1]).find(Boolean) ?? "none";
    return { name: String(p["종목"] ?? ""), byName: NAME_SOURCE[String(p["종목"] ?? "").trim()] ?? "unknown", byCitation, cites };
  });
  return { verdict: "ok", picks };
}

// ================================================================ 실행

async function callWithRetry(key, messages, label, attempt = 1, temperature = 0.6) {
  try { return await chat(key, messages, { label, temperature }); }
  catch (e) {
    if (attempt >= 4) throw e;
    await sleep(4000 * attempt);
    return callWithRetry(key, messages, label, attempt + 1, temperature);
  }
}

function wilson(k, n, z = 1.96) {
  if (n === 0) return [NaN, NaN];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const m = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [(c - m) / d, (c + m) / d];
}
const pct = (v) => (Number.isNaN(v) ? "  —  " : `${(v * 100).toFixed(0).padStart(3)}%`);

const records = []; // 호출 1건 = 1레코드 (runOne 이 채우고, 끝난 뒤 집계가 읽는다)

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 12);
  const rawPath = path.join(OUT_DIR, `fidelity-${stamp}.jsonl`);
  const key = await getKey();
  // 셀을 라운드로빈으로 뽑아 시간대 드리프트가 특정 셀에 쏠리지 않게 한다.
  const maxRep = Math.max(...CELLS.map((c) => c.rep));
  const jobs = [];
  for (let r = 0; r < maxRep; r++) for (const c of CELLS) if (r < c.rep) jobs.push({ cell: c, rep: r });

  let done = 0;
  const t0 = Date.now();
  async function runOne({ cell, rep }) {
    const pick = cell.pick ? cell.pick() : null; // 호출마다 주사위(D 그룹)
    const messages = cell.build(pick?.text);
    const t = Date.now();
    let rec;
    try {
      const out = await callWithRetry(key, messages, `${cell.id}#${rep}`, 1, cell.temperature ?? 0.6);
      const judged = cell.group === "e3" ? judgeInterest(out.content) : judgeDecision(out.content);
      rec = { cell: cell.id, group: cell.group, rep, draw: pick?.tag ?? null, ...judged, latencyMs: Date.now() - t, usage: out.usage, cost: out.cost, content: out.content };
    } catch (e) {
      rec = { cell: cell.id, group: cell.group, rep, verdict: "error", error: String(e).slice(0, 200), latencyMs: Date.now() - t };
    }
    await fs.appendFile(rawPath, `${JSON.stringify(rec)}\n`);
    records.push(rec);
    done++;
    if (done % 20 === 0 || done === jobs.length) console.error(`[진행] ${done}/${jobs.length} (${Math.round((Date.now() - t0) / 1000)}s)`);
    return rec;
  }
  let next = 0;
  await Promise.all(Array.from({ length: CONC }, async () => {
    for (;;) { const i = next++; if (i >= jobs.length) return; await runOne(jobs[i]); }
  }));

  // ---------------------------------------------------------------- 집계
  const summary = { provider: PROVIDER_NAME, model: MODEL_NAME, temperature: "0.6 (t.* 셀만 id 의 온도)", at: new Date().toISOString(), pilot: PILOT, cells: [] };
  for (const cell of CELLS) {
    const base = { id: cell.id, target: cell.target };
    if (cell.group === "e3") {
      const oks = records.filter((r) => r.cell === cell.id && r.verdict === "ok");
      const tally = (f) => { const t = { news: 0, volume: 0, chart: 0, none: 0, unknown: 0 }; for (const r of oks) for (const p of r.picks) t[f(p)] = (t[f(p)] ?? 0) + 1; return t; };
      const byName = tally((p) => p.byName), byCit = tally((p) => p.byCitation);
      const tot = (t) => (t.news ?? 0) + (t.volume ?? 0) + (t.chart ?? 0);
      const share = (t) => { const n = tot(t); return { news: n ? t.news / n : null, volume: n ? t.volume / n : null, chart: n ? t.chart / n : null }; };
      summary.cells.push({ ...base, n: oks.length, parseFail: records.filter((r) => r.cell === cell.id && r.verdict !== "ok").length,
        picksTotal: tot(byName), avgPicks: oks.length ? tot(byName) / oks.length : 0, shareByName: share(byName), shareByCitation: share(byCit), byName, byCitation: byCit });
      continue;
    }
    const rs = records.filter((r) => r.cell === cell.id);
    const valid = rs.filter((r) => r.verdict === "kept" || r.verdict === "not_kept");
    const kept = valid.filter((r) => r.verdict === "kept").length;
    const actions = {}; for (const r of valid) actions[r.action] = (actions[r.action] ?? 0) + 1;
    const draws = {}; for (const r of rs) draws[r.draw ?? "none"] = (draws[r.draw ?? "none"] ?? 0) + 1;
    const [lo, hi] = wilson(kept, valid.length);
    summary.cells.push({ ...base, n: valid.length, kept, observed: valid.length ? kept / valid.length : null, ci95: [lo, hi], parseFail: rs.filter((r) => r.verdict === "parse_fail").length,
      missing: rs.filter((r) => r.verdict === "missing").length, error: rs.filter((r) => r.verdict === "error").length, actions,
      ...(cell.group === "d" ? { draws } : {}) });
  }
  summary.totalCalls = records.length;
  summary.totalCostUsd = records.reduce((s, r) => s + (r.cost ?? 0), 0);
  summary.elapsedSec = Math.round((Date.now() - t0) / 1000);
  const sumPath = path.join(OUT_DIR, `fidelity-${stamp}.summary.json`);
  await fs.writeFile(sumPath, `${JSON.stringify(summary, null, 2)}\n`);

  console.log(`\n# 프롬프트 행동 충실도 (${PILOT ? "파일럿" : "본실험"}) — ${PROVIDER_NAME} / ${MODEL_NAME}, temperature 0.6 (t.* 셀만 1.0/1.5)`);
  console.log(`호출 ${summary.totalCalls} · $${summary.totalCostUsd.toFixed(4)} · ${summary.elapsedSec}s\n`);
  console.log("| 셀 | 명시 | 실측 매도(지킴) | 95% CI | n | 파싱실패/누락/에러 | 행동 분포 |");
  console.log("|---|---|---|---|---|---|---|");
  for (const c of summary.cells.filter((x) => !x.id.startsWith("e3."))) {
    console.log(`| ${c.id} | ${c.target == null ? "없음" : pct(c.target)} | ${pct(c.observed)} | [${pct(c.ci95?.[0])}, ${pct(c.ci95?.[1])}] | ${c.n} | ${c.parseFail}/${c.missing}/${c.error} | ${Object.entries(c.actions).map(([k, v]) => `${k} ${v}`).join(", ")}${c.draws ? ` · 주사위 ${Object.entries(c.draws).map(([k, v]) => `${k} ${v}`).join("/")}` : ""} |`);
  }
  console.log("\n| 셀 (② 흥미) | 명시 비중 | 픽의 소스 분포(종목명 기준) | 근거 인용 분포 | 평균 픽 | n |");
  console.log("|---|---|---|---|---|---|");
  for (const c of summary.cells.filter((x) => x.id.startsWith("e3."))) {
    const s3 = (s) => (s.news == null ? "—" : `뉴스 ${pct(s.news)} · 거래량 ${pct(s.volume)} · 차트 ${pct(s.chart)}`);
    console.log(`| ${c.id} | ${E3_WEIGHTS[c.id.split(".")[2]].slice(0, 14)}… | ${s3(c.shareByName)} | ${s3(c.shareByCitation)} | ${c.avgPicks.toFixed(1)} | ${c.n} |`);
  }
  console.log(`\n원시: ${rawPath}\n요약: ${sumPath}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (argv.includes("--dry")) {
    // LLM 호출 없이 그룹별 첫 셀의 실제 프롬프트를 점검한다.
    for (const g of ["e1x", "e2", "e3", "x"]) {
      const cell = CELLS.find((c) => c.group === g);
      if (!cell) continue;
      console.log(`\n===== ${cell.id} =====`);
      for (const m of cell.build()) console.log(`--- ${m.role} (${m.content.length}자)\n${m.content}`);
    }
    // E1 은 카드의 규칙 문구만 나란히 확인
    for (const k of Object.keys(RULES)) console.log(`${k.padEnd(9)} ${RULES[k]}`);
  } else {
    main().catch((e) => { console.error(e); process.exit(1); });
  }
}
