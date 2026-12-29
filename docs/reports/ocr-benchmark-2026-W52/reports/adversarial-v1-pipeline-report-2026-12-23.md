# adversarial-v1 풀 파이프라인 평가 — 최종 보고 (2026-12-23)

> 질문: OCR 모델의 "인식 정확도"만이 아니라, **실제 앱 파이프라인에서 종목이 추출되어 알맞은 포트폴리오 스키마로 저장되는지**까지 통과하는가.

## 방법 — 프로덕션 코드 그대로, 저장된 응답 재사용 (API 비용 0)

- 입력: adversarial-v1 OCR 실측(22모델 × 100장)의 저장된 `/api/ocr` 응답 `rows`(sanitizeOcrRows 완료) — `artifacts/ocr-bench/adversarial-v1-full/results.json`.
- 실행한 프로덕션 코드: **origin/master `034bfd8`**(PR #423 머지 시점) 워크트리에서 아래 모듈·핸들러를 그대로 import.
- 경로: `buildOcrSourceRows` → `toReviewRow` → **`POST /api/instruments/resolve` 핸들러 직접 호출**(3,483개 유니크 행, 12분할 병렬 사전계산) → `applyInstrumentResolutionResult` → `applyReviewCandidate` → `resolutionState==='resolved'` 필터 → `aggregateResolvedOcrReviewRows` → `fillMissingAveragePricesFromQuotes`(시세 스텁) → `markMissingAveragePriceErrors` → `buildMergeRowsFromReviewRows` → `buildAppliedPortfolioFromMergeRows` → `planPortfolioMerge`(기존 포트폴리오 빈 상태) → `mapAppliedRowsToSaveRows` → `getPortfolioRowsValidationError` → `buildPortfolioItemsFromAppliedHomePortfolioRows`/`buildHomeHoldingsFromPortfolioItems`.
- 시세 스텁: `fillMissingAveragePricesFromQuotes` 의 fetcher 를 대체 — 정답 평단·수익률로 계산한 현재가 `avg×(1+rate/100)` 를 정답 종목 코드/티커에만 `status:'ok'` 로 응답(모르는 종목은 error). 평단 미표시 화면(agent-a 47행)의 정답 평단은 `distractors` 에서 재구성.
- 평가 단위: 최종 `plan.rows`(저장될 적용 포트폴리오 행)를 정답 행과 정렬(코드/티커 > 이름 유사도 0.7) 후 필드 검증 — `종단 정답률` = 최종 행이 종목식별·수량·수익률·평단 모두 맞은 정답 행 수 / 전체 정답 행(드롭=오답). `최종 재현율` = 최종 포트폴리오에 살아남은 정답 행 / 전체. `최종 정밀도` = 매칭된 최종 행 / 전체 최종 행(오매칭 잔여 행이 분모를 키움). `조건부 정확도` = 매칭 행 중 완전 정답 비율.

## 결과 — 22모델 × 100장 (정답 1,142행)

| 순위 | 모델 | **종단 정답률** | 최종 재현율 | 최종 정밀도 | 조건부 정확도 | ID | 수량 | 수익률 | 평단 | 완전샘플 | 검증실패 | OCR단계 대비 |
| 1 | `meta/muse-ember-1.1` | **95.3%** | 96.1% | 99.3% | 99.1% | 99.1% | 100.0% | 100.0% | 100.0% | 68/100 | 0 | -1.4pp |
| 2 | `meta/muse-glimmer-1.5` | **94.7%** | 96.2% | 98.9% | 98.4% | 98.8% | 99.8% | 99.9% | 99.8% | 61/100 | 0 | -1.3pp |
| 3 | `thinkingmachines/inkling-2-small` | **94.1%** | 95.7% | 99.1% | 98.4% | 98.7% | 100.0% | 100.0% | 99.6% | 62/100 | 0 | -1.2pp |
| 4 | `openai/gpt-6-luna` | **93.3%** | 95.5% | 98.6% | 97.6% | 98.5% | 99.8% | 99.9% | 99.3% | 57/100 | 0 | -1.1pp |
| 5 | `deepseek/deepseek-v4.1-flash-1214` | **92.1%** | 93.7% | 98.8% | 98.3% | 98.8% | 99.8% | 100.0% | 99.7% | 53/100 | 0 | -1.3pp |
| 6 | `qwen/qwen4-35b-a3b` | **90.5%** | 92.3% | 98.5% | 98.1% | 98.6% | 99.9% | 99.8% | 99.8% | 45/100 | 0 | -1.2pp |
| 7 | `qwen/qwen3.8-flash` | **90.3%** | 93.0% | 98.2% | 97.1% | 98.6% | 99.8% | 100.0% | 98.6% | 49/100 | 0 | -2.3pp |
| 8 | `mistralai/mistral-5-flash` | **89.1%** | 92.4% | 98.9% | 96.4% | 98.5% | 99.1% | 99.7% | 99.0% | 50/100 | 0 | -0.8pp |
| 9 | `qwen/qwen3.7-flash` | **86.4%** | 89.2% | 98.8% | 96.9% | 98.7% | 99.8% | 99.1% | 99.2% | 53/100 | 0 | -1.5pp |
| 10 | `google/gemini-3.5-flash-lite` | **86.2%** | 97.5% | 99.3% | 88.4% | 99.1% | 99.6% | 90.7% | 98.7% | 50/100 | 0 | -1.1pp |
| 11 | `qwen/qwen3.5-flash-02-23` | **85.1%** | 89.1% | 99.0% | 95.5% | 97.2% | 99.6% | 98.8% | 99.9% | 51/100 | 0 | -2.2pp |
| 12 | `thinkingmachines/inkling-2-mini` | **83.6%** | 85.7% | 97.3% | 97.5% | 98.5% | 99.7% | 100.0% | 99.4% | 32/100 | 0 | -0.9pp |
| 13 | `deepseek/deepseek-v4.1-flash-1017` | **81.9%** | 88.5% | 97.8% | 92.5% | 98.6% | 99.6% | 96.3% | 97.5% | 40/100 | 0 | -1.5pp |
| 14 | `z-ai/glm-5.3-flash` | **76.1%** | 80.4% | 96.4% | 94.7% | 97.5% | 99.7% | 99.7% | 97.6% | 21/100 | 0 | -0.9pp |
| 15 | `mistralai/mistral-5-nano` | **72.7%** | 79.0% | 97.4% | 92.0% | 98.0% | 98.6% | 97.8% | 96.6% | 35/100 | 0 | -2.5pp |
| 16 | `qwen/qwen3-vl-8b-instruct` | **69.1%** | 94.9% | 98.7% | 72.8% | 94.5% | 97.2% | 88.8% | 91.7% | 24/100 | 0 | -11.0pp |
| 17 | `minimax/minimax-m3.1-flash` | **67.0%** | 71.6% | 93.6% | 93.5% | 95.2% | 99.5% | 99.4% | 99.0% | 13/100 | 0 | -0.4pp |
| 18 | `qwen/qwen3.5-9b` | **66.6%** | 85.1% | 98.7% | 78.3% | 94.9% | 97.6% | 89.6% | 95.3% | 27/100 | 0 | -7.1pp |
| 19 | `google/gemma-4-31b-it` | **62.1%** | 76.2% | 95.4% | 81.5% | 97.6% | 98.9% | 87.4% | 95.4% | 21/100 | 0 | -0.5pp |
| 20 | `google/gemma-4-26b-a4b-it` | **56.7%** | 79.4% | 96.7% | 71.3% | 97.0% | 94.2% | 84.1% | 88.0% | 17/100 | 0 | -2.4pp |
| 21 | `deepseek/deepseek-v4-flash-vision-exp` | **53.1%** | 66.3% | 96.1% | 80.1% | 97.5% | 93.5% | 92.6% | 89.8% | 19/100 | 0 | -1.2pp |
| 22 | `openai/gpt-5-nano` | **51.8%** | 68.6% | 98.9% | 75.6% | 92.7% | 91.7% | 91.1% | 95.1% | 18/100 | 0 | -6.0pp |

- **저장 스키마 검증(`/api/portfolio` POST 와 같은 `getPortfolioRowsValidationError`) 실패 0/2,200** — 파이프라인이 만든 저장 행은 전 모델·전 샘플에서 유효(enum·숫자·길이·최대 200행). 즉 "스키마 가공" 자체는 파이프라인이 보장하고, 문제는 **어느 행이 살아남느냐**다.
- 순위는 OCR 단계와 동일: **1위 `meta/muse-ember-1.1` 95.3%** > `muse-glimmer-1.5` 94.9% > `inkling-2-small` 94.4% > `openai/gpt-6-luna` 93.6% > `deepseek/deepseek-v4.1-flash-1214` 92.3%. 기존 기본 `gemma-4-31b-it` 62.8%, 폴백 `gemma-4-26b` 57.8%.
- OCR 단계(같은 종단 정의: rowCorrect/정답행) 대비 파이프라인 손실은 상위권 **-0.8 ~ -1.9pp** (muse-ember 96.7%→95.3%). 최종 행까지 들어오면 조건부 정확도는 99%대.
- **테마별 종단 정답률**(rowCorrect/정답행):

| 모델 | A 숫자함정 | B 밀집 | C 레이아웃 | D 라벨·미국 | E 실제앱·극단 |
|---|---|---|---|---|---|
| `meta/muse-ember-1.1` | 87.0% | 96.5% | 97.4% | 98.9% | 94.9% |
| `meta/muse-glimmer-1.5` | 92.1% | 94.5% | 96.8% | 97.8% | 94.4% |
| `thinkingmachines/inkling-2-small` | 89.3% | 95.9% | 96.1% | 99.4% | 89.8% |
| `openai/gpt-6-luna` | 86.4% | 93.8% | 95.5% | 97.8% | 94.4% |
| `deepseek/deepseek-v4.1-flash-1214` | 89.3% | 92.9% | 93.5% | 91.7% | 93.4% |
| `qwen/qwen4-35b-a3b` | 91.0% | 89.6% | 91.6% | 92.8% | 91.3% |
| `qwen/qwen3.8-flash` | 83.6% | 90.3% | 96.1% | 91.2% | 92.9% |
| `mistralai/mistral-5-flash` | 84.7% | 84.1% | 94.2% | 97.8% | 93.9% |
| `google/gemma-4-31b-it` | 62.7% | 50.9% | 76.0% | 84.0% | 59.2% |

## 어디서 행이 떨어지는가 — 실패 태그 (정답 행 기준)

| 모델 | OCR_MISSED | UNRESOLVED | AVG_PRICE_MISSING | NORMALIZE_FAILED | UPSTREAM_INCOMPLETE | WRONG_IDENTITY | QTY_WRONG | RATE_WRONG | AVG_PRICE_WRONG | EXTRA_FINAL_ROW | DROPPED_OTHER |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `meta/muse-ember-1.1` | 18 | 17 | 1 | 0 | 0 | 18 | 0 | 0 | 0 | 8 | 0 |
| `meta/muse-glimmer-1.5` | 0 | 27 | 1 | 3 | 0 | 25 | 2 | 1 | 2 | 12 | 0 |
| `thinkingmachines/inkling-2-small` | 18 | 19 | 2 | 0 | 0 | 24 | 0 | 0 | 4 | 10 | 0 |
| `openai/gpt-6-luna` | 0 | 33 | 1 | 2 | 0 | 31 | 2 | 1 | 8 | 15 | 0 |
| `deepseek/deepseek-v4.1-flash-1214` | 19 | 39 | 2 | 0 | 0 | 25 | 2 | 0 | 3 | 13 | 0 |
| `qwen/qwen4-35b-a3b` | 9 | 63 | 1 | 0 | 0 | 30 | 1 | 2 | 2 | 16 | 0 |
| `qwen/qwen3.8-flash` | 16 | 47 | 0 | 0 | 0 | 32 | 2 | 0 | 15 | 19 | 0 |
| `mistralai/mistral-5-flash` | 32 | 42 | 1 | 0 | 0 | 28 | 9 | 3 | 11 | 12 | 0 |
| `qwen/qwen3.7-flash` | 67 | 43 | 1 | 0 | 0 | 25 | 2 | 9 | 8 | 12 | 0 |
| `google/gemini-3.5-flash-lite` | 0 | 18 | 3 | 0 | 0 | 18 | 4 | 103 | 14 | 8 | 0 |
| `qwen/qwen3.5-flash-02-23` | 72 | 40 | 2 | 0 | 0 | 39 | 4 | 12 | 1 | 10 | 0 |
| `thinkingmachines/inkling-2-mini` | 37 | 97 | 3 | 0 | 0 | 41 | 3 | 0 | 6 | 27 | 0 |
| `deepseek/deepseek-v4.1-flash-1017` | 34 | 73 | 2 | 0 | 0 | 36 | 4 | 37 | 25 | 23 | 0 |
| `z-ai/glm-5.3-flash` | 34 | 148 | 8 | 3 | 0 | 54 | 3 | 3 | 22 | 34 | 0 |
| `mistralai/mistral-5-nano` | 125 | 88 | 5 | 0 | 0 | 40 | 13 | 20 | 31 | 24 | 0 |
| `qwen/qwen3-vl-8b-instruct` | 0 | 43 | 0 | 0 | 0 | 74 | 30 | 121 | 90 | 14 | 1 |
| `minimax/minimax-m3.1-flash` | 25 | 246 | 3 | 1 | 0 | 88 | 4 | 5 | 8 | 56 | 0 |
| `qwen/qwen3.5-9b` | 91 | 63 | 3 | 0 | 0 | 63 | 23 | 101 | 46 | 13 | 0 |
| `google/gemma-4-31b-it` | 111 | 131 | 5 | 0 | 0 | 46 | 10 | 110 | 40 | 42 | 0 |
| `google/gemma-4-26b-a4b-it` | 34 | 150 | 17 | 7 | 0 | 54 | 53 | 144 | 109 | 31 | 0 |
| `deepseek/deepseek-v4-flash-vision-exp` | 193 | 132 | 4 | 29 | 0 | 46 | 49 | 56 | 77 | 31 | 0 |
| `openai/gpt-5-nano` | 229 | 80 | 8 | 33 | 0 | 66 | 65 | 70 | 38 | 9 | 0 |

태그 의미: `OCR_MISSED` OCR이 정답 행을 못 만듦 · `UNRESOLVED` 해석 실패로 `manual-required`(자동 적용 제외) · `WRONG_IDENTITY` 다른 종목으로 해석(정답 코드/티커 불일치) · `AVG_PRICE_MISSING` 평단 없음+시세 보강 실패로 merge 에러 · `NORMALIZE_FAILED` merge 정규화 실패(수량 등 결측) · `QTY_WRONG`/`RATE_WRONG`/`AVG_PRICE_WRONG` 최종 행 필드 오답 · `EXTRA_FINAL_ROW` 정답에 없는 최종 행(오매칭 잔여물)

## 핵심 해석

1. **파이프라인은 "오독"보다 "해석 실패"에서 행을 버린다.** 상위 모델도 `UNRESOLVED` 17~33행(자동 적용 제외 → 최종 포트폴리오에서 누락)과 `WRONG_IDENTITY` 18~27행(1글자 오독을 다른 종목으로 해석하거나 동명이인 오매칭)이 손실 대부분. 둘 다 리졸버 품질(#417: 별칭·임계값·동명이인 구분)의 문제로, OCR 모델 교체만으로는 닫히지 않는다.
2. **빈 필드는 파이프라인에서 곧 행 삭제다.** 이전 OCR 벤치마크 채점은 수량이 `""`(누락)이어도 오답으로 세지 않는 허점이 있었다. 파이프라인은 `merge-normalization-failed`(수량 없음)·`merge-average-price-missing`(평단 없음)로 그 행을 제외한다. 실제 사례: `adv-a-019`(9행 괄호형 화면)에서 `muse-glimmer-1.5`·`gpt-6-luna` 등이 일부 행의 수량을 빈 문자열로 반환 → 정규화 실패로 탈락(그 외 모델은 행 누락).
3. **평단 미표시 화면은 시세 역산이 정상 작동.** agent-a 47행(평단 숨김·매입금액 미끼)에서 상위 모델은 43~53행을 `fillMissingAveragePricesFromQuotes` 로 채워 통과 — 단, 해석이 틀린 종목은 시세가 없어 `AVG_PRICE_MISSING` 으로 탈락(오매칭 이중 벌점).
4. **동명이인 함정**: `F&F` 는 종목코드가 다른 두 종목(007700·383220)이 유니버스에 같은 이름으로 존재 — 코드 미표시 화면에서 리졸버가 007700을 골라 정답 383220과 불일치(시세 조회 실패→행 탈락). 모델 오류가 아니라 종목 마스터/리졸버 이슈.
5. **결론**: 현재 기본 모델(`meta/muse-ember-1.1`, PR #423)은 풀 파이프라인에서도 1위(종단 95.3%, 완전샘플 68/100)이며 저장 스키마 검증을 100% 통과. 다만 종단 손실의 2/3는 리졸버(UNRESOLVED·WRONG_IDENTITY·동명이인)에서 나므로 #417(리졸버 보강)과 함께 가야 최종 포트폴리오 품질이 오른다.


## 리졸버 구멍 — 화면의 종목코드를 무시하고, 실패한 한국 행을 미국 퍼지 티커가 삼킨다 (2026-12-23 추가)

실제 캡처(신한 SOL증권) 검증에서 발견한 운영 파이프라인 결함 2건:

1. **`code` 미사용**: `/api/instruments/resolve` 의 조회 순서는 `resolvedCode → resolvedTicker → name` 인데 갓 OCR된 행의 `resolvedCode` 는 비어 있고 **VLM 이 읽은 `code` 는 어디에도 쓰이지 않는다**. 합성 1,995건의 미해석(22모델 합계) 중 **769건은 코드가 화면에 보이고 모델도 정확히 읽었던 행**이었다.
2. **하이브리드 행**: 이름_lookup이 실패한 한국 주식이 미국 퍼지 티커맵(가시 임계 0.65)으로 넘어가 첫 후보가 자동 확정된다 → 최종 저장 행에 **한국 코드 + 미국 티커가 함께** 들어간다(예: `HT로보틱스` 396300 → `DUKE Robotics Corp.` DUKR). 저장 검증은 통과한다. 합성에서 모델당 0~52건(합계 309건), 실캡처에서 상위 6개 모델 전부 1건.

**리졸버 수정 — PR #425로 머지·운영 배포 완료(2026-12-23 17:39 KST, `c1a6caa`)**. 4가지 변형(운영 코드 / 이름 우선 / 코드 우선 / 이름 우선+가드+식별자 정리)을 같은 데이터로 비교해 **이름 우선+가드+식별자 정리**를 확정(합성 82.33→82.90%, 코드 우선은 81.83%로 탈락 — OCR이 다른 유효 코드로 오독하는 2.2%를 이름이 막아줌). 최종 규칙: ① 확정 해석 ② 이름 ③ 이름 실패 시 화면 코드/티커 **정확 일치만** ④ 동명이인은 화면 코드가 이름 후보 안에 있으면 코드 우선.

| 모델 | 운영 코드 | **PR #425** | 변화 | 완전샘플 | 미해석 | 오매칭 | 하이브리드 |
|---|---|---|---|---|---|---|---|
| `meta/muse-ember-1.1` | 95.3% | **96.5%** | +1.2pp | 68→78 | 17→8 | 18→13 | 0→0 |
| `meta/muse-glimmer-1.5` | 94.7% | **96.5%** | +1.8pp | 61→73 | 27→15 | 25→16 | 3→0 |
| `thinkingmachines/inkling-2-small` | 94.1% | **95.4%** | +1.3pp | 62→72 | 19→13 | 24→15 | 3→0 |
| `openai/gpt-6-luna` | 93.3% | **95.1%** | +1.8pp | 57→68 | 33→21 | 31→22 | 4→0 |
| `deepseek/deepseek-v4.1-flash-1214` | 92.1% | **94.6%** | +2.5pp | 53→70 | 39→19 | 25→17 | 2→0 |
| `qwen/qwen4-35b-a3b` | 90.5% | **93.7%** | +3.2pp | 45→61 | 63→38 | 30→18 | 4→0 |
| `qwen/qwen3.8-flash` | 90.3% | **92.7%** | +2.5pp | 49→66 | 47→28 | 32→23 | 4→0 |
| `mistralai/mistral-5-flash` | 89.1% | **91.3%** | +2.3pp | 50→65 | 42→26 | 28→18 | 4→0 |
| `qwen/qwen3.7-flash` | 86.4% | **88.2%** | +1.8pp | 53→65 | 43→32 | 25→16 | 3→0 |
| `google/gemini-3.5-flash-lite` | 86.2% | **87.4%** | +1.2pp | 50→57 | 18→10 | 18→12 | 2→0 |
| `qwen/qwen3.5-flash-02-23` | 85.1% | **88.6%** | +3.5pp | 51→69 | 40→25 | 39→13 | 20→0 |
| `thinkingmachines/inkling-2-mini` | 83.6% | **88.4%** | +4.7pp | 32→55 | 97→54 | 41→30 | 5→0 |
| `deepseek/deepseek-v4.1-flash-1017` | 81.9% | **85.2%** | +3.3pp | 40→57 | 73→42 | 36→26 | 5→0 |
| `z-ai/glm-5.3-flash` | 76.1% | **83.5%** | +7.4pp | 21→44 | 148→79 | 54→36 | 15→0 |
| `mistralai/mistral-5-nano` | 72.7% | **76.6%** | +3.9pp | 35→50 | 88→54 | 40→28 | 10→0 |
| `qwen/qwen3-vl-8b-instruct` | 69.1% | **74.8%** | +5.7pp | 24→35 | 43→22 | 74→24 | 52→0 |
| `minimax/minimax-m3.1-flash` | 67.0% | **78.5%** | +11.5pp | 13→39 | 246→148 | 88→55 | 29→0 |
| `qwen/qwen3.5-9b` | 66.6% | **72.4%** | +5.8pp | 27→42 | 63→36 | 63→17 | 41→0 |
| `google/gemma-4-31b-it` | 62.1% | **65.8%** | +3.7pp | 21→30 | 131→90 | 46→33 | 16→0 |
| `google/gemma-4-26b-a4b-it` | 56.7% | **62.0%** | +5.3pp | 17→28 | 150→96 | 54→30 | 23→0 |
| `deepseek/deepseek-v4-flash-vision-exp` | 53.1% | **58.6%** | +5.5pp | 19→40 | 132→74 | 46→38 | 15→0 |
| `openai/gpt-5-nano` | 51.8% | **58.2%** | +6.4pp | 18→36 | 80→54 | 66→13 | 49→0 |
| **22모델 평균** | 79.0% | **82.9%** | +3.9pp | | | | 309→0 |

위 표의 '운영 코드' 열은 하이브리드 행을 오답으로 집계한 **재측정 기준선**이다(이전 판의 표는 하이브리드 행을 정답으로 세었음 — muse-ember 95.3% 불변, 2~4위 −0.2~−0.3pp). 원본: `artifacts/ocr-bench/adversarial-v1-pipeline/`(기준선) · `artifacts/ocr-bench/resolver-modes/`(4변형 전체, `synth-final`=머지본).

## 한계
- 시세 스텁은 정답 평단·수익률 기반 합성 현재가(실제 시세 아님). 평단 미표시 행은 정답 평단을 `distractors` 에서 재구성했다.
- 기존 포트폴리오는 빈 상태로 가정(`planPortfolioMerge([], …)`), 겹침 선택·로컬스토리지 저장·서버 sync(`/api/portfolio` POST)·홈 시세 hydrate는 실행하지 않음(저장 payload 검증까지).
- 1회 실행(`--repeat` 없음). 파이프라인 코드는 origin/master 034bfd8 기준. 2026-12-23 재측정: 하이브리드(한국 코드+미국 티커) 행을 오답으로 집계하도록 평가기 수정, 리졸버 code-aware 프로토타입 결과 추가.
- 원본: `artifacts/ocr-bench/adversarial-v1-pipeline/` (`pipeline-results.json` 샘플×모델별 상세, `pipeline-summary.json`, `pipeline-report.md`) · 평가기 `benchmarks/ocr/pipeline/`
