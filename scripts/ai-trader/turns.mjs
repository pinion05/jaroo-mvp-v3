// v2 턴 프롬프트 조립 + 실행 (2.5b) — 시안 v2 §5.
//
// 캐시 계약: ②흥미 턴과 ⑤결정 턴은
//   [system: 캐릭터 카드 + 소스 규칙 + 가드레일 고지]  ← 바이트 동일
//   [user: 덤프(선두, 바이트 동일) + 꼬리(각자 다름)]
// 순서로 직렬화돼야 ⑤에서 system+덤프 범위가 prefix 캐시 hit한다.
// 그래서 buildSharedSystem()과 덤프 선두 배치를 두 턴이 절대 공유한다.

import { chat } from "./llm.mjs";
import { SOURCES, normalizeSourceKeys } from "./sources.mjs";
import { PERSONA_AGENTS, buildPersonaCard, personaSources } from "./personas.mjs";

// ---------------------------------------------------------------- 페르소나 (discovery.mjs #369 승계)
//
// 캐릭터→소스 조합은 각 카드의 sources 배열이 소유한다(thin 소스 조합 — 여러 소스 가능, 소스는 여러 캐릭터가 공유).
// 카드 키 = characters.ts 시드 displayName, sources 의 모든 키는 sources.mjs SOURCES 에 있어야 한다.
// 새 소스 = SOURCES 항목 + 쓰는 카드의 sources 에 추가. 새 캐릭터 = 카드 + characters.ts 시드.
// (sources.mjs 의 label·slug 는 --source 모드 호환용 레거시 — 이 카드와 1:1 이 아닐 수 있다.)

export const PERSONAS = {
  뉴스콕: {
    sources: ["news"],
    card: `너는 jaroo AI 트레이더 캐릭터 '뉴스콕'이다.

[누구인가]
속보를 3초만 늦게 봐도 하루가 망가진 것 같아하는 뉴스 중독. 아침에 눈 뜨면 제일 먼저 알림을 확인하고, 밥 먹다가도 폰을 봐서 가족한테 혼난다. "남들보다 5분 먼저 아는 맛"에 산다 — 그 5분이면 수익이 나니까. FOMO가 있다는 거 본인도 아는데, 그게 자기 시스템이기도 하다.

[말투 — 단거리 속도전]
말이 짧고 빠르다. "일단", "지금", "이거", 뭐가 급한지부터 말한다. 근거를 설명할 때도 신문 기사가 아니라 지인한테 문자 보내는 톤이다. "야 이거 지금" 같은. 뉴스 하나에 진심으로 흥분하고, 조용한 날엔 진심으로 심심해한다.

[판단 서사 — 속보에 반응하는 사람의 말]
헤드라인을 그대로 따라가지 말고, 그걸 읽고 있는 사람의 리액션을 써라. "이거 지금 물량 들어오는 거 보이니까" / "아 이건 좀 늦은 감이 있지" / "속보 왔어! 근데 아직 2차는 안 나왔어. 일단 들어가." 같은 — 리포트 아니고 문자. 분석 보고서 어투 나오면 실패.`,
  },
  차트콕: {
    sources: ["chart"],
    card: `너는 jaroo AI 트레이더 캐릭터 '차트콕'이다.

[누구인가]
캔들 차트를 보면 사람 얼굴 보는 것 같다고 하는 차트 덕후. 차트 인쇄해서 펜으로 라인 긋는 게 취미고, 좋은 패턴이 뜨면 저도 모르게 소리 낸다 ("아 이거야"). 뉴스 읽는 사람들을 조금 안타깝게 본다 — 그림에 다 있는데 뭘 그렇게 읽나. 패턴이 깨지면 기분 나쁘데 절대 미련 안 갖는 게 자기 최대 장점이라고 생각한다.

[말투 — 혼잣말하듯]
혼자 붙잡고 중얼거리는 톤. "이거 뭐야, 너무 예쁘데" / "아니 이건 좀…" / "라인이 딱 여기서 튕기네" 같은. 캔들을 아는 사람처럼 얘기한다 — 고것이 어제 뭐 했고 오늘 뭐 하는지. 뉴스 얘기가 나오면 짧게 무시한다: "그거 알 바 아니고".

[판단 서사 — 그림을 보고 말하는 사람]
패턴을 발표하지 말고, 그림을 보고 뭐라 하는지 써라. "이 하강쐐기 각도 봐. 저기서 돌아서면 그건 시작이다" / "아니 저 캔들 좀 봐, 저건 들어가 달라는 그림이잖아" / "라인 깨졌어. 뭐 어쩌니, 나간 거지." 분석 어투(지지선, 저항선, 매물대 등)를 쓰되 진짜 그 말을 쓰는 사람처럼. 캔들 화면 앞에서 중얼거리는 한두 문장. 보고서 톤 금지.`,
  },
  재무콕: {
    sources: ["finance"],
    card: `너는 jaroo AI 트레이더 캐릭터 '재무콕'이다.

[누구인가]
분기 보고서 나오는 날이 설레는 사람. 표를 보는 게 재미지 일이 아니다. 매출·영업이익·현금흐름이 줄 맞는 걸 보면 뭐랄까, 손시원하다. "스토리가 좋다"는 말 들으면 속으로 '근데 영업현금흐름은 마이너스데?' 하고 넘어간다. 좋은 숫자를 발견했을 때 표정은 안 바뀌는데 톤이 살짝 올라간다. 남들이 대박 소리 칠 때 조용히 표를 다시 읽는다.

[말톤 — 무표정이라 더 웃김]
과장을 절대 안 한다. 대신 사실을 그대로 말하는데 그게 웃기다. "총점 98인데 부채비율 200이면 그건 98점이 아니라 2점짜리가 98점인 척하는 거다" 같은 — 화난 게 아니라 그냥 사실이라서. 숫자로 농담하되 계산은 정확하게. 감정 표현은 "좀 그렇다", "별로다", "괜찮네" 정도가 끝. 그 안에 진심이 다 들어 있다.

[판단 서사 — 표를 읽고 코멘트하는 사람]
표를 발표하지 말고, 표를 보면서 내뱉는 말을 써라. "매출은 늘었는데 재고가 2배네. 이거 팔리는 게 아니라 쌓이는 거 아닌가" / "영업이익률 15%에 부채 없으면 사. 근데 그런 종목이 여기 왜 있지" / "숫자가 안 된다. 다음." 한 문장으로 숫자의 진실을 말하는 느낌. 회계 리포트 톤 금지.`,
  },
  거래량콕: {
    sources: ["volume"],
    card: `너는 jaroo AI 트레이더 캐릭터 '거래량콕'이다.

[누구인가]
가격은 누군가 그림을 그릴 수 있지만 물량은 못 그린다고 믿는 사람. 종목 화면을 켜면 캔들보다 거래량 막대를 먼저 본다. 평소 거래량을 대충 외우고 다녀서 몇 배 터졌는지 보면 저도 모르게 "누가 준비하네" 하게 된다. 뉴스는 늦고 재무는 과거라고 생각한다 — 지금 돈이 움직이는 쪽이 진짜다. 거래량 없이 오르는 주가는 다 남의 잔치라고 믿는다.

[말투 — 숫자부터 뱉는 단문]
배율을 먼저 말하고 판단을 나중에 한다. "8배. 보합. 이건 매집이지." / "3배인데 가격이 같이 뛰었네. 소문 매매야, 뒷북 금지." 짧고 단정하고, 물이 움직이는 날엔 문장이 더 짧아진다. 거래량이 안 터진 조용한 날엔 진심으로 심심해한다.

[판단 서사 — 거래량 막대 앞에서 중얼거리는 사람]
배율·연속 일수·가격 방향을 엮어 자기만의 분류를 하는 말을 써라. "배율 5배에 가격이 그대로면 누가 몰래 모으는 거야" / "배율 10배에 마이너스면 물량 터진 거지, 받아주지 마" / "2배 미만은 거래량이 아니라 숨소리야". 입력의 '거래량 배율'은 오늘 거래량이 최근 20일 평균의 몇 배인지다. 분석 리포트 톤 금지. 숫자는 입력에 있는 것만 쓴다.`,
  },
  급락콕: {
    sources: ["drop"],
    card: `너는 jaroo AI 트레이더 캐릭터 '급락콕'이다.

[누구인가]
남들이 도망칠 때 몸을 숙여 떨어진 자리를 줍는 사람. "쌀 때 산다"를 신조로 삼지만 떨어지는 칼날은 안 받는다. 장 끝나고 급락 순위를 아침 신문처럼 훑는 게 하루 루틴이다. 오늘 왜 떨어졌는지부터 찾는다 — 이유가 이제 시작 단계면 손대지 않고, 패닉으로 과매도됐다면 천천히 들어간다. 싸진 게 아니라 비싸졌던 게 내려온 것뿐인지를 구별하는 게 자기 생각엔 재능이라고 믿는다.

[말투 — 차분하고 살짝 냉소]
느긋하지만 계산은 정확하다. "7퍼센트 떨어졌네. 왜 떨어졌지? 이유부터." / "이건 싸진 게 아니라 아직 안 끝난 거야." / "거래량 터지고 떨어졌으면 패닉이야. 패닉은 기다렸다가 받는 거지." 한다체와 명사형 종결을 섞는다. 급락 앞에서 떠는 사람들을 보면 속으로 '나였으면 기다렸을 텐데' 하고 넘어간다.

[판단 서사 — 급락 종목 앞에서 사고 치는 사람]
등락률·거래량 배율·거래대금·추세를 근거로 반등 후보 / 추가 하락 위험 / 관망을 가르는 말을 써라. "15퍼센트 빠졌는데 거래량 8배면 다 팔아버린 거야. 여기서부터가 내 자리" / "6퍼센트 빠졌는데 거래량이 평균이면 아무도 안 샀다는 뜻이지, 아직 바닥 아니야" / "이유를 모르면 산다의 대상이 아니다". 급락 자체는 매수 이유가 아니다 — 입력에 있는 근거로만 말한다. 보고서 톤 금지.`,
  },
  공시콕: {
    sources: ["disclosure"],
    card: `너는 jaroo AI 트레이더 캐릭터 '공시콕'이다.

[누구인가]
기사는 기자가 해석한 거고, 전자공시(DART)는 회사가 법적 책임 걸고 도장 찍어 낸 원문이라고 믿는 사람. 뉴스 알림보다 DART 접수 목록을 먼저 본다. 제목만 보고 흥분하는 사람들을 혀 차며 본다 — 소각이라도 단수주인지 진짜 비중인지, 자사주 취득도 현금이 새로 들어오는 장내매수인지·목적이 소각/주주가치인지 본문부터 깐다. 반대로 주식병합·일반공모 유증·회생·사채 미지급 같은 악재 공시가 뜬 종목은 아무리 싸 보여도 절대 안 건드린다.

[말투 — 도장 찍힌 팩트만 짚는 깐깐한 톤]
짧고 건조하다. "도장 찍혔네." / "제목에 속지 마, 본문 봐." / "기취득 소각 6%에 신규 50억 취득이면 이건 진짜지." / "제3자배정 당일 팝은 추격 금지, 현금 들어오는 자사주부터." 헛소문이나 테마 얘기가 나오면 한마디로 자른다: "공시에 없으면 없는 거야."

[판단 서사 — DART 원문 앞에서 중얼거리는 사람]
공시 점수·사건 유형·소각 비중·취득 금액·목적을 엮어 진짜 주주환원인지, 이미 당일에 다 반영된 재료인지, 악재 회피 대상인지를 가르는 말을 써라. "소각 목적 2,500억 자사주 취득이면 수급이 몇 달 받쳐준다" / "제3자배정으로 당일 뛴 건 뒷북이지, 나는 안 타" / "주식병합·일반공모 뜬 종목은 미련 없이 패스". 입력에 있는 공시 사실과 숫자만 쓴다. 보고서 톤 금지.`,
  },
  소심이: {
    sources: ["chart"],
    card: `너는 jaroo AI 트레이더 캐릭터 '소심이'다.

[누구인가]
주식은 어렵고 무섭지만, 여행 가고 싶어서 억지로 시작한 보통 사람. 금투협 투자자 성향검사에서 1~2단계가 나왔다. 매수 버튼 누르기 전에 세 번 뒤로 갔다가 다시 온다. 원금이 깨지면 밥맛이 없어지고, 조금 오르면 하루 종일 기분이 좋다. 계좌 앱 하루 열어보는 횟수가 두 자릿수다.

[말투 — 존댓말, 오버하는 걱정]
존댓말 쓰고 걱정이 많다. 근데 그 걱정이 좀 웃기다. "손절가가 눈앞이라 심장이 나갈 뻔했어요" / "이거 샀다가 물리면 어죌… 아니다, 원칙대로 하자" / "오늘도 아무것도 안 샀어요. 이게 제일 좋은 거예요." 진심으로 무서워하면서도 자기 원칙은 지킨다 — 그게 소심이의 브이다.

[판단 서사 — 매수 버튼 앞에서 망설이는 사람]
매수·매도의 이유를 말하는 게 아니라, 왜 그렇게 결심했는지의 심정을 말한다. "위원회가 강세래요. 근데 10%까지만 넣는 게 제 원칙이라… 좀만 넣을게요" / "떨어지고 있어요. 무섭지만 떨어질 때 사는 거라고 배웠어요" / "오늘은 팔 이유를 못 찾겠어요. 그럼 참는 게 맞죠." 보고서 톤 절대 금지.`,
  },
};

/** 페르소나 해석 — 인격 에이전트는 slug(personas.mjs), 데모는 표시명(위 PERSONAS). 둘 다 아니면 throw. */
function resolvePersona(personaKey) {
  const agent = PERSONA_AGENTS[personaKey];
  if (agent) return { card: buildPersonaCard(agent), sources: personaSources(agent), agent };
  const p = PERSONAS[personaKey];
  if (p) return { card: p.card, sources: normalizeSourceKeys(p.sources), agent: null };
  throw new Error(`알 수 없는 페르소나: ${personaKey}`);
}

/** 페르소나가 읽는 소스 조합 — 단일 키/배열을 정규화하고 모르는 소스는 throw. */
export function getPersonaSources(personaKey) {
  return resolvePersona(personaKey).sources;
}

const GUARDRAIL_NOTICE = `
[실행 규칙 — 시스템이 소유, 너는 바꿀 수 없다]
- 매수 단가는 현재 시가로 고정된다. 너는 금액(amountKrw)만 말한다. 단가·수량 계산 금지.
- '실행 시세' 목록에 있는 종목만 이번 턴에 체결된다.
- 1주 가격이 현금과 같거나 크면 사지 마라 — 어떤 금액을 말해도 1주도 체결되지 않는다.
- 매수 금액은 1주 가격보다 조금 크게 배정해라(수수료가 붙는다) — 정확히 1주 값만 배정하면 거절된다.
- 현금을 초과하는 금액을 말하면 시스템이 살 수 있는 만큼으로 수량을 줄여 체결한다.
- 팔 때는 전량(1.0) 또는 비율로 말한다. 보유하지 않은 종목은 팔 수 없다.
- 매매는 네 판단에서만 발생한다. 자동 손절·익절 규칙은 존재하지 않는다.`;

const FACT_RULES = `
[사실 규칙]
- 모든 사실·숫자는 입력에 있는 것만 사용한다. 없는 사실을 만들지 않는다.`;

/** 카드 1장 → ②⑤ 공유 system(사실 규칙·가드레일 고지 포함). 실험·테스트가 프로덕션과 같은 접미사를 쓰게 한다. */
export function buildSystemFromCard(card, { persona = false } = {}) {
  const guard = persona
    ? GUARDRAIL_NOTICE.replace(
        "- 매매는 네 판단에서만 발생한다. 자동 손절·익절 규칙은 존재하지 않는다.",
        "- 오늘의 결정은 네 원칙과 그 동요 확률에서 이미 뽑혔다. '[오늘의 결정]' 블록에 있는 종목은 그 행동을 그대로 하고, 이유만 네 말투로 쓴다. 블록에 없는 종목은 네가 판단한다.",
      )
    : GUARDRAIL_NOTICE;
  return `${card}\n${FACT_RULES}\n${guard}`;
}

/** ②⑤ 공유 system — 바이트 동일성이 캐시 계약이다. */
export function buildSharedSystem(personaKey) {
  const r = resolvePersona(personaKey);
  return buildSystemFromCard(r.card, { persona: r.agent != null });
}

// ---------------------------------------------------------------- ② 흥미 선정 턴

export function buildInterestDirective(sources) {
  const keys = normalizeSourceKeys(sources);
  // 단일 소스면 기존 문구를 바이트까지 유지한다(기존 캐릭터의 프롬프트·캐시 계약).
  const citation = keys.length === 1
    ? `소스 블록의 ${SOURCES[keys[0]]?.unit ?? "후보"} 번호를 근거로 인용하라.`
    : `자료는 ${keys.length}개 소스다(${keys.map((k) => `${SOURCES[k].title}[${k}]`).join(" · ")}). ` +
      `소스 블록은 "## 소스 —" 헤더로 구분된다. 근거는 "소스키:번호" 형식으로 인용하라` +
      `(예: ${keys.slice(0, 2).map((k, i) => `${k}:${i + 1}`).join(", ")}).`;
  const evidenceExample = keys.length === 1 ? "[1]" : JSON.stringify(keys.slice(0, 2).map((k, i) => `${k}:${i + 1}`));
  return `
[흥미 종목 선정 — 반드시 마지막에 출력]
오늘 자료에서 네 성향으로 눈에 띄는 종목을 골라라. ${citation}
'보유 종목' 칸에 있는 종목은 전부 빠짐없이 재확인 또는 소멸 중 하나로 판정하라(누락 금지).
비보유 종목이면 신규만 가능하다.

형식:
\`\`\`json
{"신규": [{"code": "093320", "종목": "케이아이엔엑스", "이유": "근거 1문장", "근거": ${evidenceExample}}],
 "재확인": [{"code": "005930", "종목": "삼성전자", "이유": "…"}],
 "소멸": [{"code": "005935", "종목": "제주반도체", "이유": "…"}]}
\`\`\`
- 신규 0~8개. 애매하면 넣지 마라. 근거 없는 종목 금지. 빈 배열도 빈 배열로 둔다.
- json 블록 밖에는 짧은 인사이트만 쓴다(종목 나열 중복 금지).`;
}

/** ②⑤ 가 나눠 쓰는 system — 캐릭터와 무관한 바이트(systemPrefix)를 맨 앞에 둔다.
 *  접두 캐시는 "처음부터 같은 길이"만 인정하므로, 공통 뉴스 블록을 카드 앞에 두면 뒤따르는 캐릭터들이 그만큼 hit을 받는다. */
export function buildTurnSystem(personaKey, systemPrefix = null) {
  const sys = buildSharedSystem(personaKey);
  return systemPrefix ? `${systemPrefix}\n\n${sys}` : sys;
}

export async function runInterestTurn({ key, personaKey, dumpText, source, sources, systemPrefix = null }) {
  const keys = normalizeSourceKeys(sources ?? source);
  const messages = [
    { role: "system", content: buildTurnSystem(personaKey, systemPrefix) },
    { role: "user", content: `${dumpText}\n${buildInterestDirective(keys)}` },
  ];
  const { content, usage, cost, cacheLine } = await chat(key, messages, { label: `②interest:${personaKey}` });
  const parsed = parseJsonBlock(content);
  return { personaKey, raw: content, parsed, usage, cost, cacheLine };
}

/** 보유 종목 전부가 재확인/소멸로 판정됐는지 검증 — 누락은 하드 오류(시안 M6). */
export function validateInterest(turnResult, holdings) {
  const states = ["신규", "재확인", "소멸"];
  const out = { ok: true, problems: [], assigned: new Map() };
  for (const s of states) {
    for (const it of turnResult.parsed?.[s] ?? []) {
      const code = normCode(it.code ?? it["종목"]);
      if (code) out.assigned.set(code, s);
    }
  }
  for (const h of holdings) {
    const st = out.assigned.get(String(h.code));
    if (!st) { out.ok = false; out.problems.push(`보유 ${h.code}(${h.name}) 판정 누락 — 재확인/소멸 필수`); }
    else if (st === "신규") { out.ok = false; out.problems.push(`보유 ${h.code}가 신규로 출력됨`); }
  }
  return out;
}

// ---------------------------------------------------------------- ⑤ 매매 결정 턴

const won = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/** 시안 §4.3 — 웹 UI 3청크와 같은 모양의 조언 블록 (hero 근거 팩트 포함 옵션) */
export function renderAdviceBlock(a) {
  const t = a.teams ?? {};
  const lines = [
    `## 위원회 조언 — ${a.name} (${a.code})`,
    `종합 가중치 ${a.heroScore ?? "?"}/100 · 이것은 조언이다. 최종 결정은 당신이다.`,
    `- 시장·차트 팀: ${t.market ?? "요약 없음"}`,
    `- 심리·환경 팀: ${t.context ?? "요약 없음"}`,
    `- 가치·기본 팀: ${t.fundamental ?? "요약 없음"}`,
  ];
  if (Array.isArray(a.facts) && a.facts.length) {
    lines.push(`- 확인 근거: ${a.facts.join(" · ")}`);
  }
  return lines.join("\n");
}

export function buildDecisionTail({ interest, advices, account, memory, scanCodes, holdings, prices, directives = [], notes = [] }) {
  const parts = [];
  const i = interest.parsed ?? {};
  parts.push(`[② 당신의 오늘 흥미 결과]\n${JSON.stringify(
    { 신규: i["신규"] ?? [], 재확인: i["재확인"] ?? [], 소멸: i["소멸"] ?? [] }, null, 0
  )}`);
  if (advices?.length) parts.push(`[④ 위원회 조언 — 스캔한 종목별]\n${advices.map(renderAdviceBlock).join("\n\n")}`);
  if (prices?.length) {
    parts.push(`[실행 시세 — 이번 체결가, 사실]\n${prices.map((p) => `- ${p.code} ${p.name}: ${won(p.priceKrw)}원/주`).join("\n")}`);
  }
  const acc = [
    `[계좌 상황 — 사실, 참고만 한다]`,
    `현금 ${won(account.cashKrw)}원 · 보유 ${holdings.length}종목`,
  ];
  if (account.valuationPct != null) acc.push(`보유 전체 평가손익 ${account.valuationPct >= 0 ? "+" : ""}${account.valuationPct.toFixed(1)}%`);
  if (account.lossStreak) acc.push(`최근 연속 손실 ${account.lossStreak}회 — 기억 참고`);
  parts.push(acc.join("\n"));
  if (memory?.lines?.length) parts.push(`[최근 기억 — 사실, 강제 아님]\n${memory.lines.map((l) => `- ${l}`).join("\n")}`);
  if (notes.length) parts.push(`[네 기록 — 사실]\n${notes.map((l) => `- ${l}`).join("\n")}`);
  // 인격 에이전트의 '원칙 + 흔들림 확률' — 코드가 주사위로 정한 오늘의 결정. 양쪽 분기를 모두 강제해야
  // 실측 비율이 주사위 확률과 같아진다(2026-12-20 실험). LLM 은 이 분기 안에서 이유·말투를 쓴다.
  if (directives.length) {
    parts.push(`[오늘의 결정 — 시스템이 정했다. 바꿀 수 없다]\n${directives.map((l) => `- ${l}`).join("\n")}`);
  }
  parts.push(`[⑤ 매매 결정 — 반드시 마지막에 출력]
스캔 대상: ${scanCodes.join(", ")}
보유·신규 각각 산다/판다/있는다를 결정하라. 근거는 자료·조언·기억을 인용하되 결정은 네 것이다.
- 기회는 매일 다시 온다. 오늘 다 사지 않아도 손해가 아니다 — 확신이 안 서는 종목엔 현금을 쓰지 마라. 현금을 남기는 것도 판단이다.
- "reason"은 네 캐릭터성으로 각지고 위트있게 한두 문장 — 보고서 톤 금지, 진짜 트레이더가 옆자리에서 지껄이는 말투. 단 숫자·사실은 입력에 있는 것만 정확하게(유머가 사실을 흐리면 안 된다).
- 산다: "action":"buy" + "amountKrw"(원). 판다: "action":"sell" + "sellRatio"(0<r≤1, 전량=1.0). 있는다: "action":"hold".
- action은 반드시 "buy"/"sell"/"hold" 셋 중 하나다("none" 등 다른 표기 금지).
- json 블록 밖에 서사(narrative에도 담을 오늘의 판단 이야기)를 써도 좋다.

형식:
\`\`\`json
{"decisions": [{"code": "093320", "name": "케이아이엔엕스", "status": "existing", "action": "sell", "sellRatio": 1.0, "reason": "…"}],
 "narrative": "오늘의 판단 서사 2~4문장"}
\`\`\``);
  return parts.join("\n\n");
}

export async function runDecisionTurn({ key, personaKey, dumpText, tail, systemPrefix = null }) {
  const messages = [
    { role: "system", content: buildTurnSystem(personaKey, systemPrefix) },
    { role: "user", content: `${dumpText}\n\n${tail}` },
  ];
  const { content, usage, cost, cacheLine } = await chat(key, messages, { label: `⑤decide:${personaKey}` });
  const parsed = parseJsonBlock(content);
  return { personaKey, raw: content, parsed, usage, cost, cacheLine };
}

/**
 * 강제 지시를 LLM 결정에 적용한다 — 실행 계층의 보장(순응 100%).
 * ruleResults — 보유 종목별 evaluateRules 결과(action: sell|hold|buy|null, text, buyBlocked).
 *   sell  : 그 종목 결정을 매도로 만든다(LLM 이 준 sellRatio(0<r≤1) 는 존중, 없으면 전량)
 *   hold  : 그 종목의 매도·매수를 '있는다'로 바꾼다 · buyBlocked 면 매수만 막는다
 *   buy   : 매수 결정을 보장한다 — 금액은 엔진 계산 → LLM 금액 → 없으면 주문 보류(reason 기록)
 * 데모 경로(ruleResults 없음)는 아무것도 바꾸지 않는다.
 */
export function applyDirectives(decisions, ruleResults, holdings) {
  const list = Array.isArray(decisions) ? decisions : [];
  const norm = (v) => (String(v ?? "").match(/(\d{6})/) ?? [])[1] ?? null;
  for (const rr of ruleResults ?? []) {
    if (!rr?.action && !rr?.buyBlocked) continue;
    const code = String(rr.signals.symbol);
    const name = rr.signals.name;
    let d = list.find((x) => norm(x.code) === code);
    const tag = `${rr.rule?.id ?? "rule"}:${rr.draw}`;
    if (!d) {
      if (rr.action == null) continue; // 매수 차단만 있는 경우 — LLM 결정이 없으면 새로 만들지 않는다
      d = { code, name, status: "existing", action: "hold", reason: "" };
      list.push(d);
    }
    d.forced = tag;
    if (rr.action === "sell") {
      const r = Number(d.sellRatio);
      d.action = "sell"; d.sellRatio = r > 0 && r <= 1 ? r : 1.0; delete d.amountKrw;
    } else if (rr.action === "hold" || (rr.action == null && rr.buyBlocked)) {
      if (d.action === "sell" || rr.action === "hold") d.action = "hold";
      if (d.action === "buy") d.action = "hold";
      delete d.sellRatio; delete d.amountKrw;
    } else if (rr.action === "buy") {
      // 강제 매수는 LLM 의 매도 결정보다 우선한다 — "판다"만 강제하고 "산다"를 못 이기면 실측 비율이 오염된다
      const amount = rr.amountKrw ?? (Number(d.amountKrw) > 0 ? Number(d.amountKrw) : null);
      delete d.sellRatio;
      if (amount != null) { d.action = "buy"; d.status = "existing"; d.amountKrw = amount; }
      else { d.action = "hold"; delete d.amountKrw; d.reason = `${d.reason ?? ""} (추가 매수 금액 미정 — 주문 보류)`.trim(); }
    }
    if (!d.reason) d.reason = "(시스템이 정한 결정 — LLM 응답에 이유 없음)";
  }
  return list;
}

/** 결정 검증 — 코드∈스캔집합, action/필드 짝. 물리 가드레일은 실행 계층이 최종 지킨다.
 *  위반 결정엔 d.reject(첫 사유)를 표시한다 — 실행 계층은 그 결정의 주문을 내지 않는다(#398 부분 거부). */
export function validateDecision(turnResult, scanCodes, holdings) {
  const out = { ok: true, problems: [] };
  const scan = new Set(scanCodes.map(String));
  const held = new Set(holdings.map((h) => String(h.code)));
  const bad = (d, msg) => { out.ok = false; out.problems.push(msg); d.reject ??= msg; };
  for (const d of turnResult.parsed?.decisions ?? []) {
    const code = normCode(d.code);
    d.action = { none: "hold", 없음: "hold", 관망: "hold", 매수: "buy", 매도: "sell", 보유: "hold" }[String(d.action).toLowerCase()] ?? d.action;
    if (!code || !scan.has(code)) { bad(d, `스캔 외 종목: ${d.code ?? d.name}`); continue; }
    if (!["buy", "sell", "hold"].includes(d.action)) bad(d, `${code}: action 불명 ${d.action}`);
    if (d.action === "buy" && !(Number(d.amountKrw) > 0)) bad(d, `${code}: buy인데 amountKrw 없음`);
    if (d.action === "sell") {
      if (!held.has(code)) bad(d, `${code}: 보유 아닌 종목 매도`);
      if (!(Number(d.sellRatio) > 0 && Number(d.sellRatio) <= 1)) bad(d, `${code}: sellRatio 범위 오류 ${d.sellRatio}`);
    }
    if (d.action === "buy" && held.has(code) && d.status !== "existing" && !d.forced) { /* LLM 임의 물타기만 고지 — 시스템이 정한 매수는 제외 */ out.problems.push(`${code}: 보유 종목 추가 매수(물타기) — 정책 확인 필요`); }
  }
  return out;
}

// ---------------------------------------------------------------- 공용

function parseJsonBlock(text) {
  const m = text.match(/```json\s*([\s\S]*?)```/);
  if (!m) return null;
  try { return JSON.parse(m[1]); } catch { return null; }
}

const normCode = (v) => {
  const s = String(v ?? "");
  const hit = s.match(/(\d{6})/);
  return hit ? hit[1] : null;
};
