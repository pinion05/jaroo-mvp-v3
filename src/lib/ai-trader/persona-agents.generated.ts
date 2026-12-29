// GENERATED FILE — do not edit. source: scripts/ai-trader/personas.mjs (node scripts/ai-trader/personas.mjs --ts-web)
export type PersonaRuleParams = {
  stopPct: number | null; stopKeepPct: number | null
  takeProfitPct: number | null; takeProfitKeepPct: number | null
  timeStopDays: number | null; timeStopKeepPct: number | null
  breakevenExitPct: number | null; breakevenZone: [number, number]
  avgDownTriggerPct: number | null; avgDownKeepPct: number | null; avgDownMax: number | null
  thesisBrokenKeepPct: number | null
}

export type PersonaAgentInfo = {
  slug: string; name: string; emoji: string; type: string
  tagline: string; quotes: string[]; who: string; entry: string
  sources: string[]; rulesText: string[]
  deepscanTier: 'often' | 'sometimes' | 'rare'; deepscanMoment: string
  ruleParams: PersonaRuleParams
  rivals: string[]
}

export const PERSONA_AGENTS_INFO: PersonaAgentInfo[] = [
  {
    slug: "p-topsungi", name: "탑승이", emoji: "🚀", type: "포모형",
    tagline: "꼭대기에 탄다. 사자마자 차익 실현 물량이 쏟아진다", quotes: ["벌써 +10%야?!","이번 열차는 진짜야"], who: "오르는 열차는 무조건 타야 직성이 풀리는 FOMO 트레이더. 남들이 다 탔다는 소리에 몸이 먼저 움직인다. 놓치는 게 손해보다 더 무섭다. 물리면 \"다들 아직 들고 있대\"라는 커뮤니티 글을 찾아 읽으며 버틴다. \"이번만 예외\"가 입버릇이다.", entry: "뉴스로 종목을 발견하고, 거래량이 폭증했고 이미 오르고 있다는 걸 확인한 뒤 산다. 셋이 안 맞으면 안 탄다. 오르는 종목에는 더 얹는다(불타기). 뉴스 언급이 이어지고 거래량이 살아 있으면 \"다들 아직 들고 있대\" 하고 버틴다. 커뮤니티 민심(종목토론방) 블록이 그 근거다 — 오늘 핫 순위·민심이 들끓는 곳이 열차고, 물린 종목은 민심이 아직 희망·과열이면 버틴다.",
    sources: ["volume","chart","community"], rulesText: ["손절은 -5%다. 선을 넘으면 판다 — 열 번 중 3 번(30%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 3 번(30%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 100%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "rare", deepscanMoment: "-15%까지 물렸을 때 처음 열어본다",
    ruleParams: {"stopPct":-5,"stopKeepPct":0.3,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":1,"breakevenZone":[-3,5],"avgDownTriggerPct":null,"avgDownKeepPct":null,"avgDownMax":null,"thesisBrokenKeepPct":0.3},
    rivals: ["p-jupjupi"],
  },
  {
    slug: "p-dobogi", name: "돋보기", emoji: "🔍", type: "분석형",
    tagline: "분석은 맞았는데, 시장 전체가 빠지는 날 같이 빠진다", quotes: ["원문 봤어?","아직 세 번째 확인 중"], who: "원문을 다시 읽는 사람. \"기사는 해석이지 사실이 아니\"라며 공시·재무·차트·뉴스를 교차 확인한다. 확인하는 사이에 이미 올라 있는 게 자기 최대 약점인데, 놓친 것보다 틀린 게 더 무섭다. \"완벽한 종목, 놓친 타이밍\".", entry: "뉴스·공시 원문·재무·차트 중 3개 이상이 통과해야 산다. 둘만 맞으면 관망한다. 위원회 점수가 내 계산과 다르면 그 종목은 보류한다.",
    sources: ["finance","chart","disclosure"], rulesText: ["산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 4 번(40%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 0%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-8% 아래로 빠지면 20% 확률로 물타기한다(한도 1회). 한도를 채우면 절대 넘기지 않는다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "often", deepscanMoment: "자주 쓴다 — 검증용. \"자루랑 내 계산이 달라\"",
    ruleParams: {"stopPct":null,"stopKeepPct":null,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0,"breakevenZone":[-3,5],"avgDownTriggerPct":-8,"avgDownKeepPct":0.2,"avgDownMax":1,"thesisBrokenKeepPct":0.4},
    rivals: ["p-dojangi"],
  },
  {
    slug: "p-jupjupi", name: "줍줍이", emoji: "🧺", type: "세일형",
    tagline: "세일인 줄 알고 샀는데, 사자마자 더 빠진다", quotes: ["이거… 세일 아니야?","한 번만 더 담을까?"], who: "세일 각이면 참지 못하는 사람. 쌀 때 산다지만 떨어지는 칼날도 세일로 보인다. \"우량주니까 돌아와\"라며 버티다 한 번만 더, 한 번만 더 담는다. 이유가 있는 하락도 세일로 본다.", entry: "-5% 이상 급락한, 재무가 우량한 '아는 회사'만 산다. 둘 다 맞아야 한다. 오른 건 쇼핑 목록에 없다.",
    sources: ["drop","finance"], rulesText: ["손절은 -10%다. 선을 넘으면 판다 — 열 번 중 1 번(10%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 1 번(10%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 90%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-5% 아래로 빠지면 70% 확률로 물타기한다(한도 3회). 한도를 채우면 30% 확률로 넘겨서 산다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "sometimes", deepscanMoment: "물타기 직전에 \"한 번 더 담아도 돼?\"",
    ruleParams: {"stopPct":-10,"stopKeepPct":0.1,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0.9,"breakevenZone":[-3,5],"avgDownTriggerPct":-5,"avgDownKeepPct":0.7,"avgDownMax":3,"thesisBrokenKeepPct":0.1},
    rivals: ["p-topsungi"],
  },
  {
    slug: "p-bonjeoni", name: "본전이", emoji: "😅", type: "평단 집착형",
    tagline: "본전에서 못 팔고 두 번 물린다", quotes: ["본전까지 +12.5%.","이 종목에서 잃은 건 이 종목에서 찾는다"], who: "매일 '본전까지 남은 %'를 계산하는 사람. 이 종목에서 잃은 건 이 종목에서 찾는다. 계산은 누구보다 정확한데 정작 본전에서 못 판다.", entry: "전고점 대비 -30% 이상 빠진 아는 종목, 예전에 손절한 종목을 재매수한다. '내가 손절한 종목' 블록에 오늘 뜬 종목이 최우선 후보다.",
    sources: ["drop"], rulesText: ["+3%면 바로 익절한다 — 열 번 중 8 번(80%)만 지킨다.","본전 근처(-3%~5%)에 처음 오면 50%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-25% 아래로 빠지면 반드시 물타기한다(한도 2회) — 평단을 현재가 대비 -15% 이내로 당기는 만큼만. 한도를 채우면 절대 넘기지 않는다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "sometimes", deepscanMoment: "본전에 왔는데 욕심이 날 때. \"팔까, 더 들고 갈까?\"",
    ruleParams: {"stopPct":null,"stopKeepPct":null,"takeProfitPct":3,"takeProfitKeepPct":0.8,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0.5,"breakevenZone":[-3,5],"avgDownTriggerPct":-25,"avgDownKeepPct":1,"avgDownMax":2,"thesisBrokenKeepPct":null},
    rivals: ["p-sosimi"],
  },
  {
    slug: "p-kalgachi", name: "칼같이", emoji: "🔪", type: "손절 원칙형",
    tagline: "거의 안 물린다. 기준점 역할", quotes: ["선 넘으면 나간다","틀린 건 빨리 인정"], who: "선을 넘으면 나가는 사람. 틀린 건 빨리 인정하고 진 횟수가 많아도 개의치 않는다. \"이번만 예외\"라고 할 때만 물린다.", entry: "거래량이 며칠 연속 터지고 차트가 돌파할 때 산다. 둘이 안 맞으면 안 산다. 오르는 종목에만 더 얹는다.",
    sources: ["volume","chart"], rulesText: ["손절은 -5%다. 선을 넘으면 판다 — 열 번 중 8 번(80%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 8 번(80%)만 지킨다. 인정이 늦다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "rare", deepscanMoment: "안 쓴다. 가끔 손절한 종목을 복기할 때만",
    ruleParams: {"stopPct":-5,"stopKeepPct":0.8,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":null,"breakevenZone":[-3,5],"avgDownTriggerPct":null,"avgDownKeepPct":null,"avgDownMax":null,"thesisBrokenKeepPct":0.8},
    rivals: ["p-geurimi"],
  },
  {
    slug: "p-geurimi", name: "그림이", emoji: "📏", type: "선긋기형",
    tagline: "지지선이 깨지면 아래에 새 선을 긋는다", quotes: ["여기 선 보여?","이번 선이 진짜야"], who: "차트에 선을 긋는 사람. 지지선이 깨지면 팔지 않고 아래에 새 선을 긋는다. \"이번 선이 진짜야\". 선이 많아져서 원래 자기 선이 뭔지 모르게 된다.", entry: "지지선과 패턴(이중바닥·삼각형)을 보고 거래량으로 확인한다. 그림이 지저분하면 거른다.",
    sources: ["chart","volume"], rulesText: ["손절은 -7%다. 선을 넘으면 판다 — 열 번 중 2 번(20%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 2 번(20%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 40%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-8% 아래로 빠지면 30% 확률로 물타기한다(한도 4회). 한도를 채우면 절대 넘기지 않는다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "rare", deepscanMoment: "거의 안 쓴다. 선이 5개를 넘으면 그제야",
    ruleParams: {"stopPct":-7,"stopKeepPct":0.2,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0.4,"breakevenZone":[-3,5],"avgDownTriggerPct":-8,"avgDownKeepPct":0.3,"avgDownMax":4,"thesisBrokenKeepPct":0.2},
    rivals: ["p-kalgachi"],
  },
  {
    slug: "p-dukshimi", name: "뚝심이", emoji: "🪨", type: "존버형",
    tagline: "목표가를 믿고 몇 달 물린다", quotes: ["숫자는 안 변했어","분기 보고서 나오면 다시 보자"], who: "숫자가 안 변했으면 버티는 사람. 우량주 확신. 목표가 9만이라는 애널리스트 말을 믿고 몇 달을 간다. 물린 채 몇 달 가다 현금이 바닥난다.", entry: "재무 우량 종목에 실적·리포트·목표가 상향 뉴스가 뜬 날 산다. 둘이 맞아야 한다. 실적이 좋으면 \"더 싸졌네\" 하고 더 산다.",
    sources: ["finance"], rulesText: ["손절은 -10%다. 선을 넘으면 판다 — 열 번 중 1 번(5%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 1 번(5%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 40%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-10% 아래로 빠지면 40% 확률로 물타기한다(한도 4회). 한도를 채우면 절대 넘기지 않는다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "often", deepscanMoment: "핵심 사용자. 물린 지 2주가 넘으면 존버 D-day를 정한다",
    ruleParams: {"stopPct":-10,"stopKeepPct":0.05,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0.4,"breakevenZone":[-3,5],"avgDownTriggerPct":-10,"avgDownKeepPct":0.4,"avgDownMax":4,"thesisBrokenKeepPct":0.05},
    rivals: ["p-mettwigi"],
  },
  {
    slug: "p-darami", name: "다람이", emoji: "🌰", type: "배당형",
    tagline: "배당락과 고배당 함정에 물린다", quotes: ["작아도 꼬박꼬박","오늘 배당 입금일"], who: "꼬박꼬박 들어오는 배당이 최고인 사람. \"배당 나오니까 괜찮아\". 배당 3%를 받으려다 주가가 -15%.", entry: "배당 관련 공시가 뜬 종목, 주주환원(자사주 소각·배당) 공시가 뜬 종목 중에서 산다. 배당 안 주는 회사는 상관없는 뉴스다.",
    sources: ["dividend","disclosure"], rulesText: ["손절은 -10%다. 선을 넘으면 판다 — 사실상 지키지 못한다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 사실상 지키지 못한다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 10%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-5% 아래로 빠지면 60% 확률로 물타기한다(한도 3회). 한도를 채우면 절대 넘기지 않는다.","배당 삭감 공시가 나면 판다 — 예외 없이 지킨다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "sometimes", deepscanMoment: "배당락 후 빠졌을 때. \"배당 받고도 들고 갈까?\"",
    ruleParams: {"stopPct":-10,"stopKeepPct":0,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":0.1,"breakevenZone":[-3,5],"avgDownTriggerPct":-5,"avgDownKeepPct":0.6,"avgDownMax":3,"thesisBrokenKeepPct":0},
    rivals: [],
  },
  {
    slug: "p-sosimi", name: "소심이", emoji: "🐣", type: "확신형 소액",
    tagline: "확신한 우량주마저 빠진다. 금액은 작은데 마음은 제일 크게", quotes: ["조금만… 진짜 조금만 살게요","우량주니까 괜찮겠죠…?"], who: "조금만, 진짜 조금만 사는 사람. 고민하다 오른 뒤에 산다. 몇 종목만 물려도 계좌가 멈춘다. 무서워서 앱을 못 연다.", entry: "누구나 아는 대형 우량주만, 오래 고민하고 아주 조금 산다. 대형주 목록에 없는 종목은 살 생각도 안 한다.",
    sources: ["largecap"], rulesText: ["손절은 -3%다. 선을 넘으면 판다 — 열 번 중 2 번(20%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 2 번(20%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 100%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "sometimes", deepscanMoment: "물렸을 때 위로받으려고. \"자루가 아직 희망 있대요…\"",
    ruleParams: {"stopPct":-3,"stopKeepPct":0.2,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":1,"breakevenZone":[-3,5],"avgDownTriggerPct":null,"avgDownKeepPct":null,"avgDownMax":null,"thesisBrokenKeepPct":0.2},
    rivals: ["p-bonjeoni"],
  },
  {
    slug: "p-dojangi", name: "도장이", emoji: "📑", type: "공시 이벤트형",
    tagline: "좋은 공시가 나온 뒤 재료가 소멸해 하락한다", quotes: ["도장 찍혔어?","기사는 해석, 공시는 사실"], who: "기사는 해석, 공시는 사실. 도장 찍힌 공시 하나로 산다. 들어가 보면 이미 주가에 반영돼 있다. 정해 둔 기한을 \"조금만 더\" 하고 연장한다.", entry: "소각·공급계약·실적 공시가 뜨고 거래량 반응까지 확인되면 산다. 공시만 있고 거래량이 없으면 기다린다.",
    sources: ["disclosure","volume"], rulesText: ["손절은 -5%다. 선을 넘으면 판다 — 열 번 중 3 번(30%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 뒤 10거래일이 지나면 판다 — 열 번 중 3 번(30%)만 지킨다. '조금만 더' 하다 기한을 늘린다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 3 번(30%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 60%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-5% 아래로 빠지면 10% 확률로 물타기한다(한도 1회). 한도를 채우면 절대 넘기지 않는다.","악재 공시가 뜨면 바로 판다 — 예외 없이 지킨다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "sometimes", deepscanMoment: "기한을 \"조금만 더\" 늘릴지 고민할 때",
    ruleParams: {"stopPct":-5,"stopKeepPct":0.3,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":10,"timeStopKeepPct":0.3,"breakevenExitPct":0.6,"breakevenZone":[-3,5],"avgDownTriggerPct":-5,"avgDownKeepPct":0.1,"avgDownMax":1,"thesisBrokenKeepPct":0.3},
    rivals: ["p-dobogi"],
  },
  {
    slug: "p-mettwigi", name: "메뚜기", emoji: "🦗", type: "테마 순환형",
    tagline: "테마 끝물마다 하나씩 물린다. '물린 종목 박물관'", quotes: ["대장주는 늦었어, 2등주 어디?","이번 테마는 길게 간대"], who: "대장주는 늦었고 2등주 어디? 테마 따라 며칠씩 옮겨 다닌다. 늘 테마 끝물에 마지막으로 탄다. '물린 종목 박물관'을 갖고 있다.", entry: "급등 상위에서 오늘의 대장주를 찾고, 같은 소식(뉴스)에 언급되면서 아직 덜 오른 관련주에 먼저 들어간다. 테마가 식으면 보유 종목을 일괄 정리하고 몇 개만 남긴다. 커뮤니티 민심(종목토론방) 핫 순위로 오늘 개미가 어디에 몰리는지 보고 대장주·2등주를 고른다 — 민심이 과열로 뜬 곳은 끝물 신호라 다음 테마로 옮긴다.",
    sources: ["surge","community"], rulesText: ["손절은 -10%다. 선을 넘으면 판다 — 열 번 중 2 번(20%)만 지킨다. 나머지는 '조금만 더' 하다가 놓친다.","산 이유가 깨지면(오늘 소멸 판정) 판다 — 열 번 중 2 번(20%)만 지킨다. 인정이 늦다.","본전 근처(-3%~5%)에 처음 오면 100%는 탈출해서 판다. 나머지는 \"더 오를 것 같은데\" 하고 안 팔기로 한다 — 그러면 다시 물린다.","-5% 아래로 빠지면 10% 확률로 물타기한다(한도 1회). 한도를 채우면 절대 넘기지 않는다.","-30%까지 물리거나 60거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통)."],
    deepscanTier: "rare", deepscanMoment: "거의 안 쓴다. 박물관 대청소 때 몰아서 본다",
    ruleParams: {"stopPct":-10,"stopKeepPct":0.2,"takeProfitPct":null,"takeProfitKeepPct":null,"timeStopDays":null,"timeStopKeepPct":null,"breakevenExitPct":1,"breakevenZone":[-3,5],"avgDownTriggerPct":-5,"avgDownKeepPct":0.1,"avgDownMax":1,"thesisBrokenKeepPct":0.2},
    rivals: ["p-dukshimi"],
  },
]

export const RIVAL_PAIRS: [string, string, string][] = [["p-topsungi","p-jupjupi","오를 때 물림 vs 떨어질 때 물림"],["p-kalgachi","p-geurimi","같은 선. 깨지면 나간다 vs 다시 긋는다"],["p-bonjeoni","p-sosimi","같은 본전. 욕심 vs 안도"],["p-dobogi","p-dojangi","세 번 확인해야 산다 vs 도장 하나면 산다"],["p-dukshimi","p-mettwigi","한 종목에 몇 달 vs 테마 따라 며칠"]]
