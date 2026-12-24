# 딥스캔 위원회 LLM 원가 분석 v2 — "v4-flash보다 싼 비추론 모델" 전수 조사 (2026-11-11)

- 작성: 2026-11-11 · 요청: 박명철 ("비추론모델 중 v4-flash보다 싼 게 없나 조사해라")
- 전제(전편 §7 학습 반영): ① 카탈로그 가격 ≠ 실청구 ② "비추론"이라도 reasoning 기본 ON일 수 있음 → **usage.cost + reasoning 토큰 분해 실측 필수**
- 기준선 `deepseek/deepseek-v4-flash`: input $0.091/M · output $0.182/M · AA 34 · 실측 워크로드 5,800 in + 400 out ≈ **$0.000606/호출 = ₩0.79, 런(9호출) ₩7.13** (환율 1,300)
- 산출물: 본 문서 + 재사용 하네스 `scripts/llm-model-ab-replay.mjs` + 실측 원본 `deepscan-llm-cost-v2-replay-results.json`, `deepscan-llm-cost-v2-replay-results-v4flash0731.json`

## TL;DR

**결론: 교체 후보 없음 — v4-flash 유지.** 카탈로그 469개 중 계산상 더 싼 비추론 후보는 22개였으나 AA 지수 ≥ 30 게이트와 실측(replay)을 동시에 통과한 모델은 **0개**. "더 싸 보이는" 4개를 전부 실측한 결과 — 3개는 reasoning 기본 ON(트랩), 1개는 strict json_schema 출력 붕괴, 1개는 한국어·JSON 이중 실패. 카탈로그의 `reasoning.default_enabled: true` 플래그가 v4.1-flash(PR #355→#356)에 이어 **3연속으로 트랩을 정확히 예측**했다. 총 사용 예산 **$0.003909** (상한 $0.50).

## 1. 방법론

### 1차 스크리닝 (무료, 2026-11-11 기준)

1. `GET https://openrouter.ai/api/v1/models` → 469개 수집
2. 필터 (스크립트 로직은 본 문서 §5 하네스와 동일 규칙):
   - **(a) 비추론**: id/이름의 reasoning/:thinking 변형 제외 + 카탈로그 `reasoning` 객체에서 `mandatory: true`(순수 추론) 또는 **`default_enabled: true`(기본 ON — v4.1-flash 트랙 서명)** 제외
   - **(b) 계산상 호출당 < $0.000606**: `5,800×input단가 + 400×output단가`
   - **(c) context ≥ 32K**
   - **(d) 텍스트↔텍스트 모달리티** (한국어 가능성은 AA/벤더 자료 + 실측 응답으로 판정)
   - 추가: `:free`/`:batch`/`:extended` 등 운영 부적합 변형 제외, `response_format`(원본 요구) 미지원 제외
3. AA 지수 ≥ 30 게이트: artificialanalysis.ai 모델 페이지 · AA X 포스트 · 패밀리 근사치로 판정 (수치 미집계 시 근거 명시)

**깔때기**: 469 → (추론 특화/기본ON 242 + 변형 31 + ctx 15 + 무가격 13 + 모달리티·가격 다수 제외) → **22개 통과** → AA 게이트 → **상위 3개 + 동일계열 스냅샷 1개 실측**

### 2차 실측 replay (동일 입력 A/B)

- 원본: `.omx/context/committee-debug-logs/request-{momentum,trend,valuation}.json` — 위원회 실요청 전문. **model 필드만 교체**, messages/temperature=0.1/response_format(strict json_schema)/provider.require_parameters 원본 그대로
- 기록: `usage.cost`(실청구) · prompt/completion 토큰 · `completion_tokens_details.reasoning_tokens` · 지연 · JSON/스키마 준수 · 한국어 품질(1~5)
- 예산 가드: 누적 실청구 $0.50 초과 전 중단 (실제 총액 $0.003909)

## 2. 스크리닝 결과표

### 2.1 계산상 싸고 기본 조건 통과 (22개 중 상위 + 기각 사유)

| 모델 | in $/M | out $/M | 계산 호출당 | ctx | AA 지수 | 판정 |
|---|---|---|---|---|---|---|
| meta-llama/llama-3.1-8b-instruct | 0.020 | 0.040 | $0.000132 | 128K | 미집계(소형, <30 확정적) | 기각 — 지능 |
| mistralai/mistral-nemo | 0.029 | 0.030 | $0.000180 | 128K | 미집계(소형) | 기각 — 지능·한국어 |
| inference-net/schematron-v2-turbo | 0.030 | 0.150 | **$0.000234** | 128K | 미집계(추출 전문 모델) | **실측 3순위** — -61% 실험 |
| meta-llama/llama-3.2-1b-instruct | 0.027 | 0.201 | $0.000237 | 60K | 미집계(1B) | 기각 — 지능 |
| amazon/nova-micro-v1 | 0.035 | 0.140 | $0.000259 | 128K | 미집계 | 기각 — response_format 미지원 |
| cohere/command-r7b-12-2024 | 0.037 | 0.150 | $0.000278 | 128K | 미집계(소형) | 기각 — 지능·한국어 |
| mistralai/mistral-small-24b-instruct-2501 | 0.050 | 0.080 | $0.000322 | 32K | 미집계 | 기각 — 지능·ctx 한계 |
| google/gemma-3-4b/12b-it | 0.050 | 0.100~0.150 | $0.000330~350 | 128K | 미집계(소형) | 기각 — 지능 |
| upstage/solar-mini4 | 0.050 | 0.200 | $0.000370 | 512K | **미집계(N/A)** + TTFT 67.24s | 기각 — 90초 데드라인·AA 불명 |
| amazon/nova-lite-v1 | 0.060 | 0.240 | $0.000444 | 300K | 미집계 | 기각 — response_format 미지원 |
| nvidia/nemotron-3-nano-30b-a3b | 0.060 | 0.240 | $0.000444 | 262K | **15** (AA X 포스트) | 기각 — AA 미달 |
| **qwen/qwen3.5-flash-02-23** | **0.065** | **0.260** | **$0.000481** | 1M | 근사 통과(조건부)¹ | **실측 1순위** |
| nvidia/nemotron-3.5-lightning | 0.070 | 0.200 | $0.000486 | 262K | **24**(발표문)/6(페이지) | 기각 — AA 미달 |
| google/gemma-4-26b-a4b-it | 0.080 | 0.100 | $0.000504 | 262K | **13 (estimated)** | 기각 — AA 미달 |
| bytedance-seed/seed-1.6-flash | 0.075 | 0.300 | $0.000555 | 262K | 미집계(서드파티 60 주장은 검증 불가·thinking 변형 추정) | 기각 — AA 불명·절감 -7% 미미 |
| qwen/qwen3-32b | 0.080 | 0.280 | $0.000576 | 131K | 미집계(2025년 구형) | 기각 — 절감 -3% 무의미 |
| **z-ai/glm-4.7-flash** | **0.061** | **0.400** | **$0.000511** | 200K | **30** (thinking 기준, AA X)² | **실측 2순위** — 트랩 검증 |
| nex-agi/nex-n2.5-mini/pro | 0.025~0.075 | 0.100~0.201 | $0.000185~535 | 262K | 미집계 | 기각 — response_format 미지원 |

¹ Qwen3.5-Flash = **Qwen3.5-35B-A3B의 호스팅 버전**(HuggingFace 공식: "Qwen3.5-Flash is the hosted version corresponding to Qwen3.5-35B-A3B, 1M context by default"). AA: 35B-A3B thinking **37**·비추론 모드 미집계 → 패밀리 근사로 조건부 통과, 실측으로 최종 판정.
² AA X 포스트(2026-02-27): "GLM-4.7-Flash (31B total, 3B active) scores 30" — ~3B active 클래스 **thinking 기준** 점수. 비추론 모드는 미집계(30 미만 추정) + 카탈로그 `default_enabled: true` → 트랩 의심 대상으로 실측 포함.

### 2.2 "싸 보이지만" 제외된 대표 트랩 후보 (참고)

| 모델 | 계산 호출당 | 제외 사유 |
|---|---|---|
| deepseek/deepseek-v4.1-flash-1017 | $0.000235 | `default_enabled: true` — PR #355→#356에서 실측 12.6배 더 비쌈(실청구 input $0.12/M). 재검증 불요 |
| deepseek/deepseek-v4-flash-0731 | $0.000372 (-37%) | 같은 계열 스냅샷인데 `default_enabled: true` → **추가 실측으로 검증함(§3.2)** — reasoning 발생 + 품질 붕괴 확인 |
| z-ai/glm-5.3-flash (~glm-flash-latest) | $0.000263 (-56%) | `mandatory: true` — 순수 추론 모델(비추론 요건 위반) |
| google/gemini 전 계열(2.5~3.8) | ≥$0.000740 | mandatory/기본ON 또는 가격 미달 |
| `:batch` 변형 전체 | -50~79% | 응답 지연 — 대화형 딥스캔 부적합(전편 §3과 동일 결론) |

## 3. 실측 결과 (replay A/B)

### 3.1 본편: 후보 3개 + 기준선 (3요청 × 4모델, 2026-11-11 15:13 KST)

요청 원문은 스모크 크기(pt 134~231)이므로 절대액이 아닌 **단가·reasoning·스키마·품질** 비교용. 운영 규모 투영은 §3.3.

| 모델 | 호출 | 실청구 cost | pt | ct | **reasoning tok** | 지연 ms | JSON | 스키마 | 한국어 품질 |
|---|---|---|---|---|---|---|---|---|---|
| **v4-flash (기준선)** | momentum | $0.0000369 | 167 | 99 | **0** | 938 | ✓ | ✓ | 5 — "컨텍스트 비어…중립 점수" 정확 |
| | trend | $0.0000327 | 134 | 98 | **0** | 480 | ✓ | ✓ | 5 — 12거래일 추세 요약 우수³ |
| | valuation | $0.0000351 | 186 | 102 | **0** | 325 | ✓ | ✓ | 5 — 간결·정확 |
| **qwen3.5-flash-02-23** | momentum | $0.0000000 | 204 | 125 | 0 | 417 | ✓(숫자) | **✗** | 1 — `-1000.000…` 숫자 폭주, 문장 없음 |
| | trend | $0.0000173 | 170 | 24 | 0 | 438 | ✓(숫자) | **✗** | 1 — `-1.0000000000000002e+308` |
| | valuation | $0.0000000 | 231 | 125 | 0 | 689 | ✓(숫자) | **✗** | 1 — 동일 붕괴 |
| **z-ai/glm-4.7-flash** | momentum | $0.0003135 | 164 | 759 | **719** | 370 | ✓ | ✓ | 4 — 간결한 한국어 |
| | trend | $0.0007613 | 160 | 1,879 | **1,500** | 580 | ✓ | **✗**⁴ | (4) — 서술은 우수하나 구조 위반 |
| | valuation | $0.0005513 | 186 | 1,350 | **1,243** | 339 | ✓ | ✓ | 4 — 정상 |
| **schematron-v2-turbo** | momentum | $0.0000131 | 178 | 52 | 0 | 569 | ✓ | ✓ | **1 — 영어 reason** |
| | trend | **$0.0012338** | 165 | **8,192** | 0 | 538 | **✗** | **✗** | 1 — 토큰 폭주 후 JSON 미종결 |
| | valuation | $0.0000145 | 199 | 57 | 0 | 639 | ✓ | ✓ | 1 — 영어 reason |

³ 기준선 trend 응답이 `score=4`로 사유("추세 강함")와 불일치한 시맨틱 버그 1건 — 원가 주제 외지만 기록. 다만 스키마·한국어·지연은 정상.
⁴ confidence=85(enum 위반) + 임의 필드 추가 — reasoning 모드가 strict 스키마를 침식.

### 3.2 추가 검증: deepseek-v4-flash-0731 (동일 계열 -37% 스냅샷)

| 호출 | 실청구 | pt | ct | **reasoning tok** | 지연 ms | 스키마 | 한국어 품질 |
|---|---|---|---|---|---|---|---|
| momentum | $0.0001135 | 167 | 392 | **271** | 938 | ✓ | 4 |
| trend | $0.0005663 | 213 | 1,916 | **1,882** | 428 | ✓ | **1 — reason이 "no" 단독** |
| valuation | $0.0002200 | 186 | 753 | **644** | 1,201 | ✓ | 4 |

→ 카탈로그 `-37%`에도 reasoning 기본 ON(`default_enabled: true`)으로 ct가 3~19배 팽창. 내용 품질까지 붕괴("no").

### 3.3 운영 규모 투영 (5,800 in + 400 out, 실측 reasoning 평균 반영, 환율 1,300)

| 모델 | 실측 근거 | 투영 호출당 | ₩/호출 | **₩/런(9호출)** | vs 기준선 | 실측 청구 단가 검증 |
|---|---|---|---|---|---|---|
| **deepseek-v4-flash (기준선)** | rt=0 3/3 | $0.000594 | ₩0.77 | **₩6.96** ≈ ₩7.13 | — | ct×$0.182/M 정확 일치³ — 카탈로그=실청구 |
| qwen3.5-flash-02-23 | 스키마 0/3 | (작동 시 $0.000481) | — | — | **사용 불가** | 청구 $0~0.000017⁵ |
| z-ai/glm-4.7-flash | rt 평균 1,154 | $0.000976 | ₩1.27 | **₩11.42** | **+64% 더 비쌈** | pt×$0.061 + ct×$0.400/M 일치(카탈로그대로 청구) |
| schematron-v2-turbo | 한국어 0/3·폭주 1/3 | $0.000234(정상 시) | ₩0.30 | (₩2.70) | **사용 불가** | pt×$0.030 + ct×$0.150/M 일치 |
| deepseek-v4-flash-0731 | rt 평균 932 | $0.000649 | ₩0.84 | **₩7.59** | **+9% 더 비쌈** | 대략 카탈로그(±9%) |

³ momentum/valuation 2건은 ct×카탈로그단가와 소수점 일치(예: 186pt×$0.09/M + 102ct×$0.18/M = $0.00003510 = 실측 $0.0000351).
⁵ Alibaba 라우팅 2건 무과금 원인 미상(무료 티어 추정) — 어차피 스키마 붕괴로 불채택.

## 4. 결론 / 추천

1. **추천: v4-flash 유지.** 비추론 조건에서 실측까지 통과한 더 싼 모델은 없었다. 유일한 "가격 통과+AA 조건부" qwen3.5-flash는 strict json_schema에서 출력이 붕괴(0/3)했고, 프롬프트 변경 없이는 회복 불가(본 조사 프로토콜상 model만 교체 허용).
2. **`reasoning.default_enabled: true` 플래그 = 트랙 신호 확정.** v4.1-flash(전편 12.6배) → v4-flash-0731(rt 271~1,882, +9%, 품질 붕괴) → glm-4.7-flash(rt 719~1,500, +64%) 3연속 적중. **이 플래그가 있으면 카탈로그 가격이 아무리 싸도 실측 전에 후보에서 제외한다.**
3. 지능 게이트(AA ≥ 30)가 실질적으로 시장을 걸러냄: 통과 모델 중 v4-flash보다 싼 비추론은 GLM-4.7-Flash뿐이었고 이는 기본 ON 트랩이었음. 저가 비추론 풀(gemma-4-26b 13, nemotron-24/15, 소형 로컬계열 미집계)은 전부 지능 미달.
4. 차선 대안(향후): ① AA ≥ 30 + `default_enabled` 없음 + 카탈로그 -20% 이상인 신규 플래시가 나오면 §5 하네스로 실측 후 전환 ② 배치 성격 작업은 `:batch` 변형(-50~79%) 분리 검토 ③ qwen3.5-flash는 스키마 호환 문제이므로 프롬프트/파서 변경을 수반한다면 별도 TC로 재조사 가치 있음(청구 $0~$0.065/M대로 잠재력은 큼).
5. **총 사용 예산: $0.003909 / 상한 $0.50** (본편 12호출 $0.003009 + 0731 검증 3호출 $0.000900). 키 노출 없음(.env.local 파일 로드만).

## 5. 재현 하네스

`scripts/llm-model-ab-replay.mjs` — 원본 `request-*.json`을 model만 교체해 재생, 호출당 cost/토큰/reasoning/지연/JSON 검증/스키마 준수 기록, 누적 예산 가드 탑재, 결과는 항상 새 파일로 기록(덮어쓰기 방지).

```bash
node scripts/llm-model-ab-replay.mjs \
  --models "deepseek/deepseek-v4-flash,<후보>" \
  --requests "momentum,trend,valuation" \
  --budget-cap 0.5 \
  --out docs/tc/<새 결과파일>.json
```

## 6. 근거 자료

- OpenRouter 카탈로그(2026-11-11 수집): https://openrouter.ai/api/v1/models — 469개, 가격·reasoning 객체·supported_parameters 원본
- Qwen3.5 패밀리 AA 점수 및 GLM-4.7-Flash 30: [Artificial Analysis X 포스트(2026-02-27)](https://x.com/ArtificialAnlys/status/2027489442697777245)
- Qwen3.5-Flash = 35B-A3B 호스팅 버전: [Qwen/Qwen3.5-35B-A3B · Hugging Face](https://huggingface.co/Qwen/Qwen3.5-35B-A3B)
- Gemma 4 26B A4B (non-reasoning) 13(추정)/미집계: [AA 모델 페이지](https://artificialanalysis.ai/models/gemma-4-26b-a4b-non-reasoning)
- Nemotron 3.5 Lightning 24: [AA 런치 아티클](https://artificialanalysis.ai/articles/nemotron-3-5-lightning-launch)
- Solar Mini 4 미집계·TTFT 67.24s: [AA 모델 페이지](https://artificialanalysis.ai/models/solar-mini4)
- Seed 1.6 Flash 벤치마크 미집계: [LLMcompare](https://llmcompare-drab.vercel.app/models/seed-1-6-flash)
- 전편(§7 replay 방법론·v4.1-flash 트랩): `docs/tc/deepscan-llm-cost-analysis.md`
