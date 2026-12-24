# OCR 종목 벤치마크 (`benchmarks/ocr`)

증권사 앱 **종류별로** 보유종목 스크린샷 OCR이 어디서 무너지는지 숫자로 잡는 하네스.
프로덕션 `/api/ocr`과 **같은 프롬프트·스키마·파서·종목 해석 조합**을 그대로 불러돌려 측정한다(벤치마크용 복제본 없음).
> 배경 — 2026-12-22 회의: 신한 20개 종목 중 3개만 읽힘·종목명이 다른 종목으로 들어옴·키움은 거래량이 보유수량보다 크게 보임.
> 프롬프트/전처리로는 한계 → ① 최신 VLM 전반 탐색 ② "이상한 구조" 합성 케이스를 수백 개 만들어 돌리기. 이 하네스가 둘 다 받친다.

## 30초 사용법

```bash
npm ci                                   # 최초 1회 (tsx·next 포함)
python3 benchmarks/ocr/tools/render_synthetic.py            # 합성 스크린샷 15장 (이미 커밋돼 있으면 생략)
npx tsx benchmarks/ocr/cli.ts dataset                         # 데이터셋 점검 (증권사·행 수)
npx tsx benchmarks/ocr/cli.ts run                             # 기본 모델 체인(운영 기본값+폴백 3종) 전체 실행
npx tsx benchmarks/ocr/cli.ts run --synthetic only --models google/gemma-4-31b-it,google/gemini-3.8-flash
npx tsx benchmarks/ocr/cli.ts run --brokers shinhan,kiwoom --json-schema      # 특정 증권사만, json_schema 강제 비교
npx tsx benchmarks/ocr/cli.ts rescore artifacts/ocr-bench/<run>/results.json   # API 없이 재채점(리졸버·채점 규칙 변경 검증)
```

산출물: `artifacts/ocr-bench/<run-id>/` → `report.md`(모델×증권사 행렬·실패 사례) · `results.json`(원본 응답 포함) · `summary.json`.
`OPENROUTER_API_KEY`는 환경변수 또는 루트 `.env.local`에서 읽는다. 응답은 `artifacts/ocr-bench/cache/`에 요청 해시로 캐시되어 재실행 비용이 0이다(`--refresh`로 무시).

## 디렉터리

```
benchmarks/ocr/
  brokers.json             증권사 레지스트리(id·앱명·레이아웃 메모) — 리포트 행 라벨
  dataset/
    synthetic/             합성 스크린샷(고정 15장) + 정답 JSON   ← 하네스 검증·회귀용, 실제 캡처 아님
    synthetic/random/      --random N 으로 만든 "이상한 구조" 합성 케이스
    real/<broker>/         실제 앱 캡처 + 정답 JSON  (개인정보 마스킹 후 추가, 아래 규칙)
    manifest.json          `cli.ts dataset --sync`이 생성하는 요약(사람·CI용)
  src/                     types·dataset·align·score·resolve·openrouter·run·report
  tools/render_synthetic.py  합성 생성기(PIL)
tests/ocr-benchmark/      채점·배정·데이터셋 단위 테스트 (`npm test`에 포함)
```

## 정답(JSON) 스키마 — 이미지와 같은 이름으로 두면 자동 발견

```json
{
  "id": "shinhan-001", "broker": "shinhan", "app": "신한 SOL증권", "screen": "보유종목",
  "image": "shinhan-001.png", "synthetic": true, "source": "…", "tags": ["dense"],
  "rows": [
    { "name": "삼성전자", "code": "005930", "quantity": "12", "profitRate": "+12.4",
      "averagePrice": "71500", "codeVisible": true,
      "distractors": { "quantity": ["1,200,000"] } }
  ]
}
```

| 필드 | 뜻 |
|---|---|
| `name` | 화면에 보이는 종목명 그대로(장식 제외) — OCR `name` 정답 |
| `code` / `ticker` | 종목 식별자. **화면에 안 보여도** 써 두면 종목 해석(resolve) 정답으로 쓴다 |
| `quantity` `profitRate` `averagePrice` | 숫자 텍스트. 수익률은 부호 포함(`+12.4`/`-3.18`), 평단은 없으면 생략 |
| `codeVisible` | `true`면 OCR `code` 필드도 채점(기본 false) |
| `averagePriceVisible` | 기본: `averagePrice`가 있으면 true. 평단이 화면에 없는데 참고값만 있는 경우 `false` |
| `distractors.quantity` | 화면에는 보이지만 선택돼선 안 되는 숫자(거래량·거래대금). 뽑히면 `QTY_FROM_DISTRACTOR` |

## 지표

| 지표 | 정의 | 왜 보는가 |
|---|---|---|
| **행 재현율** | 배정된 정답 행 / 전체 정답 행 | "20개 중 3개만 읽음"을 그대로 잡는다 |
| 행 정밀도 | 배정된 예측 행 / 전체 예측 행 | 허위 행(머리글·총계를 종목으로 뽑음) |
| 종목명 정확도 | 배정된 행 중 이름 정규화 일치 | "다른 종목으로 들어옴" |
| **종목 해석 정확도** | 식별자 있는 배정 행 중 `resolvedCode/Ticker` 일치 | 이름이 살짝 틀려도 리졸버가 만회했는지 |
| 행 전체 정확도 | 종목명·수량·수익률(·보이는 평단) 모두 일치 | 사용자가 수정 없이 넘어갈 수 있는 행 |
| 실패 태그 | `MISSED_ROW` `HALLUCINATED_ROW` `NAME_WRONG` `QTY_WRONG` `QTY_FROM_DISTRACTOR` `RATE_WRONG` `SIGN_FLIPPED` `AVG_PRICE_WRONG` `CODE_WRONG` `UNRESOLVED` `WRONG_RESOLUTION` | 어느 규칙을 고칠지 |

배정 규칙: 코드/티커/해석 결과 일치 > 종목명 유사도(자모 단위 레벱슈타인, 임계값 0.7) — 한 글자 오독("삼성전지")은 같은 행으로 보고 `NAME_WRONG`만 단다.
숫자 파싱은 프로덕션 `parseOcrNumber`·`parseOcrProfitRate`를 쓴다. 평단 허용 오차 0.1%, 수익률 ±0.005pp.

## 실제 캡처 추가 규칙 (`dataset/real/`)

1. 각 증권사 앱의 **보유종목/투자현황 화면**을 기본 해상도로 캡처(스크롤 화면도 포함). `brokers.json`에 없는 앱이면 먼저 등록.
2. **마스킹**: 이름·계좌번호·예수금·총평가금액 등 개인정보는 검정 박스. 종목 행의 숫자는 남긴다(그게 정답).
3. 이미지와 같은 이름의 JSON을 위 스키마로 작성. `synthetic: false`, `source`에 캡처 날짜·앱 버전.
4. `dataset/real/.gitignore`가 이미지를 막고 있다. 마스킹을 확인한 쌍만 `git add -f`로 올린다.
5. `npx tsx benchmarks/ocr/cli.ts dataset --sync` → `manifest.json` 갱신.

## 합성 생성기 — "이상한 구조 수백 개"

```bash
python3 benchmarks/ocr/tools/render_synthetic.py --random 200 --seed 3 --degrade   # dataset/synthetic/random/ 에 200장
npx tsx benchmarks/ocr/cli.ts run --samples $(ls benchmarks/ocr/dataset/synthetic/random/*.json | xargs -n1 basename | sed 's/.json//' | paste -sd,)
```

4가지 레이아웃(2단 리스트·표·거래량 강조·괄호 손익) × 랜덤 폰트 크기·라벨 동의어(평단/매입가/평균단가…)·부호 규칙·열 순서·코드 표시·미국 주식 혼합·축소/JPEG/블러.
종목은 `src/lib/data/instrument-universe.json`에서 뽑아 코드가 실제와 일치한다. 정답 JSON은 그리기와 동시에 생성되므로 전사 오차가 없다.

## 운영 판단 방법

- 리포트 2~5번 표에서 **특정 증권사 열만 낮은 모델**이면 → 그 레이아웃의 실제 캡처를 `dataset/real/`에 보강하고 프롬프트 규칙/전처리(자르기·업스케일)를 그 앱에만 적용.
- `종목 해석 정확도 ≫ 종목명 정확도`면 리졸버가 OCR 오독을 만회하는 중 → 프롬프트보다 리졸버 사전(별칭) 보강이 싸다.
- `QTY_FROM_DISTRACTOR`가 한 앱에 몰리면(키움 거래량) → "거래량 금지" 규칙을 그 앱 힌트와 함께 강화하거나, 회의에서 나온 **재질문 버튼**(120만 주 vs 10주 중 선택)으로 넘긴다.
- 모델 교체는 1번 표(재현율·행 전체 정확도·비용·지연)에서 기본값을 고르고 `src/app/api/ocr/shared.ts`의 `DEFAULT_OCR_MODEL`에 반영 — 프롬프트 해시가 바뀌면 캐시가 자동으로 무효화된다.

## 2026-12-22 합성 기준선에서 나온 것 (`docs/sample-report-synthetic-2026-12-22.md`)

1. **공급자 룰렛**: 운영 기본 모델 `google/gemma-4-31b-it`은 OpenRouter가 14개 공급자에 분산한다. 그중 **OpenInference는 3/3 전부 실패** — 이미지를 실제로 보지 않고 `{"rows": []}` 또는 "삼성전자 1주" 같은 **그럴듯한 가짜 행**을 돌려줬다. 다른 27건은 전부 정상. 프로덕션 `/api/ocr`은 빈 rows를 성공으로 보고 폴백 없이 반환하므로 사용자는 "종목이 없다"를 보게 된다. → 요청에 `provider.ignore=['OpenInference']`(또는 order 지정) + 빈 결과 1회 재시도를 권장. `--repeat 3`으로 재현 가능.
2. **색상 부호 추론이 최대 오류**: `SIGN_FLIPPED` 119건 전부가 무부호+색상 수익률 샘플(신한·NH·DB·키움)에 몰려 있고 부호가 적힌 샘플은 0건. 모델들이 빨강=+/파랑=- 규칙을 못 지킨다. → 모델이 색을 **말하게** 하는(`rateColor` 필드 추가) 프롬프트 변형을 이 하네스로 A/B 하거나, 회의에서 나온 재질문 버튼으로 넘긴다.
3. 종목명 오독은 리졸버가 못 만회하는 경우가 많다(`UNRESOLVED`): 수산아이앤티→"수산아이엔티", 디지틀조선→"디지털조선", 에너토크→"에너토큰" — 자모 단위 퍼지 임계값(0.65)이 짧은 이름에서 너무 엄격하다. → 별칭 사전 또는 임계값 완화를 `rescore`로 검증.
4. `qwen/qwen3.5-9b`가 행 전체 정확도 89.6%로 1위(기본 모델 81.0%), `qwen/qwen3-vl-8b-instruct`가 재현율 100%·종목명 96.6%. 단 **합성 기준**이므로 실제 캡처로 재확인 뒤 `DEFAULT_OCR_MODEL`을 바꾼다.

## adversarial-v1 — 억지 어려운 100장 테스트셋 (2026-12-23)

`dataset/adversarial-v1/` (5테마×20장·1,142행) + 생성기 `tools/adversarial/agent-{a..e}.py` + 결과 `docs/adversarial-v1-report-2026-12-23.md`.
22개 저가 VLM 실측에서 `meta/muse-ember-1.1` 98.2% > `inkling-2-small` 96.9% > `muse-glimmer-1.5` 96.0% > `deepseek-v4.1-flash-1214` 95.0% (운영 기본 `gemma-4-31b-it` 69.4%).
분할 실행 결과 합치기: `npx tsx --tsconfig tsconfig.json benchmarks/ocr/tools/merge_runs.mts <outDir> <runDir...>`.

## 합성 데이터의 한계 (반드시 읽기)

합성 캡처는 실제 앱의 폰트·압축·색·정렬 잡음을 재현하지 못한다. **합성 점수가 높다고 실제 인식률이 높은 게 아니다.**
합성 세트의 용도는 하네스 점검·프롬프트 회귀·"이상한 구조" 스트레스뿐이며, 증권사별 신뢰도는 `dataset/real/` 실제 캡처로만 판단한다.
