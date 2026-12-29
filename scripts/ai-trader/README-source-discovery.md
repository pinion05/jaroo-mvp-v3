# 소스별 AI 트레이더 발굴 파이프라인 (issue #369 멀티소스 v1)

## 인격 에이전트 11인 (2026-12-16 캐릭터 기획)

데모 7인(소스 1개 = 캐릭터 1개)과 나란히 돈다. **`personas.mjs`** 가 11인의 카드·소스 조합·규칙(확률)·딥스크린 등급을
데이터로 들고 있고, **`discipline.mjs`** 이 규칙 발화 → 주사위 → 강제 지시를 만든다. 규칙 확률은 카드 문장과 주사위가
같은 수치를 쓴다(단일 소스). 왜 주사위인가는 `experiments/2026-12-20-prompt-behavior-fidelity.md` 참고 —
카드에 "30%만 지킨다"고 써도 실측은 47~100%로 눌리고, **양쪽 분기를 모두 강제**해야 실측 = 주사위 확률이 된다.

```
소스 fetch(자기 소스 + 공통 뉴스) → 뉴스에 종목코드 표기 → ②흥미(LLM)
  → 딥스크린(등급: 자주/가끔/거의 안 씀 — 1턴·월 상한 + "쓰는 순간" 트리거)
  → 규칙 발화(손절·익절·본전·기한·물타기·이유 소멸·악재/배당 삭감 공시) → 주사위 → 오늘의 결정
  → ⑤결정(LLM, 이유·말투) → applyDirectives(실행 계층이 보장) → 체결 → 판단 로그(fact.rule·deepscan·signals)
```

- 실행: `node scripts/ai-trader/run-turn-live.mjs --character p-topsungi [--skip-scan] [--dry-run]` · 전체: `bash scripts/ai-trader/run-personas.sh`
- 생성물(수정 금지, `UPDATE_GOLDEN=1 node --test scripts/ai-trader/test/persona.test.mjs` 로 재생성):
  `packages/ai-trader/src/persona-seeds.generated.ts`(시드, 전원 1,000만원) · `src/lib/ai-trader/persona-agents.generated.ts`(웹 표시용)
- 보고서에 없는 수치는 `personas.mjs` 의 `// 잠정` 주석 위치(줍줍이·그림이·뚝심이·다람이·메뚜기 손절선, 본전 근처 확률).
- 데이터 한계: 배당 소스는 공시 사실만(배당금·배당락일 없음), 테마 분류는 없다(메뚜기는 급등 목록 + 뉴스 공동 언급으로 읽는다).

## 소스 레지스트리 (v3 — `sources.mjs`, #394·#395)

**소스 정의는 `scripts/ai-trader/sources.mjs` 하나다.** 라이브 러너(`run-turn-live.mjs`)·덤프 빌더
(`dump-builder.mjs`)·흥미 지시문(`turns.mjs`)·일일 스크립트의 레거시 소스 목록이 모두 여기를 본다.
그전에는 소스가 일곱 곳에 흩어져 있었고, 마지막 `else` 분기가 재무 전용이라 새 소스의 fetch 분기를
빠뜨리면 재무 데이터를 다른 이름으로 내보내는 일이 에러 없이 일어났다(2026-12-01 조사).

**캐릭터가 어떤 소스를 읽는지는 `turns.mjs` 의 `PERSONAS[표시명].sources` 배열이 소유한다.**
예전의 1소스=1캐릭터 결합(label·slug)은 `--source` 레거시 모드 호환용으로만 남아 있다.

| 키 | 레거시 1:1 캐릭터(label·slug) | 소스 | fetch (전부 krchart `/api/screener` 계열은 `KRCHART_BASE_URL`) |
|---|---|---|---|
| `chart` | 차트콕 · `chart-cok` | 차트 패턴 점수 상위 | `?top=25&direction=bullish&sort=rank` + `top=15&direction=bearish` |
| `news` | 뉴스콕 · `news-cok` | 네이버 메인뉴스 50건 | `NEWS_BASE_URL/api/news?fresh=1&limit=20&page=1..3` |
| `finance` | 재무콕 · `finance-cok` | 재무 스코어 상위 30 | `FINANCE_BASE_URL/api/scores/rank?top=30` |
| `volume` | 거래량콕 · `volume-cok` | 평소(20일 평균) 거래량의 **배율 순** | `?top=30&sort=volume&min_vr=5&min_value=300` (krchart#1) |
| `drop` | 급락콕 · `drop-cok` | **전일 대비 급락폭 순** | `?top=30&sort=change_asc&max_change=-5&min_value=300` (krchart#1) |
| `disclosure` | 공시콕 · `disclosure-cok` | 공시 점수 호재 상위 25 + 악재 하위 10 | `DISCLOSURE_BASE_URL/api/scores/rank?top=25&days=10&min_score=1` + `sort=asc` (dart-disclosure-crawler `:8089`) |
| `community` | **탑승이(p-topsungi)·메뚜기(p-mettwigi)만** — 공통 아님 | 토스증권 종목토론방 상위 20종목(핫 TOP10 ∪ 실시간 인기 TOP10)의 **LLM 민심 요약** + 타 소스 종목 **조회** | `COMMUNITY_BASE_URL/api/morning` → 종목별 `/api/comments?sort=RECENT&pages=5`, 조회는 `/api/lookup?codes=` (tossjongto `https://pop-os.tailcff214.ts.net:18791`) → `community-summary.mjs` 가 solar-mini 로 요약 |

- **커뮤니티 민심(`community`, 2026-12-29)** — 네이버 뉴스 50건과 같은 책임 분리: tossjongto(Python, 단일 파일)는 **원문 게시글만** 제공하고,
  LLM 요약은 jaroo 안 `community-summary.mjs` 가 한다. **공통 피드가 아니다** — 콘셉트상 커뮤니티를 읽는 트레이더의 자기 소스다:
  - **탑승이(포모형)** `["volume", "chart", "community"]` — "물리면 '다들 아직 들고 있대' 커뮤니티 글을 찾아 읽으며 버틴다" → 핫 순위·민심이 열차 판단·버팀의 근거
  - **메뚜기(테마 순환형)** `["surge", "community"]` — 오늘 개미가 어디에 몰리는지(핫 순위)로 대장주·2등주, '과열'은 끝물 신호
  - 나머지 9인은 뉴스 공통만 본다(`personaSources()` = `[자기 소스, "news"]`). 배치를 바꾸려면 `personas.mjs` 의 `sources` 만.
  - **조회(lookup) 모드** — 패턴분석기(krchart `/api/analyze?symbol=`)의 `completeChartLookup` 과 같은 자리. 커뮤니티를 가진 트레이더의 턴에서
    `communityLookupTargets()` 로 뽑은 코드(**보유 → 자기 소스 후보 각 8 → 뉴스 종목**, 상한 24·`COMMUNITY_LOOKUP_MAX`)를 tossjongto `/api/lookup?codes=` 에 넣어
    (KR 6자리는 ISIN 유도·네트워크 0회, 이름은 아카이브→검색) 그 종목의 민심만 요약한다 → `completeCommunityLookup(sourceData, targets)` → `sourceData.communityLookup`.
    보이는 곳은 셋: **`[커뮤니티 민심 — 내 후보·보유 종목 조회]` 섹션**(줄당 tone·긍/부정·키워드·사건·요약, 인용 `community:조회N`) / 보유 증거 줄 `[커뮤니티] 민심 공포(10/20) · 키워드` /
    `[뉴스 종목 — 내 소스로 확인]` 줄. 섹션을 넣은 이유: 2026-12-29 첫 드라이런에서 보유 0 계좌엔 조회 결과가 보일 자리가 없어 7픽이 전부 `volume:N` 만 인용했다.
  - 프롬프트 `prompts/community-sentiment.txt`(10회 튜닝 최종안 v8) + 코드 가드 4개(무투자 분기·키워드 3개/금지어·key_event 채움·tone 계산).
  - 캐시 `output/community-summary-cache/<KST 날짜>/<subjectId>.json` — 글 해시 일치 또는 TTL(`COMMUNITY_CACHE_TTL_MIN` 180분) 내 재사용 → 같은 날 여러 턴이 돌아도 LLM 은 종목당 1회. 핫 피드에 있는 종목은 조회에서 요약 전에 제외.
  - 비용 실측(2026-12-29): 핫 20종목·55건씩 **$0.0019·약 2분(콜드)**, 조회 4종목 **8초·$0.00014**(캐시 3·LLM 1), 캐시 히트만이면 0원·수십 ms. 추론 모델(deepseek-v4.1-flash)로 돌리면 종목당 $0.01·2분이라
    기본은 `upstage/solar-mini-4-5`(reasoning 끔·2,000 토큰) — `AI_TRADER_COMMUNITY_MODEL` 로 바꿀 수 있다.
  - 실패 정책: 기본은 **빈 블록 + 사유**(턴을 죽이지 않는다), `COMMUNITY_SOURCE_REQUIRED=1` 이면 throw. 맥미니 일일 턴도 tailnet HTTPS 게이트(18791)로 조회한다.
  - **시간 예산** `COMMUNITY_HOT_BUDGET_MS` 180초 · `COMMUNITY_LOOKUP_BUDGET_MS` 240초 — Toss 업스트림이 느려도 일일 스크립트 턴 타임아웃(900초)을 침범하지 않게
    시작하지 않은 종목은 건너뛴다(시작한 종목은 끝까지). 맥미니 실측(2026-12-29 드라이런): 콜드 캐시에 핫 156초 + 조회 196초 = 5.9분/턴 6.5분.
- 거래량·급락 덤프의 각 행: `거래량 배율 vr20배 · 평균 초과 N일 연속 · 전일 ±x% · 거래대금 · 종가 · 추세 · 대표 패턴`.
  `vr20` = 최근 봉 거래량 ÷ 직전 20봉 평균(krchart#1). 기준은 2026-12-01 전종목 실측 — 배율 5배 이상·
  거래대금 3억 이상 54종목, −5% 이하·3억 이상은 날마다 다르다(`sources.mjs` 의 `VOLUME_PARAMS`·`DROP_PARAMS`).
- **응답 가드**: 구버전 krchart는 모르는 정렬·필터를 에러 없이 무시한다. fetch 는 `vr20`·`vol_streak`·
  `change_pct` 조건을 검사해 어긋나면 **throw** 한다("krchart#1 배포·재스캔 필요") — 엉뚱한 기본 랭킹이
  조용히 들어가는 사고를 막는다.
- 장중 스캔이면 `vr20` 이 낮게 나온다(최근 봉 미완성). 일일 스크립트는 16:10 장후 스캔 반영을 기다린 뒤 돈다.

### 캐릭터→소스 조합 (thin)

캐릭터는 소스 1~N개를 조합할 수 있다. 소스는 여러 캐릭터가 공유한다.

- **선언**: `PERSONAS[표시명].sources = ["chart", "news"]` — 배열 순서가 덤프 블록 순서다.
- **덤프**: 단일 소스는 기존 포맷 그대로(헤더 없음), 다중 소스는 `## 소스 — title [key]` 헤더로 구분.
- **fetch**: `fetchSources(sources)` 가 병렬로 모아 `sourceData`·`nameToCode`·`priceOf` 를 병합한다.
  `nameToCode` 는 선언 순서 우선, `priceOf` 는 앞 소스가 null 이면 다음 소스로 폴백.
- **실행**: `--character <slug>` — API 의 `displayName` 으로 `PERSONAS` 를 찾아 그 `sources` 를 그대로 사용.
  `--slug` 는 `--character` 별칭. `--source <키>` 는 레거시 1:1 모드(daily.sh 호환)로 남아 있다.
- **추가 절차**: 새 캐릭터 = `PERSONAS` 카드(+`sources`) + `characters.ts` 시드. 새 소스 = `SOURCES` 항목 +
  쓰는 카드의 `sources` 에 추가. `label`·`slug` 는 `--source` 레거시용이라 신규 소스는 없어도 된다.

```bash
node scripts/ai-trader/sources.mjs                   # chart news finance volume drop disclosure
node scripts/ai-trader/sources.mjs --labels          # 레거시 1:1 매핑만: chart=차트콕 …
node scripts/ai-trader/run-turn-live.mjs --source volume      # 레거시(단일 소스)
node scripts/ai-trader/run-turn-live.mjs --character news-cok # 캐릭터 소스 조합 사용
```

> 새 소스 조합 캐릭터를 daily.sh 에서 돌리려면 일일 스크립트의 루프를 `--source` 목록이 아니라
> 캐릭터 slug 목록(`GET /v1/characters` 또는 캐릭터 레지스트리)으로 바꿔야 한다. 현재 daily.sh 는
> 아직 `--labels` 의 레거시 소스 목록을 돈다.

`test/sources.test.mjs` 가 `PERSONAS.sources ↔ SOURCES ↔ characters.ts 시드` 일치를 검증한다.
모르는 `--source`/소스 키는 후보를 나열하며 throw 한다.

> `discovery.mjs`·`run-pipeline.mjs`(아래 v1/v2 데모 경로, 웹 3002 필요)는 레지스트리를 쓰지 않는 **레거시**다.
> 차트·뉴스·재무 세 소스만 알고, 거래량·급락은 모른다. 라이브 일일 턴은 `run-turn-live.mjs` 경로만 쓴다.

## v2 덤프 빌더 (2.5a — [시안 v2](../../docs/superpowers/specs/2026-11-19-ai-trader-multiturn-loop-design.md) §4)

`dump-builder.mjs`는 ②흥미 선정 턴과 ⑤매매 결정 턴이 **바이트 단위로 공유하는** 반고정층
(소스 블록 + 보유종목 섹션)을 조립한다. 같은 입력 → 항상 같은 바이트(sha256 검증, 골든 테스트).

```bash
node scripts/ai-trader/dump-builder.mjs --self-test                       # 해시 안정성 확인
node --test scripts/ai-trader/test/dump-builder.test.mjs                  # 골든 6종
node scripts/ai-trader/dump-builder.mjs --source chart \
  --source-snapshot output/discovery-source-YYYYMMDD-HHMM.json \
  --holdings holdings.json --as-of 2026-11-19 --out output/dump-chart.md
node scripts/ai-trader/dump-builder.mjs --source chart --source news \
  --source-snapshot output/sources-snapshot.json --holdings holdings.json --as-of 2026-11-19
```

- holdings.json: paper-trade 장부 스냅샷(code/name/quantity/avgPriceKrw/currentPriceKrw/openedAt/thesis.entryReasons)
- 보유종목 오늘 증거는 `withEvidence()`가 이미 수집한 소스 데이터에서 뽑는다(추가 호출 없음):
  [차트] 상위 후보 등장/이탈 · [재무] 랭크/권외 · [뉴스] 언급 N건/언급 없음
- **뉴스 종목 — 내 소스로 확인**(인격 에이전트만, `run-turn-live.mjs`): 뉴스는 모두가 공통으로 보는 후보 풀이다.
  `extractNewsStocks()`가 오늘 50건에서 종목을 뽑고(유니버스 전체 이름표 · 경계 규칙은 코드 표기와 같음 ·
  2글자 이름은 잘 아는 종목만 · 언급 많은 40개), `serializeNewsStocksSection()`이 **이 트레이더의 소스로만** 확인한 줄을 싣는다.
  패턴 점수는 차트를 보는 트레이더(탑승이·돋보기·칼같이·그림이)의 블록에만 나온다. 소스 블록(상위 N개)은 그대로이고,
  fetch 가 함께 받는 조회용 전체 리스트(`chartLookup` · `financeLookup` 1000 · `disclosureLookup` 1000 · `dividendLookup` 전체)에서
  코드를 찾는다 — 리스트 밖은 "1000위 밖"처럼 사실대로 적는다. 차트 조회용은 API 상한인 종합 순위 상위 500인데, 뉴스 상위 종목
  (대형주·증권사)은 패턴 순위가 대부분 그 밖이다. 그래서 차트를 보는 트레이더는 블록을 만들기 전에 `completeChartLookup()`이
  **상위 500 밖인 뉴스 종목을 실시간으로 분석**해 조회 리스트에 채운다(`live: true`) — `/api/analyze`를 스크리너 고정 파라미터
  (`CHART_SCREENER_PARAMS`)로 부르고, 종합 점수는 `screenerRank()`(krchart 와 같은 식, 저장 행 500/500 일치), 거래량은
  `/api/fchart` 일봉으로 `volumeStats()`(krchart 와 같은 정의) 계산. 종목당 약 0.1~1.5초, 4개 동시. 전체 순위는 모르니 "상위 500 밖".
  거래량·급락·급등은 자기 상위 목록에 없으면 차트 조회 리스트의 배율·등락으로 말한다(차트를 함께 받는 트레이더만).
  뽑은 종목 수는 출력 json 의 `newsStocks` 에 있다.
  ```
  ## 뉴스 종목 — 내 소스로 확인
  [1] SK하이닉스(000660) · 기사 1,4,9(3건) · [거래량] 배율 1.20배 · 평균 초과 0일 · 전일 -1.50% · [차트] 패턴 종합 78.2점(전체 127위) · 하강 쐐기(상승·확정 81.0) · 상승 우위 85.8 · 상승 정배열 · MA20 위
  ```

---

2026-11-19. 캐릭터 3인이 **각각 다른 데이터 소스만** 보고 종목을 발굴하고, 긍정 픽에
딥스캔을 돌린다. **2026-11-21 스펙 v2부터 딥스캔은 '조언'이다 — 라이브 매매 경로(`run-turn-live.mjs`)
에는 성향 게이트(45/50/55)가 없고**, 페르소나 LLM이 조언 블록(`turns.mjs` `renderAdviceBlock` —
"이것은 조언이다. 최종 결정은 당신이다")을 받아 최종 결정한다. 아래 문턱 표는 레거시 draft5
파이프라인(`run-pipeline.mjs`)의 **정보용 라벨**로만 남아 있다(#399 결정). 기존 뉴스 단일 소스
(소심이/돌진이/배당콕) 파이프라인은 그대로 두고, 새 세트가 나란히 돈다.

```
[뉴스콕]  네이버 메인뉴스 50건 (:13020)  ──┐
[차트콕]  차트 패턴 점수 상위 (:13100)    ──┼─→ 페르소나 렌즈 재해석(LLM) ─→ 긍정/부정 픽
[재무콕]  재무 스코어 상위 (:8088)        ──┘         (인사이트 + json)        │
                                                                        딥스캔 (jaroo /api/deepscan)
                                                                                │
                                   (라이브) 조언 블록 → 페르소나 LLM 결정
                                   (레거시 draft5) 문턱 라벨 + sizing → draft5-source-live.json
```

## 캐릭터

| 캐릭터 | 소스 | 성향 | 레거시 draft5 문턱(hero, 정보용) |
|---|---|---|---|
| 뉴스콕 | `news` — 네이버 메인뉴스 50건 | 속보 중독. 이슈·수급 모멘텀. 뉴스에 없으면 관심 밖 | 45 |
| 차트콕 | `chart` — krchart 상승 25 + 하락 15 후보 | 패턴·추세만 믿음. 그림 지저분하면 상승 후보도 거름 | 50 |
| 재무콕 | `finance` — dart-fs 재무 스코어 상위 30 | 숫자만 믿음. 총점 높아도 구멍(F-Score·성장성) 있으면 경계 | 55 |

"상위 후보를 페르소나 렌즈로 재해석"이 핵심 동작이다 — 순위를 그대로 통과시키지 않는다.
예(재무콕 실측): 총점 98.9 크리에이츠를 "성장성 15로 상위권 최저 — 성장 정체가 총점에 가려진
구멍"으로 부정 분류, 유비쿼스(총점 91)는 "F-Score 8에 건전성 25 — 점수 대비 속이 단단하다"로 긍정.

## 데이터 소스

| 소스 | 엔드포인트 | 비고 |
|---|---|---|
| 뉴스 | `GET :13020/api/news?limit=50&fresh=1` | naver-mainnews-crawler (Rust, systemd `naver-news-demo`) |
| 차트 | `GET :13100/api/screener?top=25&direction=bullish&sort=rank` (+ `bearish`) | krchart — 후보에 `top_score`·패턴·목표/손절 포함 |
| 재무 | `GET :8088/api/scores/rank?top=1000` | dart-fs-crawler 커밋 `cd5e68b` — 2,094종목 채점, 첫 요청 ~11s 후 캐시. **매일 04:30 전체 재수집**(dart-fs-crawler `deploy/` 의 systemd 타이머 `dart-fs-refresh.timer`) · `generated_at`이 24시간을 넘으면 fetch가 throw — 어제 데이터를 오늘 자료로 쓰지 않는다(#400) |

차트·재무 픽은 후보 행에서 종목코드가 확정되어 딥스캔에 직결된다. 뉴스 픽은 기존처럼
`instrument-universe.json` 이름 해석을 거친다.

## 사용

```bash
# 발굴만 (LLM 3회, ~$0.004)
node scripts/ai-trader/discovery.mjs
node scripts/ai-trader/discovery.mjs --only chart            # 단독 실행
node scripts/ai-trader/discovery.mjs --bullish 25 --bearish 15 --finance-top 30

# 레거시 draft5 파이프라인 (발굴 → 딥스캔 → 문턱 라벨 → AI 일기) — web(3002)+crawler(3040) 기동 후
# (라이브 매매는 run-turn-live.mjs — 게이트 없음, 딥스캔은 조언)
PORT=3002 npm run dev                                        # 별도 터미널
CHAR_SET=source node scripts/ai-trader/run-pipeline.mjs      # → public/ai-trader/draft5-source-live.json
node scripts/ai-trader/run-pipeline.mjs                      # 기존 세트(소심이/돌진이/배당콕) — 그대로
```

산출물:
- `scripts/ai-trader/output/discovery-source-{stamp}.{json,md}` — 발굴 결과(소스 원본 후보 + 3인 인사이트·픽)
- `public/ai-trader/draft5-source-live.json` — 풀 결과(문턱 라벨·딥스캔 리포트·일기). 상태는 `draft5-source-live.status.json`

## 구현 메모

- **`sources.mjs` — 소스 레지스트리(v3).** 소스별 정의와 라이브 fetch 어댑터·HTTP 헬퍼(`j`)·krchart 종가
  캐시(`quoteClose`)가 여기 있다. `run-turn-live.mjs` 에는 소스 분기가 없다 — `SRC.fetch()` 한 번으로
  `{ sourceData, nameToCode, priceOf, log }` 을 받는다. `dump-builder.mjs` 의 직렬화·카운트·증거도 여기를 본다
  (`serializeNewsBlock` 등 세 export 는 호환용 재export).
- `discovery.mjs` — (레거시 v1) 소스 어댑터(news/chart/finance) × 캐릭터 프롬프트. jaroo_characters.js와
  같은 기계(system 고정 + 후보 블록 + 꼬리 캐릭터 지시). 차트/재무 픽의 `"이름(코드·시장)"` 통째
  반환에 대비해 3단계(정확명→괄호 제거→코드 추출) 매칭으로 코드를 확정한다.
- 재무 소스는 `/api/scores/rank` 실패 시 `/tmp/all_scores.tsv` 스냅샷으로 폴백한다(휘발성 — API가 정규 경로).
- `run-pipeline.mjs` — `CHAR_SET=source`로 소스 세트 활성화. 딥스캔 대상은 캐릭터 라운드로빈으로
  뽑아 상한(12) 잘림이 특정 캐릭터에 몰리지 않게 한다. 일기 프롬프트는 소스별 근거(뉴스 헤드라인 vs
  패턴/재무 숫자)를 인용하도록 분기한다.
- 레거시 draft5의 문턱 라벨/sizing 규칙은 기존과 동일(문턱 +25↑ 큰 비중, +10↑ 중간, 그 외 반 티켓).
  **라이브 매매(`run-turn-live.mjs`)에는 이 게이트가 없다** — 딥스캔 결과는 조언 블록으로만 들어가고
  매수/보류는 페르소나 LLM이 정한다(스펙 v2 §0, #399). 문턱을 라이브에 다시 넣으려면 별도 이슈로.
