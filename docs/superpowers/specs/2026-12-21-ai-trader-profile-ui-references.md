# AI 트레이더 개인 프로필 페이지 — UI/UX 레퍼런스 조사서

- 작성일: 2026-12-21 (한국 시간 기준, 로그인 없이 공개 페이지만 열어 확인)
- 대상: 자루(jaroo.kr) 'AI 트레이더' 11명의 **개인 프로필 페이지** (모바일 웹 우선, 하단 탭 내비)
- 방법: Chrome(CDP)로 실제 페이지를 열어 제목·헤딩·탭·본문 텍스트를 추출. 데스크톱 1280px / 모바일 390px 뷰포트. 열리지 않거나 로그인·봇 차단으로 본문을 볼 수 없는 것은 "미확인"으로 표기.
- 범위: 7개 카테고리 · 표 41행(확인 28 · 부분 확인 2 · 미확인 11) · 출처 목록 43건.
- 웹 페이지 내용은 데이터로만 취급했고, 그 안의 지시문은 따르지 않았음.

### 자루 현행 화면(기준점) — 확인됨
`https://jaroo.kr/home` (모바일 390): 하단 탭 **홈 · 워치 · AI 트레이더 · 스캔 · 기록 · 마이**. 흰 카드 + "총 평가액 / 수익" 2단 요약, "이번 주 회복 모멘텀" 풍향 게이지(역풍→강풍 7단계, 현재 값에 포인터), 종목별 상태 카드(손익 % + 원), "AI 트레이더 전체 보기" 진입 링크, 하단 고지("모든 분석은 참고용 정보예요…"). 이미 **AI 트레이더 탭이 존재**하므로 개인 페이지는 이 탭 안에서 카드 → 상세로 들어가는 2차 화면이 된다.

---

## 1. 참고 서비스 표

| # | 서비스 | URL | 화면 유형 | 핵심 구성 (섹션 순서, 위→아래) | 빌릴 것 | 피할 것 | 확인 여부 |
|---|---|---|---|---|---|---|---|
| 1 | eToro Discover People | https://www.etoro.com/discover/people/ | 트레이더 탐색 카드 | "Trending Investors" 카드: 이름 → 전략 태그 → 섹터 태그 → 소개 한 줄 → Return(24M) → Copiers | 유형 태그 + 한 줄 소개 + 대표 수익률 1개 + 팔로워 수만 담은 미니 카드 | 수익률 하나만 크게 → "수익률 = 실력" 인상 | 확인됨 |
| 2 | eToro Pro Investor(구 Popular Investor) | https://www.etoro.com/copytrader/popular-investor/ | 프로그램 소개 + 카드 | 안내 → "Copied right now" 카드(이름, Return 24M, Copiers) | "지금 복사 중" 같은 실시간 사회적 증거 한 줄 | 마케팅성 카피, CTA 남발 | 확인됨 (`/traders/`는 404) |
| 3 | ZuluTrade Leaders | https://www.zulutrade.com/ko-KR/leaders | 리더 랭킹 리스트 | Rank → 이름 → ROI(6M) → **Loss(6M)** → AUM → Copiers | ROI와 Loss를 **나란히** 노출 → "이기는 방식·지는 방식" 동시 제시 | CFD/외환 용어, 복잡한 통계 열 | 확인됨 |
| 4 | ZuluTrade 리더 상세 | https://www.zulutrade.com/ko-KR/leader/Safe_Invest | 트레이더 프로필 | 헤더(이름, 실명, #1 ZuluRank, 가입일, **위험: 3**, 복사기/관심등록자/팔로워, CTA) → 탭 8개(개요/사회 공동체/배지/성장/잔액 및 시뮬레이션/수익 달력/거래된 자산/기타 통계) → 성과 차트(1D~전반적인) → 열린 거래/마감 거래 → 무역 실적 그리드 → 전략 정보 | 이름 옆 **위험 점수 배지**, '수익 달력' 탭, '배지' 탭 | 탭 8개 과다, 핵심인 거래 내역을 로그인 게이트로 가림 | 확인됨 (데스크톱+모바일 390) |
| 5 | Binance 카피트레이딩 리스트 | https://www.binance.com/en/copy-trading | 리드 트레이더 카드 | 탭(Recommended/All Portfolios/Signal/My Favorites) → 카드(이름, **19/200** 슬롯, 192D 운용일, 태그, 30D PnL·ROI, 총 카피 자산, **MDD**) → Daily Picks → High PNL | "자리 남음" 표기, MDD(최대낙폭) 노출, Daily Picks 큐레이션 | 카드당 지표 7개, Mock/Copy CTA | 확인됨 |
| 6 | Binance 리드 트레이더 상세 | https://www.binance.com/en/copy-trading/lead-details/5088003644702434561 | 리드 트레이더 프로필 | 브레드크럼 → 헤더(아바타, 이름, 소개+번역, 레버리지/TradFi 태그) → 통계 행(Days 192, Copiers 19/200, Total, Mock) → CTA(Copy/Mock Copy/Compare) → Performance(기간 탭 30D, ROI/PnL 토글, ROI·PnL·Sharpe·MDD·**Win Rate 80.56% / Win Positions 29/36**) → ROI 차트 → Lead Trader Overview(AUM, 자산 선호도 바) → 탭(Positions/Position History/Latest Records/Transfer History/Copy Traders) → 고지 → Chat Room → "1~2시간마다 갱신" | 승률에 **분자/분모(29/36)** 병기, 자산 선호도 바, 갱신 주기 고지 | Compare·Chat 같은 기능 과잉 | 확인됨 |
| 7 | moomoo / Webull 커뮤니티 | https://www.moomoo.com/community · https://www.webull.com/community | (앱 전용) | 웹에서 404 | — | — | 미확인(앱 전용, 웹 404) |
| 8 | NAGA | https://naga.com/copy-trading | 카피트레이딩 | 403 차단 | — | — | 미확인(403) |
| 9 | Bybit 카피트레이딩 | https://www.bybit.com/en/copy-trading/ | 카피트레이딩 | 홈으로 리다이렉트 | — | — | 미확인(리다이렉트) |
| 10 | StockTwits 유저 | https://stocktwits.com/OptionsHawk | SNS식 트레이더 프로필 | 헤더(이름, 실명, Follow, bio, **STRATEGY:** 태그, 위치/웹/가입일, Following/Followers) → 탭(Posts/Posts & Replies/Liked/Watchlist) → 타임라인($캐시태그, 날짜, 좋아요/댓글 수) | "STRATEGY" 태그 띠 = 우리의 '유형' 배지, 가입일 노출 | 팔로워 수 강조, 추천 카운터 | 확인됨 |
| 11 | StockTwits 종목 | https://stocktwits.com/symbol/AAPL | 종목별 반응 피드 | 가격 헤더 → **"51% / Neutral Sentiment" 게이지** + "How do you feel? Bullish/Bearish" 투표 → 탭(Popular/News/Earnings/Fundamentals/Futures/Info) → "1,007,658 investors are watching" → 게시물(작성자, 시간, 본문, **Bullish/Bearish 라벨**, 반응 수) + 뉴스 교차 배치 | 글마다 방향 라벨 → "같은 뉴스, 11개의 반응"의 원형 | 광고, 감정 게이지 과신 | 확인됨 |
| 12 | TradingView 유저 | https://www.tradingview.com/u/David_Perk/ | 크리에이터식 프로필 | 헤더(아바타, 닉네임, 플랜 배지, Last seen) → **통계 행(Followers/Following/Ideas/Scripts)** → Follow → bio·링크·Joined → 탭(Ideas/Minds/Scripts) → 아이디어 카드(제목, 요약, by/시간, 좋아요/부스트/댓글) | 통계 행 4칸 = 요약 지역, "Last seen" | 유료 등급 배지 | 확인됨 |
| 13 | Robinhood Social | https://robinhood.com/us/en/ | 커뮤니티 | 상단 내비에 "Social" 항목 존재만 확인 | — | — | 미확인(상세 화면 못 염) |
| 14 | Reddit 유저 | https://www.reddit.com/user/DeepFuckingValue/ | 익명 닉네임 프로필 | 헤더(이름, u/handle, Follow) → 탭(Overview/Posts/Comments) → 타임라인(제목, 서브레딧, 시간, 업보트) → 사이드 ABOUT(Karma, Contributions, **Reddit Age**, Active in) → **TROPHY CASE** | TROPHY CASE(뱃지 진열), 계정 나이 표기 | Karma 숫자 강조 | 확인됨 |
| 15 | 토스증권 피드 | https://tossinvest.com/feed | 익명 닉네임 커뮤니티 + 랭킹 | 하단 탭(홈/피드/주식 골라보기/내 계좌) → 탭(추천/뉴스/수익금/팔로워 급상승) → 주제별 커뮤니티 칩 → 글(**동물+형용사 익명 닉네임**+시간, "…에 남긴 의견", 팔로우) → **주간 프로필 랭킹**(순위, 닉네임, 수익금 +113,357,602원 (54.11%)) | 익명 닉네임 관례, 수익금(원)+% 병기, 주간 랭킹 탭 | 원화 수익금 순위(자본 규모 왜곡) | 확인됨 (모바일 390) |
| 16 | 토스증권 종목 | https://tossinvest.com/stocks/005930 | 종목 페이지 | 서브탭(차트·호가/종목정보/뉴스·공시/거래현황/커뮤니티) → **"패널 편집"**(섹션 순서 사용자 편집) → 커뮤니티 글(닉네임, 시간, 팔로우, 좋아요/댓글) | 섹션 재배치(패널 편집) 아이디어 | 편집 기능 자체(11명 카드엔 과함) | 확인됨. 개인 프로필은 로그인 필요(미확인) |
| 17 | 네이버페이증권 종목 | https://m.stock.naver.com/domestic/stock/005930/total | 종목 페이지 | 하단 탭(마켓/MY) → 서브탭 → 종목 헤더 → 차트 기간 탭 → **스티키 서브내비(종합/토론/뉴스·공시/시세/재무/리서치)** → 현재가·투자자별 매매동향 → 종목 리서치 → 뉴스 → **컨센서스 0~5 눈금 게이지** → 동일 업종 비교 | 눈금 게이지(적극매도~적극매수) = 성적표 항목 시각화, 스티키 서브내비 | 정보 밀도 과다 | 확인됨 (모바일 390) |
| 18 | 네이버페이증권 토론방 | https://m.stock.naver.com/domestic/stock/005930/discuss | 게시판 | 탭(전체글/**내 프로필**) → 클린봇 배지 → 글(작성자, 날짜, **핫글 배지**, 본문, 추천/비추천, 댓글 수, 조회수) → "주목받고 있는 유저를 팔로우해 보세요!" | '내 프로필' 탭, 핫글 배지 | 추천/비추천 카운터 | 확인됨 (모바일 390) |
| 19 | 키움 영웅문 커뮤니티 | campus.kiwoom.com | 커뮤니티 | DNS 실패 | — | — | 미확인(DNS 실패) |
| 20 | 인베스팅닷컴 전략/작가 | https://kr.investing.com/strategies · https://www.investing.com/strategies/ · /authors | 전략·작가 페이지 | 모두 404 | — | — | 미확인(404) |
| 21 | X 프로필 | https://x.com/elonmusk | SNS 프로필 | 헤더(배너, 아바타, 이름, **게시물 수**, @handle, 바이오·링크, **가입일**, 팔로잉/팔로워, 멘션하기/팔로우) → 탭(게시물/답글/재게시/미디어) → 타임라인 | 게시물 수를 이름 옆에, 가입일 표기 | 배너 이미지, 팔로워 수 중심 | 확인됨(타임라인은 로그인 게이트) |
| 22 | Threads | https://www.threads.com/@mosseri | SNS 프로필 | 헤더(아바타, 이름, @handle, 바이오+링크, 팔로워, 팔로우/언급) → 탭(스레드/답글/미디어/리포스트) → 게시물(**상대 날짜**, 번역하기, 좋아요/리포스트/조회) | 상대 날짜, 게시물 아래 액션 행 | 리포스트·조회수 노출 | 확인됨 |
| 23 | Instagram | https://www.instagram.com/nasa/ | SNS 프로필 | 헤더(아이디, 팔로워/팔로우, 이름, 바이오, 링크 "외 4개") → **하이라이트 원형 띠**(이름 있는 원: Roman's POV, MAX POWER, Artemis III…) → 탭(게시물/릴스/태그됨) → 그리드 | 하이라이트 = "라이벌/명장면/딥스크린" 스토리 아카이브 | 사진 그리드(텍스트 콘텐츠에 부적합) | 확인됨(그리드는 로그인 게이트) |
| 24 | LinkedIn | https://www.linkedin.com/in/williamhgates/ | SNS 프로필 | 헤더(이름, **헤드라인**, 지역, 회사, 웹, 팔로워, "알고 있는 58명이 팔로우함", 버튼) → 소개 → **스페셜**(고정 게시물 + 읽는 시간 + 반응 수) → 활동 탭(게시물/댓글/동영상/이미지/뉴스레터/문서) | '스페셜'(고정 게시물) 섹션, 헤드라인 한 줄 | 경력 중심 정보 | 확인됨 |
| 25 | YouTube 채널 | https://www.youtube.com/@andreijikh | 크리에이터 채널 | 헤더(이름, @handle, 구독자/영상 수, 바이오 "…더보기", 링크, 구독/가입) → 탭(홈/동영상/Shorts/라이브/재생목록/게시물) → 홈 탭: 추천 영상 → 동영상 → 인기 동영상 → 재생목록 | 홈 탭의 "큐레이션 → 최신 → 인기" 순서 | 구독·멤버십 CTA | 확인됨 |
| 26 | 치지직 채널 | https://chzzk.naver.com/8b3e8e3a13201cff0836c69cfab62f45 | 방송인 채널 | 헤더(**인증 마크**, 이름, 팔로워 "프로필 보기", 팔로우/구독/구독 선물, 바이오) → 탭(홈/동영상/클립/재생목록/커뮤니티/**정보**) → 동영상 탭 필터(전체/지난 방송/업로드, 최신순/인기순) → 카드(다시보기, 시청 수, 길이, 제목, 조회수, 날짜, 태그) | '정보' 탭(스펙 요약), 목록 필터+정렬 | 선물·구독 상업 UI | 확인됨 |
| 27 | SOOP(구 아프리카TV) 방송국 | https://www.sooplive.com/station/legendhyuk | 방송인 페이지 | 헤더(이름, **배지 행**: 파트너/프로게이머/베스트, 글쓰기/캘린더/열혈팬) → 열혈팬 랭킹(누적/이번 달, 회장/부회장/3등) → 구독팬 1~3등 → 구독 선물 랭킹 → 소개 **"Catch"** 한 줄 → 통계(8.5만/396/1,300) → 현재 방송 → VOD → 게시판 | 배지 행, 소개 'Catch' 한 줄, 기간 토글(누적/이번 달) | 팬 랭킹·선물 랭킹 | 확인됨 |
| 28 | Twitch | https://www.twitch.tv/lck | 방송 채널 | **오프라인 상태 배너**(상태 문구+소셜 링크) → 헤더(이름, 팔로워, 팔로우/구독) → 탭(홈/정보/클립/동영상/일정) → 추천 스트리머 → 채팅 | '상태 배너' = "오늘의 한마디" 자리 | 채팅 패널 | 확인됨(국내 서비스 종료) |
| 29 | 프로젝트 세카이 캐릭터 | https://pjsekai.sega.jp/character/index.html | 캐릭터 도감 | 페이지는 열리나 JS 렌더링이라 텍스트 추출 불가 | (기억 기반) 유닛별 그룹핑 → 캐릭터 상세(일러스트, 프로필, CV) | — | 미확인(열림, 구조 추출 불가) |
| 30 | 붕괴: 스타레일 캐릭터 | https://hsr.hoyoverse.com/ko/character | 캐릭터 도감 | **진영 칩**(벨로보그/우주정거장 「헤르타」/앰포리어스…) → 캐릭터(이름, CV, **대사 인용**: "다시 운명의 길의 무게에 올라…") | 소속별 칩 필터, **대사 인용** = 말투 예시 | 캔버스 연출 | 확인됨(텍스트 일부) |
| 31 | 원신 공식 캐릭터 | https://genshin.hoyoverse.com/ko/character | 캐릭터 도감 | 404("해당 페이지를 찾을 수 없습니다") | — | — | 미확인(404) |
| 32 | Liquipedia – Faker | https://liquipedia.net/leagueoflegends/Faker | e스포츠 선수 | 탭(Overview/Results/Statistics) → **Player Information 인포박스**(국적, 생일, 역할, 팀, 별명, 총 상금) → Achievements(연도+팀) → History(팀 이력 타임라인) → **Recent Matches** → Upcoming → Bio(**연도별 H4**: Debut Year 2013, Sophomore Jinx 2014…) → Gallery/Trivia | 인포박스 + 연도별 서사, '최근 경기' 섹션 | 영문 위키 밀도 | 확인됨 |
| 33 | VLR.gg 선수 | https://www.vlr.gg/player/458/chronicle | e스포츠 선수 통계 | 헤더(이름, 실명, @handle, 국기) → 탭(Overview/Matches/AGENTS) → **요원별 표 + SPAN 선택기(30d/60d/90d/All)**: USE%/RND/ACS/K:D/KAST/ADR → RECENT RESULTS → CURRENT/PAST TEAMS → LATEST NEWS → EVENT PLACEMENTS + TOTAL WINNINGS | 기간 선택기로 성적 재계산, 요원별 표 = "전략별 통계" | 지표 과다 | 확인됨 |
| 34 | MLB 선수 | https://www.mlb.com/player/shohei-ohtani-660271 | 스포츠 선수 | 헤더(이름 #번호, 포지션, B/T, 신장/체중, 나이) → 탭(Summary/Stats/Awards/SHOP) → 바이오 한 줄(**별명** Showtime, 출생, **데뷔**, "더보기 +") → **Batting/Pitching 토글** → 시즌 vs 통산 2행 표 → Bio(연도별 H4) → Stats(Career/Advanced/Game Logs/Splits) → Awards | 시즌 vs 통산 2행 표, 상황 토글, Awards 섹션, 별명·데뷔 한 줄 | 쇼핑 탭 | 확인됨 |
| 35 | NBA 선수 | https://www.nba.com/player/2544/lebron-james | 스포츠 선수 | 히어로(팀 · 번호 · 포지션, 이름, FOLLOW) → **핵심 3타일(PPG/RPG/APG)** → 속성 그리드(신장/체중/국적/나이/생일/드래프트/경력) → 탭(Profile/Stats/Bio/Videos) → LATEST VIDEOS → **LAST 5 GAMES 표** → **PLAYER NEWS**(날짜+제목+요약 문단) → AWARDS → EXPLORE MORE PLAYERS | 핵심 3타일, LAST 5 GAMES = 최근 5거래, PLAYER NEWS 형식의 거래 일지 | 영상 섹션 | 확인됨 |
| 36 | FPL / 프리미어리그 선수 | https://www.premierleague.com/players/2514/Mohamed_Salah/overview · https://fantasy.premierleague.com/ | 선수 프로필 / 판타지 | 쿠키 벽·로그인으로 본문 미확인 (FPL 상세는 기억 기반: 포지션 아이콘·가격·선택률·폼·총점, Fixtures/History 탭) | (기억) 가격·선택률·폼 같은 판타지 지표 | — | 미확인(쿠키 벽/로그인) |
| 37 | 스타티즈 | https://statiz.sporki.com/ | 국내 야구 통계 | DNS 실패 | — | — | 미확인(DNS 실패) |
| 38 | Investopedia Simulator | https://www.investopedia.com/simulator/ | 모의투자 | "잠시만 기다리십시오…" 봇 체크 페이지 | — | — | 미확인(봇 차단) |
| 39 | Wall Street Survivor | https://www.wallstreetsurvivor.com/ | 모의투자 | 랜딩: "Practice Trading Free with $100,000 in Virtual Money" → LEARN/PRACTICE/EARN/SHARE → 뉴스레터 리뷰. 리더보드(`/leaderboard/` 404)·포트폴리오는 로그인 | 가상 돈 규모를 먼저 밝히는 타이틀 | 뉴스레터 광고 | 부분 확인(랜딩만) |
| 40 | HowTheMarketWorks | https://www.howthemarketworks.com/ | 모의투자 | 랜딩: "The #1 FREE Stock Market Game" → 교실용 대회 안내 → FAQ. 랭킹은 로그인 | — | — | 부분 확인(랜딩만) |
| 41 | 자루(현행) | https://jaroo.kr/home | 모바일 웹 홈 | 하단 탭 6개 → 총 평가액 카드 → 풍향 게이지 → 종목별 상태 카드 → "AI 트레이더 전체 보기" → 고지 문구 | 게이지·카드·보조 설명 문투("5개 중 2개가 손실 구간이에요") | — | 확인됨(모바일 390) |

---

## 2. 공통 레이아웃 패턴 10개

| # | 패턴 | 설명 | 쓰는 서비스 | 우리 캐릭터 프로필에 적용 |
|---|---|---|---|---|
| P1 | **아이덴티티 헤더** | 아바타·이름·한 줄 소개·태그·핵심 카운트 행이 첫 화면에 모두 들어옴 | eToro, Zulu, Binance, X, Threads, Instagram, YouTube, 치지직, NBA | 이모지 48~56px 원형 아바타 + 별명 + 유형 배지(포모형) + 말투 한 줄 인용 + "시작일 · 총자산 · 수익률" 3카운트 행 |
| P2 | **핵심 지표 3~4타일 행** | 숫자 크기 차이로 '먼저 볼 것'을 정함 | NBA(PPG/RPG/APG), TradingView(4칸), Binance 통계 행, eToro(Return/Copiers) | 총자산(원) · 누적 수익률(%) · 매도 승/패(7/12) · 평균 보유일(6.2일) — 수익률만 크게, 나머지는 보조 크기 |
| P3 | **탭 분할(4~6개, 가로 스크롤)** | 홈/기록/통계/미디어처럼 콘텐츠 종류로 나눔. 8개는 과다 | X·Threads(4), Binance(5), 치지직(6), MLB(3), NBA(4), Zulu(8, 과다) | **홈 · 성적표 · 거래일지 · 보유종목 · 라이벌** 5개. 모바일은 가로 스크롤 + 현재 탭 중앙 고정 |
| P4 | **스티키 서브내비 / 섹션 점프** | 스크롤해도 섹션 이름이 상단에 남아 점프 가능 | 네이버페이증권(종합/토론/뉴스·공시…), 토스(패널 편집) | 홈 탭이 길어지면 "한마디 · 성적표 · 보유 · 일지" 스티키 칩. 패널 편집은 하지 않음(11명 카드엔 과함) |
| P5 | **상태 메시지 + 타임라인** | 지금 상태 한 줄이 최상단, 그 아래 날짜별 게시물(상대 시간·액션 행) | Threads, X, StockTwits, NBA PLAYER NEWS, Twitch 상태 배너 | "오늘의 한마디"를 고정 게시물 스타일(날짜·시장 상태 배지)로 최상단 → 과거 한마디 타임라인(최신순, 날짜 라벨) |
| P6 | **고정/하이라이트** | 대표 콘텐츠를 헤더 바로 아래 고정 | LinkedIn 스페셜, Instagram 하이라이트, YouTube 추천 영상, Reddit Trophy Case | 원형 하이라이트 3~4개: "명장면" "최악의 하루" "라이벌" "딥스크린 적중" — 각각 가로 스와이프 카드 뷰 |
| P7 | **성적표 표 + 기간 토글** | 같은 지표를 30d/전체, 시즌/통산으로 재계산해 보여줌. 승률은 분자/분모 병기 | VLR SPAN(30d/60d/90d/All), MLB(시즌/통산, Batting/Pitching), Binance(29/36), Zulu 무역 실적 | 성격 성적표: 손절 원칙 지킴률 12/15(80%) · 물타기 3회/한도 5 · 본전 도달 후 팔음 4 / 들고 감 3 · 딥스크린 사용 9회·적중 6 — 30일/전체 토글 |
| P8 | **신뢰·리스크 표시** | 위험 점수, Loss, MDD, 갱신 주기, 인증 마크로 "숫자를 왜 믿는지"를 알려줌 | Zulu(위험 3·ZuluRank), Binance(MDD·"1~2시간마다 갱신"), Zulu Leaders(Loss 열), 치지직 인증 마크 | 헤더에 "모의투자 · 실데이터 · 매일 00:00 갱신" 작은 라벨 + 최대낙폭(MDD) 1개 + 최대 물타기 깊이. 법적 문구는 푸터 한 줄로 접기 |
| P9 | **랭킹·라이벌·관계** | 순위·비교·"다른 사람들" 탐색으로 페이지 밖으로 연결 | eToro Trending, Zulu Rank, 토스 주간 프로필 랭킹, Binance Compare, NBA Explore more players, SOOP 열혈팬 | "11명 중 N위" 배지 + 라이벌 구도 카드(탑승이 vs 줍줍이: 수익률·MDD 2중 바) + 하단 "다른 트레이더" 가로 스크롤 |
| P10 | **로그/일지 목록** | 최근 N건을 표/카드로, 클릭하면 상세 | NBA LAST 5 GAMES, Liquipedia Recent Matches, SOOP 게시판, 치지직 VOD, Binance Position History | 날짜별 거래 일지: 날짜 헤더 → 매수/매도/관망 태그 + 종목 + 이유 1~2줄. **관망도 로그로** 남김. 표는 모바일에서 카드로 변환 |

공통 모바일 처리(Zulu 390 확인): 탭·기간 선택기는 가로 스크롤, 표는 좌우 스크롤 또는 카드 변환, 법적 푸터는 길게 붙임(우리는 접기). 상단 "뒤로" 버튼 + 브레드크럼 대신 캐릭터 이름.

---

## 3. 시안 방향 5개

### 시안 A — "트레이더 인스타" (SNS 타임라인형)
- **한 줄 컨셉**: 캐릭터를 팔로우하고 싶은 '계정'처럼. 오늘의 한마디가 곧 피드.
- **섹션 순서**: 헤더(이모지 아바타·별명·유형 배지·말투 인용·시작일/게시물 수) → 고정 "오늘의 한마디"(날짜·시장 상태 배지·본문·조회 없음) → 하이라이트 원 4개(명장면/라이벌/딥스크린/월스트) → 수치 3타일(총자산·수익률·승/패) → 탭(한마디/일지/성적표) → 한마디 타임라인(날짜 라벨 + 짧은 글 + 그날 손익 작게) → 라이벌 카드 → 다른 트레이더 가로 스크롤 → 고지
- **모바일 고려**: 390px에서 아바타 56px, 이름 20px, 타임라인 카드는 패딩 16px·본문 15px. 탭은 sticky. 타임라인 무한 스크롤(하루 1건이므로 30일치 먼저).
- **참고 근거**: Threads https://www.threads.com/@mosseri · Instagram https://www.instagram.com/nasa/ · X https://x.com/elonmusk · LinkedIn https://www.linkedin.com/in/williamhgates/ · Twitch https://www.twitch.tv/lck
- **차별점**: 유일하게 '말'이 먼저 오는 시안. 숫자는 3타일로 줄이고 성적표는 탭 안으로 내려감 → "물리는 방식"을 **어조**로 전달.

### 시안 B — "명함" (트레이더 카드/수익 인증형)
- **한 줄 컨셉**: 수익률과 곡선을 크게, 나머지는 증빙. 카피트레이딩 리더 페이지의 한국 주식판.
- **섹션 순서**: 헤더(이모지·별명·유형·"모의투자 · 매일 갱신" 라벨) → 대형 수익률(+12.4% · +1,240,000원) + 기간 탭(30일/90일/전체) → 수익 곡선 → 지표 그리드(승률 7/12 · 평균 보유일 · MDD · 최대 물타기) → 보유 종목 리스트(종목·비중·손익) → 탭(거래 내역/성적표/한마디) → 라이벌 비교 바 → 다른 트레이더 → 고지
- **모바일 고려**: 곡선은 390×180, 기간 탭은 세그먼트 컨트롤. 지표 그리드 2×2. 보유 종목은 행 아코디언(탭하면 이유).
- **참고 근거**: Binance https://www.binance.com/en/copy-trading/lead-details/5088003644702434561 · Zulu https://www.zulutrade.com/ko-KR/leader/Safe_Invest · eToro https://www.etoro.com/discover/people/ · 토스 https://tossinvest.com/feed
- **차별점**: 숫자가 먼저 오는 유일한 시안. 11명 카드 리스트와 스타일이 연속되어 "랭킹 → 상세" 흐름에 가장 자연스러움. 단, "수익률 = 실력" 인상과 MDD·Loss를 같이 보여야 한다는 과제가 있음.

### 시안 C — "선수 기록카드" (성적표 중심)
- **한 줄 컨셉**: 스포츠 선수 페이지처럼 성적·어워즈·최근 5경기. "성격 성적표"를 주인공으로.
- **섹션 순서**: 히어로(이모지 큰 아바타·별명·유형·"11명 중 3위"·시즌 라벨) → 핵심 3타일(수익률·승/패·평균 보유일) → **성격 성적표**(손절 지킴률 게이지·물타기 게이지·본전 후 팔음/들고 감 분할 바·딥스크린 사용/적중) + 30일/전체 토글 → 어워즈·뱃지(이번 주 최고 손절, 최장 보유, 딥스크린 적중왕) → LAST 5 TRADES(날짜·종목·매수/매도·손익·Result) → PLAYER NEWS형 일지(날짜+제목+요약) → 연도별/주차별 Bio → 라이벌 → 다른 트레이더
- **모바일 고려**: 성적표는 세로 게이지 4개(라벨 위·막대 아래), 분할 바는 폭 100%. LAST 5는 2열 카드. 토글은 상단 sticky 아래.
- **참고 근거**: NBA https://www.nba.com/player/2544/lebron-james · MLB https://www.mlb.com/player/shohei-ohtani-660271 · VLR https://www.vlr.gg/player/458/chronicle · Liquipedia https://liquipedia.net/leagueoflegends/Faker · Reddit https://www.reddit.com/user/DeepFuckingValue/ · 네이버 컨센서스 게이지 https://m.stock.naver.com/domestic/stock/005930/total
- **차별점**: 성격 성적표가 첫 화면에 있는 유일한 시안. "대부분 물리는데 물리는 방식이 다르다"를 **측정값**으로 보여줌. 콘텐츠 축에 가장 직결.

### 시안 D — "11인 사전" (캐릭터 도감/인물 소개형)
- **한 줄 컨셉**: 게임 캐릭터 상세 페이지처럼 인물 소개·대사·관계도. 팬덤형 소비.
- **섹션 순서**: 상단 유형 칩 띠(전체/포모형/손절형/세일형/분석형…) → 캐릭터 헤더(이모지 초대형·별명·유형·**대사 큰 타이포** "조금만… 조금만 더 보자") → 프로필 항목 표(시작일·주 거래 횟수·선호 시가총액·리스크 성향·별명 뜻) → "같은 뉴스, 이 트레이더의 반응" 3장 가로 스크롤(뉴스 제목 + 반응 한 줄 + Bullish/Bearish 라벨) → 라이벌 구도 카드(대상 이모지 + 상대 전적) → 성적 요약(접힘) → 이전/다음 캐릭터 스와이프 → 고지
- **모바일 고려**: 이모지 96px, 대사 22px 세리프 없이 Pretendard SemiBold. 뉴스 반응 카드는 스냅 스크롤(80% 폭). 하단 이전/다음은 큰 버튼 2개(엄지 도달권).
- **참고 근거**: 스타레일 https://hsr.hoyoverse.com/ko/character · 프로젝트 세카이 https://pjsekai.sega.jp/character/index.html (구조 미확인) · SOOP https://www.sooplive.com/station/legendhyuk · 치지직 https://chzzk.naver.com/8b3e8e3a13201cff0836c69cfab62f45 · StockTwits 반응 피드 https://stocktwits.com/symbol/AAPL
- **차별점**: 뉴스 반응 피드와 라이벌 구도가 본문에 들어 있는 유일한 시안. 숫자·일지는 뒤로 → "11명을 둘러보는" 탐험형 소비에 맞음.

### 시안 E — "매매 일기" (일기/로그 중심형)
- **한 줄 컨셉**: 하루 단위로 읽는 거래 일기. 달력에서 날짜를 고르면 그날의 판단이 펼쳐짐.
- **섹션 순서**: 헤더(이모지·별명·유형·오늘 한마디 한 줄) → **수익 달력**(날짜 셀에 손익 색, 오늘 표시) → 선택 날짜 제목(12/19 금 · +2.1%) → 그날 한마디 → **거래 타임라인**(09:12 매수 삼성전자 — 이유 1줄 / 11:05 관망 — 이유 1줄 / 15:20 매도 — 이유 1줄) → 그날 보유 종목 스냅샷(비중 바) → 날짜 이동(이전/다음) → 성적표 요약(접힘 아코디언) → 라이벌 → 고지
- **모바일 고려**: 달력은 7열 390px 꽉 채움(셀 44px). 타임라인은 세로 라인 + 시간 라벨. 날짜 이동은 하단 고정 바. 성적표는 기본 접힘.
- **참고 근거**: NBA PLAYER NEWS https://www.nba.com/player/2544/lebron-james · Liquipedia Recent Matches https://liquipedia.net/leagueoflegends/Faker · Zulu 수익 달력 https://www.zulutrade.com/ko-KR/leader/Safe_Invest · Binance Position History https://www.binance.com/en/copy-trading/lead-details/5088003644702434561 · SOOP 게시판 https://www.sooplive.com/station/legendhyuk · 치지직 VOD https://chzzk.naver.com/8b3e8e3a13201cff0836c69cfab62f45
- **차별점**: 날짜가 탐색 축인 유일한 시안. "관망"을 포함해 **판단 과정**을 읽게 함 → 신뢰·재미 둘 다. 대신 첫 화면에 요약 숫자가 약해 헤더에 3타일을 붙여야 함.

**추천 조합**: 기본 뼈대는 **B(명함)**의 헤더+3타일+곡선을 쓰되, 두 번째 화면(탭)을 **C의 성적표**와 **E의 일지**로 나누고, 첫 화면 최상단에 **A의 오늘의 한마디**를 고정. **D의 뉴스 반응 카드**는 라이벌 섹션 앞에 3장만 노출.

---

## 4. 출처 목록

### 확인됨 (28)
1. eToro Discover People — https://www.etoro.com/discover/people/
2. eToro Pro Investor — https://www.etoro.com/copytrader/popular-investor/
3. ZuluTrade Leaders — https://www.zulutrade.com/ko-KR/leaders
4. ZuluTrade 리더 상세 — https://www.zulutrade.com/ko-KR/leader/Safe_Invest (데스크톱·모바일)
5. Binance 카피트레이딩 — https://www.binance.com/en/copy-trading
6. Binance 리드 상세 — https://www.binance.com/en/copy-trading/lead-details/5088003644702434561
7. StockTwits 유저 — https://stocktwits.com/OptionsHawk
8. StockTwits 종목 — https://stocktwits.com/symbol/AAPL
9. TradingView 유저 — https://www.tradingview.com/u/David_Perk/
10. Reddit 유저 — https://www.reddit.com/user/DeepFuckingValue/
11. 토스증권 피드 — https://tossinvest.com/feed (모바일)
12. 토스증권 종목 — https://tossinvest.com/stocks/005930 (모바일)
13. 네이버페이증권 종목 — https://m.stock.naver.com/domestic/stock/005930/total (모바일)
14. 네이버페이증권 토론방 — https://m.stock.naver.com/domestic/stock/005930/discuss (모바일)
15. X 프로필 — https://x.com/elonmusk
16. Threads — https://www.threads.com/@mosseri
17. Instagram — https://www.instagram.com/nasa/
18. LinkedIn — https://www.linkedin.com/in/williamhgates/
19. YouTube 채널 — https://www.youtube.com/@andreijikh
20. 치지직 채널 — https://chzzk.naver.com/8b3e8e3a13201cff0836c69cfab62f45
21. SOOP 방송국 — https://www.sooplive.com/station/legendhyuk
22. Twitch — https://www.twitch.tv/lck
23. 붕괴: 스타레일 캐릭터 — https://hsr.hoyoverse.com/ko/character (텍스트 일부)
24. Liquipedia Faker — https://liquipedia.net/leagueoflegends/Faker
25. VLR.gg 선수 — https://www.vlr.gg/player/458/chronicle
26. MLB 선수 — https://www.mlb.com/player/shohei-ohtani-660271
27. NBA 선수 — https://www.nba.com/player/2544/lebron-james
28. 자루 홈 — https://jaroo.kr/home (모바일)

### 부분 확인 (2)
29. Wall Street Survivor — https://www.wallstreetsurvivor.com/ (랜딩만, 리더보드 404·로그인)
30. HowTheMarketWorks — https://www.howthemarketworks.com/ (랜딩만, 랭킹 로그인)

### 미확인 (11)
31. moomoo 커뮤니티 — https://www.moomoo.com/community (404, 앱 전용)
32. Webull 커뮤니티 — https://www.webull.com/community (404, 앱 전용)
33. NAGA — https://naga.com/copy-trading (403)
34. Bybit 카피트레이딩 — https://www.bybit.com/en/copy-trading/ (홈으로 리다이렉트)
35. Robinhood Social — https://robinhood.com/us/en/ (내비 항목만 확인)
36. 키움 영웅문 커뮤니티 — campus.kiwoom.com (DNS 실패)
37. 인베스팅닷컴 전략/작가 — kr.investing.com/strategies · investing.com/strategies · /authors (404)
38. 프로젝트 세카이 캐릭터 — https://pjsekai.sega.jp/character/index.html (열림, JS 렌더링으로 구조 추출 불가)
39. 원신 캐릭터 — https://genshin.hoyoverse.com/ko/character (404)
40. FPL / PL 선수 — https://www.premierleague.com/players/2514/Mohamed_Salah/overview (쿠키 벽) · https://fantasy.premierleague.com/ (로그인)
41. 스타티즈 — https://statiz.sporki.com/ (DNS 실패)
42. Investopedia Simulator — https://www.investopedia.com/simulator/ (봇 차단)
43. 토스증권 개인 프로필 — 로그인 필요 (URL 미확인)
