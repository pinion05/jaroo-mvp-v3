# adversarial-v1 — "억지 어려운" 증권사 MTS 100장 벤치마크 제작 브리프

목표: 실제 증권사 앱 화면을 흉내낸 **합성 MTS 스크린샷 100장 + 정답 JSON**. 일부러 구조·표현·가독성을 어렵게(억지로) 만들어 VLM OCR을
"예방 주사"하는 용도다. 주의점: **어려워도 사람이 차분히 보면 정답을 읽을 수 있어야 한다**(글자 겹침·잘림·판독 불가 금지).
평가 도구는 `benchmarks/ocr` 기존 하네스(`cli.ts dataset` → `cli.ts run`)를 그대로 쓴다 — 스키마·채점 규칙은 `benchmarks/ocr/README.md`.

## 산출물 규칙 (에이전트 공통)
- 이미지: `<out_dir>/<id>.png` (또는 품질저하용 `.jpg`), 정답: `<out_dir>/<id>.json` — **같은 이름**
- `id` = `<agent>-<3자리>` 예: `adv-a-001`
- 공용 헬퍼: `benchmarks/ocr/tools/adversarial/_common.py` (폰트·유니버스·`make_stock_rows`·`truth_row`·`write_sample`)
- 생성 스크립트 저장: `benchmarks/ocr/tools/adversarial/agent-<a|b|c|d|e>.py` (고정 seed, 재실행 시 같은 결과)
- **정답은 그리기에 쓴 변수에서 바로 만든다**(손으로 수정 금지). 수익률 자릿수는 화면에 그린 자릿수와 동일하게.
- 종목명·코드/티커: `src/lib/data/instrument-universe.json` 에서 뽑는다(행의 70% 이상 code 또는 ticker 포함).
- `broker` ∈ `kiwoom,samsung,miraeasset,nh,toss,shinhan,kb,hantu,hanwha,db,kakaopay,ebest,other` (20장에 고루 분포).
- 행 수: 대부분 5~18, 일부 20~30. 화면 크기: 1080×2340, 1080×2400, 1170×2532, 900×2000, 720×1600 등 다양하게.
- `truth` 공통 필드: `id, broker, app, screen, image, synthetic:true, source:"adversarial-v1 <에이전트> <테마>", notes, tags:[...], rows:[...]`.
- `rows[]`: `{name, code?|ticker?, quantity:"12", profitRate:"+12.4", averagePrice?:"71500", codeVisible:bool,
  averagePriceVisible?(기본 표시), distractors?:{quantity:["1,234,567", ...], averagePrice:[...]}}`
  - `quantity`/`profitRate`/`averagePrice` 는 **화면에 그린 값** 그대로(쉼표/단위 붙여도 됨 — 숫자로 파싱 가능해야 함).
  - `profitRate` 부호 필수(0 이 아니면): 화면에 색만 있으면 그 색 기준으로 부호를 정답에 적는다.
  - `distractors.quantity`: 그 행 근처에 있지만 보유수량이 **아닌** 큰 숫자들(거래량·거래대금·현재가·평가금액·매입금액·전일대비 등, 그린 문자열 그대로).
  - `codeVisible: true` 는 종목코드가 행에 실제로 인쇄된 경우만(그 값은 `code`).
- 같은 화면 안에 같은 종목명을 두 번 넣지 않는다(행 배정 혼선 방지).
- 화면에 종목 행이 아닌 숫자(총평가금액·예수금·수익률 요약·이벤트 배너 등)를 넣는 것은 환영 — 단 정답 `rows`에는 넣지 않는다.
- 검증: `cd /home/pinion/jaroo-mvp-v3 && npx tsx benchmarks/ocr/cli.ts dataset --dir <out_dir>` → **error 0** (warning 최소화).
- 완료 후 `read_image`로 자기 이미지 2~3장을 직접 눈으로 확인해 글자·정답이 맞는지 점검.

## 정답 JSON 예시
```json
{
  "id": "adv-a-001", "broker": "shinhan", "app": "신한 SOL증권", "screen": "보유종목", "image": "adv-a-001.png",
  "synthetic": true, "source": "adversarial-v1 agent a 숫자 함정", "notes": "거래량 강조형", "tags": ["volume-trap", "dense"],
  "rows": [
    {"name": "수산아이앤티", "code": "050960", "quantity": "21", "profitRate": "+38.97", "averagePrice": "39435",
     "codeVisible": false, "averagePriceVisible": true,
     "distractors": {"quantity": ["3,590,970", "1,234,567"], "averagePrice": ["1,234,567"]}}
  ]
}
```
