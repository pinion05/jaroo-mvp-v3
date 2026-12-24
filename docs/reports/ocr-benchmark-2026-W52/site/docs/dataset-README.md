# adversarial-v1 — 억지 어려운 증권사 MTS 벤치마크 (100장 · 1,142행)

2026-12-23 제작. 실제 앱 캡처를 대체하는 **합성** 세트로, 증권사 MTS UI를 일부러 어렵게(빽빽함·저가독성·숫자 함정·라벨 변형·형식
장난) 만들어 VLM OCR을 "예방 주사"하는 용도다. 모든 이미지·정답은 생성 스크립트로 만들어 재현 가능하며, 정답은 그리기에 쓴
변수에서 직접 생성한다.

## 구성 (5개 생성기 × 20장)

| 폴더 | 생성기 | 테마 | 이미지 | 행 |
|---|---|---|---|---|
| `agent-a/` | `tools/adversarial/agent-a.py` | **숫자 함정** — 거래량(파랑 대형)·거래대금·현재가·평가금액·매입금액 미끼, 보유수량은 작게. 요약 숫자(총평가금액·예수금·당일손익), 괄호형 손익(`-13,263 (6.8%)`)·색상-only·▲▼·공백형 수익률 | 20 | 177 |
| `agent-b/` | `agent-b.py` | **밀집·저가독성** — 15~30행, 16~24px 폰트, 행높이 60~88px, 저대비 회색·다크 모드 4장, 중간 헤더 반복·헤더 스크롤아웃, 섹션(국내/해외/ETF)+합계/소계, 2줄 행, 720px 저해상도 | 20 | 434 |
| `agent-c/` | `agent-c.py` | **레이아웃 파괴** — 2열 카드 그리드·배지(급등/신고가), 프로모션 배너(최대 500만원), 워터마크·글레어, JPEG q40~55+블러, 2~4도 회전, 다크 테마, 픽셀/세리프 폰트 섞기 | 20 | 154 |
| `agent-d/` | `agent-d.py` | **라벨·형식 다양성** — 평단/평균단가/매입가/매입평균가격/Avg Price…, 미국주식($·소수 수량 0.25 등) 9장, 한미 혼합, ETF/ETN 긴 이름, 인라인 라벨(헤더 없음), 7가지 수익률 표기 | 20 | 181 |
| `agent-e/` | `agent-e.py` | **실제 앱 모형 12증권사 + 극단 8장** — 키움(거래량 강조)·신한(2단 16행)·삼성(괄호형)·토스(볼드) 등 12앱 모형, 1~2종목+거대 배너, 29행 극밀집, 0.00%·1주, 123,456 같은 큰 숫자, 우선주/스팩/리츠/ETN 이름, 스크롤 경계, 풀블리드+스크롤바, 국내/해외 섹션+합계 | 20 | 196 |

전체 100장 · 1,142행 · 증권사 id 13개. `manifest.json`은 `cli.ts dataset --sync` 생성.

## 정답 스키마·채점
- `benchmarks/ocr/README.md` 와 동일(`rows[].name, code|ticker, quantity, profitRate, averagePrice?, codeVisible, averagePriceVisible?, distractors?`).
- `distractors.quantity`: 그 행에 그려진 보유수량이 **아닌** 숫자들(거래량·거래대금·현재가·평가금액·매입금액 등) — 모델이 이를 수량으로 뽑으면 `QTY_FROM_DISTRACTOR` 태그.

## 재생성
```bash
cd benchmarks/ocr/tools/adversarial
for x in a b c d e; do python3 agent-$x.py; done
cd ../../../.. && npx tsx benchmarks/ocr/cli.ts dataset --dir benchmarks/ocr/dataset/adversarial-v1 --sync
```
- `agent-a.py`는 리드가 직접 작성(서브에이전트 지연으로 대체) — `_common.py` 공용.
- 각 스크립트는 고정 seed(대부분 20261223)로 결정적이다.

## 결과
2026-12-23 22개 VLM 실측(OpenRouter, 총 $2.79): `benchmarks/ocr/docs/adversarial-v1-report-2026-12-23.md` — 1위 `meta/muse-ember-1.1`(98.2%), 가성비 `deepseek/deepseek-v4.1-flash-1214`(95.0%, $0.053/100장), 운영 기본 `google/gemma-4-31b-it` 69.4%. 상세 리포트 `adversarial-v1-report-detail-2026-12-23.md`.

실행 예:
```bash
npx tsx benchmarks/ocr/cli.ts run --dir benchmarks/ocr/dataset/adversarial-v1 --models meta/muse-ember-1.1,deepseek/deepseek-v4.1-flash-1214
```

## 주의
합성이다. 실제 앱의 폰트·안티에일리어싱·압축·실제 약관 문구를 재현하지 않는다. 목적은 "어려운 분포에서 모델 순위와 실패 모드"를
가려내는 것 — 실제 캡처(`dataset/real/`)로 최종 확인해야 한다.
