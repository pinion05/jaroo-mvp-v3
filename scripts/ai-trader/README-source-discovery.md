# 소스별 AI 트레이더 발굴 파이프라인 (issue #369 멀티소스 v1)

## 소스 레지스트리 (v3 — `sources.mjs`, #394·#395)

**소스 정의는 `scripts/ai-trader/sources.mjs` 하나다.** 라이브 러너(`run-turn-live.mjs`)·덤프 빌더
(`dump-builder.mjs`)·흥미 지시문(`turns.mjs`)·일일 스크립트의 소스 목록이 모두 여기를 본다.
그전에는 소스가 일곱 곳에 흩어져 있었고, 마지막 `else` 분기가 재무 전용이라 새 소스의 fetch 분기를
빠뜨리면 재무 데이터를 다른 이름으로 내보내는 일이 에러 없이 일어났다(2026-12-01 조사).

| 키 | 캐릭터(label·slug) | 소스 | fetch (전부 krchart `/api/screener` 계열은 `KRCHART_BASE_URL`) |
|---|---|---|---|
| `chart` | 차트콕 · `chart-cok` | 차트 패턴 점수 상위 | `?top=25&direction=bullish&sort=rank` + `top=15&direction=bearish` |
| `news` | 뉴스콕 · `news-cok` | 네이버 메인뉴스 50건 | `NEWS_BASE_URL/api/news?fresh=1&limit=20&page=1..3` |
| `finance` | 재무콕 · `finance-cok` | 재무 스코어 상위 30 | `FINANCE_BASE_URL/api/scores/rank?top=30` |
| `volume` | 거래량콕 · `volume-cok` | 평소(20일 평균) 거래량의 **배율 순** | `?top=30&sort=volume&min_vr=5&min_value=300` (krchart#1) |
| `drop` | 급락콕 · `drop-cok` | **전일 대비 급락폭 순** | `?top=30&sort=change_asc&max_change=-5&min_value=300` (krchart#1) |
| `disclosure` | 공시콕 · `disclosure-cok` | 공시 점수 호재 상위 25 + 악재 하위 10 | `DISCLOSURE_BASE_URL/api/scores/rank?top=25&days=10&min_score=1` + `sort=asc` (dart-disclosure-crawler `:8089`) |

- 거래량·급락 덤프의 각 행: `거래량 배율 vr20배 · 평균 초과 N일 연속 · 전일 ±x% · 거래대금 · 종가 · 추세 · 대표 패턴`.
  `vr20` = 최근 봉 거래량 ÷ 직전 20봉 평균(krchart#1). 기준은 2026-12-01 전종목 실측 — 배율 5배 이상·
  거래대금 3억 이상 54종목, −5% 이하·3억 이상은 날마다 다르다(`sources.mjs` 의 `VOLUME_PARAMS`·`DROP_PARAMS`).
- **응답 가드**: 구버전 krchart는 모르는 정렬·필터를 에러 없이 무시한다. fetch 는 `vr20`·`vol_streak`·
  `change_pct` 조건을 검사해 어긋나면 **throw** 한다("krchart#1 배포·재스캔 필요") — 엉뚱한 기본 랭킹이
  조용히 들어가는 사고를 막는다.
- 장중 스캔이면 `vr20` 이 낮게 나온다(최근 봉 미완성). 일일 스크립트는 16:10 장후 스캔 반영을 기다린 뒤 돈다.

### 새 소스 추가 — 세 곳만

1. `scripts/ai-trader/sources.mjs` 의 `SOURCES` 에 항목 추가(`key·label·slug·unit·dataKey·evidenceLabel·
   serialize·count·evidence·fetch`)
2. `scripts/ai-trader/turns.mjs` 의 `PERSONAS` 에 `${label}` 카드 1장(`source` 는 그 키)
3. `packages/ai-trader/src/characters.ts` 에 slug·displayName 시드 1항목 → **ai-trader 재시작**(시드는 기동 시에만 INSERT)

`test/sources.test.mjs`(삼자 일치)와 `test:ai-trader` 가 셋이 맞는지 검증한다. 일일 스크립트의 소스 목록은
`node scripts/ai-trader/sources.mjs` 에서 파생되므로 손대지 않는다. 모르는 `--source` 는 후보를 나열하며 throw 한다.

```bash
node scripts/ai-trader/sources.mjs            # chart news finance volume drop disclosure
node scripts/ai-trader/sources.mjs --labels   # chart=차트콕 …
node scripts/ai-trader/run-turn-live.mjs --source volume
```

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
```

- holdings.json: paper-trade 장부 스냅샷(code/name/quantity/avgPriceKrw/currentPriceKrw/openedAt/thesis.entryReasons)
- 보유종목 오늘 증거는 `withEvidence()`가 이미 수집한 소스 데이터에서 뽑는다(추가 호출 없음):
  [차트] 상위 후보 등장/이탈 · [재무] 랭크/권외 · [뉴스] 언급 N건/언급 없음

---

2026-11-19. 캐릭터 3인이 **각각 다른 데이터 소스만** 보고 종목을 발굴하고, 긍정 픽에
딥스캔을 돌려 성향 게이트로 매수를 판정한다. 기존 뉴스 단일 소스(소심이/돌진이/배당콕)
파이프라인은 그대로 두고, 새 세트가 나란히 돈다.

```
[뉴스콕]  네이버 메인뉴스 50건 (:13020)  ──┐
[차트콕]  차트 패턴 점수 상위 (:13100)    ──┼─→ 페르소나 렌즈 재해석(LLM) ─→ 긍정/부정 픽
[재무콕]  재무 스코어 상위 (:8088)        ──┘         (인사이트 + json)        │
                                                                        딥스캔 (jaroo /api/deepscan)
                                                                                │
                                                            성향 게이트(문턱) → sizing → draft5-source-live.json
```

## 캐릭터

| 캐릭터 | 소스 | 성향 | 게이트 문턱(hero) |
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
| 재무 | `GET :8088/api/scores/rank?top=30` | dart-fs-crawler 커밋 `cd5e68b` — 2,094종목 채점, 첫 요청 ~11s 후 캐시 |

차트·재무 픽은 후보 행에서 종목코드가 확정되어 딥스캔에 직결된다. 뉴스 픽은 기존처럼
`instrument-universe.json` 이름 해석을 거친다.

## 사용

```bash
# 발굴만 (LLM 3회, ~$0.004)
node scripts/ai-trader/discovery.mjs
node scripts/ai-trader/discovery.mjs --only chart            # 단독 실행
node scripts/ai-trader/discovery.mjs --bullish 25 --bearish 15 --finance-top 30

# 풀 파이프라인 (발굴 → 딥스캔 → 게이트 → AI 일기) — web(3002)+crawler(3040) 기동 후
PORT=3002 npm run dev                                        # 별도 터미널
CHAR_SET=source node scripts/ai-trader/run-pipeline.mjs      # → public/ai-trader/draft5-source-live.json
node scripts/ai-trader/run-pipeline.mjs                      # 기존 세트(소심이/돌진이/배당콕) — 그대로
```

산출물:
- `scripts/ai-trader/output/discovery-source-{stamp}.{json,md}` — 발굴 결과(소스 원본 후보 + 3인 인사이트·픽)
- `public/ai-trader/draft5-source-live.json` — 풀 결과(게이트 판정·딥스캔 리포트·일기). 상태는 `draft5-source-live.status.json`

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
- 게이트/sizing 규칙은 기존과 동일(문턱 +25↑ 큰 비중, +10↑ 중간, 그 외 반 티켓).
