# 실제 증권사 캡처 데이터셋

`<broker>/<sample-id>.png` + `<sample-id>.json` 쌍으로 넣는다. 스키마와 마스킹 규칙은 `../../README.md` 참고.
이 폴더의 이미지는 `.gitignore`가 기본적으로 막는다 — **개인정보(이름·계좌번호·예수금·총액)를 검정 박스로 가린 뒤** `git add -f`로 올린다.

권장 구성(앱 1개당 최소): 보유종목 기본 화면 1장 + 스크린롤 1장 + 종목 10개 이상 밀집 화면 1장.

## 실제 캡처 재검증 절차 (adversarial-v1 1차 결과 → real)

2026-12-23 adversarial-v1(합성 100장) 22모델 실측에서 기본 모델을 `meta/muse-ember-1.1`(98.2%)로 교체했다(#423).
같은 하네스로 실제 캡처를 재검증할 때:

```bash
# 1) <broker>/<id>.png(+jpg) + <id>.json (정답) 을 아래 폴더에 — 개인정보 마스킹 후
#    kiwoom/ samsung/ miraeasset/ nh/ toss/ shinhan/ kb/ hantu/ hanwha/ db/ kakaopay/ ebest/
# 2) 검증
npx tsx benchmarks/ocr/cli.ts dataset --dir benchmarks/ocr/dataset/real --strict
# 3) 실측 (신규 기본 + 가성비 + 경쟁 + 기존 기본 비교, 공급자 변동 대비 --repeat 2)
npx tsx benchmarks/ocr/cli.ts run --dir benchmarks/ocr/dataset/real --repeat 2 --concurrency 4 \
  --models meta/muse-ember-1.1,deepseek/deepseek-v4.1-flash-1214,thinkingmachines/inkling-2-small,meta/muse-glimmer-1.5,openai/gpt-6-luna,google/gemma-4-31b-it
# 4) 결과 → benchmarks/ocr/docs/ 에 기록, 기본 모델이 실제 캡처에서도 우위인지 확인
```
아직 실제 캡처가 없어(로컬 머신 검색 결과 없음) 이 재검증은 캡처 확보 후 진행한다 — #418.
