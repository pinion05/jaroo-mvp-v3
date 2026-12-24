#!/usr/bin/env python3
"""실제 캡처 리포트 생성기 — OCR 결과 + 파이프라인 종단(운영 코드 기준선 / code-aware 프로토타입) + 정답 메타를 묶어 마크다운을 쓴다.
   python3 benchmarks/ocr/tools/real_report.py
   입력: artifacts/ocr-bench/real-captures-2026-12-23/results.json, real-pipeline-2026-12-23/, real-pipeline-codeaware-2026-12-23/, benchmarks/ocr/dataset/real/
   출력: benchmarks/ocr/docs/real-captures-report-2026-12-23.md"""
import glob, json, os, sys
from collections import Counter
R = 'artifacts/ocr-bench'
res = json.load(open(f'{R}/real-captures-2026-12-23/results.json'))
base = {a['model']: a for a in json.load(open(f'{R}/real-pipeline-2026-12-23/pipeline-summary.json'))}
code = {a['model']: a for a in json.load(open(f'{R}/resolver-modes/real-final/pipeline-summary.json'))}
import os
_uni = f'{R}/resolver-modes/real-universe/pipeline-summary.json'
univ = {a['model']: a for a in json.load(open(_uni))} if os.path.exists(_uni) else {}
truth = {}
for f in sorted(glob.glob('benchmarks/ocr/dataset/real/*/*.json')):
    if f.endswith('manifest.json'): continue
    d = json.load(open(f, encoding='utf-8')); truth[d['id']] = d
ids = sorted(truth)
n_rows = sum(len(t['rows']) for t in truth.values())
items = res['items']
def wavg(its, key):
    n = de = 0
    for i in its:
        sm = i['summary']
        if sm[key] is None or not sm['matched']: continue
        n += sm[key] * sm['matched']; de += sm['matched']
    return n / de if de else None
def pct(v): return '–' if v is None else f"{v*100:.1f}%"
def shinhan_tags(m):
    c = Counter()
    for it in items:
        if it['model'] == m and 'shinhan' in it['sampleId']:
            for rs in it['rowScores']:
                for t in set(rs['tags']): c[t] += 1
    return c
rows = []
for m in res['models']:
    its = [i for i in items if i['model'] == m]
    sh = [i for i in its if 'shinhan' in i['sampleId']]
    rows.append(dict(m=m, truth=sum(i['summary']['truthRows'] for i in its), matched=sum(i['summary']['matched'] for i in its), pred=sum(i['summary']['predRows'] for i in its),
        row=wavg(its, 'rowAccuracy'), name=wavg(its, 'nameAccuracy'), qty=wavg(its, 'quantityAccuracy'), rate=wavg(its, 'profitRateAccuracy'), avg=wavg(its, 'averagePriceAccuracy'), res=wavg(its, 'resolutionAccuracy'),
        perfect=sum(i['summary']['perfectSamples'] for i in its), errs=sum(1 for i in its if i['request']['status'] == 'error'),
        sh_ok=sum(round((i['summary']['rowAccuracy'] or 0) * i['summary']['matched']) for i in sh), sh_err=sum(1 for i in sh if i['request']['status'] == 'error'),
        cost=sum((i['request'].get('usage') or {}).get('cost', 0) or 0 for i in its)))
rows.sort(key=lambda r: (-(r['row'] or 0), -(r['perfect'] or 0), -(r['matched'] / r['truth'])))
total_cost = sum(r['cost'] for r in rows)
errs_total = sum(r['errs'] for r in rows)
n_samples = len(ids); n_models = len(res['models'])
exp_total = next(iter(code.values()))['truth']
top = rows[0]
L = []
L.append(f'# 실제 증권사 앱 캡처 벤치마크 — OCR + 풀 파이프라인 (2026-12-23)\n')
L.append(f'> 사용자가 직접 제공한 실제 MTS 캡처 **{n_samples}장({n_rows}행)** 으로 같은 OCR 벤치마크({n_models}모델)와 풀 파이프라인 종단 평가를 실행. 1회 반복, 22모델 총 비용 ≈ ${total_cost:.2f}.\n')
L.append('## 데이터셋 — `benchmarks/ocr/dataset/real/`\n')
L.append('| ID | 증권사/앱 | 화면 | 행 | 특징 |\n|---|---|---|---|---|')
for sid in ids:
    t = truth[sid]
    L.append(f"| `{sid}` | {t['broker']} · {t.get('app','')} | {t.get('screen','')} | {len(t['rows'])} | {t.get('notes','')[:110]}… |")
L.append("""
**실제 캡처라서 스키마·채점기를 확장한 부분**
- `quantityVisible: false`: 화면에 보유수량 열이 없거나 잘린 4행(`real-other-01`) — `quantity ""` 허용, 수량 채점 제외.
- `nameAlternates` / `profitRateAlternates`: 줄바꿈·약칭·전체 이름, 해외잔고의 원/외화 두 벌 수익률 허용.
- 말줄임 정답 이름(`KODEX 200타겟위클리커버…`)은 예측이 접두어로 시작하면 일치. 동명 중복 행(계좌별 삼성전자 3행)은 수량·수익률로 tie-break.
- `codeVisible: true`(신한 2장): 종목코드가 화면에 보여 OCR `code` 필드를 채점. 영문 포함 코드(`0205H0`, `0007J0`) 포함.
- 채점기 수정: `QTY_FROM_DISTRACTOR` 가 수량·평단 둘 다에서 나와 행당 두 번 세어지던 중복을 제거(전 저장 결과 재채점 — 합성 순위·행 정확도 불변, 최대 0.09pp).
- 개인정보 주의: `real-nh-01` 캡처에 계좌번호가 보인다 — 공개 저장소에 이미지를 커밋하지 말 것.
""")
L.append(f'## OCR 결과 — {n_models}모델 × {n_samples}장 (정답 {n_rows}행)\n')
L.append('| 순위 | 모델 | 행 정확도 | 재현율 | 정밀도 | 종목명 | 수량 | 수익률 | 평단 | 종목해석 | 완전샘플 | 오류 | **신한 10행** | 비용 |\n|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
for i, r in enumerate(rows, 1):
    tag = ' **(운영 기본)**' if r['m'] == 'google/gemma-4-31b-it' else (' **(채택)**' if r['m'] == 'meta/muse-ember-1.1' else '')
    L.append(f"| {i} | `{r['m']}`{tag} | **{pct(r['row'])}** | {pct(r['matched']/r['truth'])} | {pct(r['matched']/r['pred'] if r['pred'] else 0)} | {pct(r['name'])} | {pct(r['qty'])} | {pct(r['rate'])} | {pct(r['avg'])} | {pct(r['res'])} | {r['perfect']}/{n_samples} | {r['errs']} | **{r['sh_ok']}/10**{'' if not r['sh_err'] else f' (오류 {r['sh_err']})'} | ${r['cost']:.4f} |")
L.append(f"""
- 필드별 정확도는 **그 필드를 채점할 수 있는 배정 행 기준**(수량 미표시 4행·평단 미표시 행은 분모 제외).
- 1회 반복이라 일시적 빈 응답이 섞여 있다(총 {errs_total}/{n_models*n_samples} = {errs_total/(n_models*n_samples)*100:.1f}%). 신한 2장에서 추론형 모델의 `finish=length`(토큰 소진)이 집중: inkling-2-mini·deepseek-v4-flash-vision-exp 는 2장 모두 실패.
""")
L.append("""### 신한 SOL증권 2장이 가르는 것 — 실캡처 9장에서 안 보이던 차이

신한 화면은 카드마다 **거래량(큰 글씨 "N주")·당일등락률(빨강 양수)·보유 수익률(파랑 음수)** 이 함께 있다. 정답은 보유수량(회색 "N주")과 보유 수익률.

| 모델 | 신한 정답 | 거래량→수량 오인 | 부호 반전 | 수익률 오독 | 종목명 오독 | 비고 |
|---|---|---|---|---|---|---|""")
must = {'google/gemma-4-31b-it', 'google/gemini-3.5-flash-lite', 'qwen/qwen3.5-9b', 'openai/gpt-5-nano'}
shown, seen = [], set()
for r in sorted(rows, key=lambda r: (-(r['sh_ok'] or 0), -(r['row'] or 0))):
    if r['m'] in seen: continue
    if len([x for x in shown if x['m'] not in must]) < 12 or r['m'] in must:
        shown.append(r); seen.add(r['m'])
for r in shown:
    c = shinhan_tags(r['m'])
    L.append(f"| `{r['m']}` | **{r['sh_ok']}/10** | {c.get('QTY_FROM_DISTRACTOR',0)} | {c.get('SIGN_FLIPPED',0)} | {c.get('RATE_WRONG',0)} | {c.get('NAME_WRONG',0)} | {'빈 응답 '+str(r['sh_err'])+'건' if r['sh_err'] else ''} |")
gem = next(r for r in rows if r['m'] == 'google/gemini-3.5-flash-lite'); gemm = next(r for r in rows if r['m'] == 'google/gemma-4-31b-it'); muse = next(r for r in rows if r['m'] == 'meta/muse-ember-1.1')
L.append(f"""
- **깨끗한 9장에서 공동 1위였던 `gemini-3.5-flash-lite`는 신한에서 0/10** — 10행 전부 거래량(`326,010주` 등)을 보유수량으로 읽었다(`QTY_FROM_DISTRACTOR` 10). 전체 순위도 17위로 떨어졌다. 실캡처 9장만 보고 채택했다면 함정 화면에서 무너지는 모델을 뽑을 뻔한 것이다.
- **`gemma-4-31b-it`(교체 전 기본) 4/10** — 1번 화면은 제대로 읽지만 2번 화면(선택 카드 테두리·2줄 종목명)에서는 카드 전체를 **거래량=수량·등락률=수익률·현재가=평단** 으로 뒤집어 읽었다. 레이아웃이 조금만 바뀌어도 행 해석이 흔들리는 구조적 취약성.
- **`meta/muse-ember-1.1`(채택) 9/10** — 잃은 1행은 유니버스에 없는 SPAC(`0205H0`) 해석 실패. `deepseek-1214`·`mistral-5-flash`·`inkling-2-small`·`gpt-6-luna`도 9/10으로 상위 그룹이 함정 화면에서 갈린다. → 앞서 "9장에선 gemma와 차이가 없다"던 질문의 답: **함정 화면 2장을 넣자 합성 벤치마크가 예측한 서열대로 갈렸다.**
- `에스케이탄관제14호기업인수목적`은 상위 모델도 `증권제…`로 오독(증권 맥락 선행편향) — 코드가 함께 보여도 리졸버가 코드를 쓰지 않으면 살릴 수 없다(아래).
""")
L.append(f'## 풀 파이프라인 종단 (프로덕션 코드 origin/master 034bfd8, 시세 스텁) — 기대 보유 {exp_total}개/모델\n')
L.append("""기대 보유 = 40행 중 ①수량 미표시 4행(자동 적용 불가) ②코드/티커 미상 3행(비올·삼영·파미셀) 제외, ③동일 코드 3행(삼성전자 현금/대출)은 프로덕션 집계로 1보유 합산 → **31보유**. 평단 없는 행은 임의 시세 스텁으로 평단 역산(값 비교 제외).

### 발견 1 — 운영 리졸버가 **화면의 종목코드를 무시**하고, 이름이 실패하면 **미국 퍼지 티커가 행을 삼킨다**

`/api/instruments/resolve` 의 조회 순서는 `resolvedCode → resolvedTicker → name` 인데, 갓 OCR된 행의 `resolvedCode` 는 비어 있고 **VLM 이 읽은 `code`(`396300`)는 어느 조회에도 쓰이지 않는다**. 이름_lookup이 실패한 한국 주식은 미국 퍼지 티커맵 후보(가시 임계 0.65)로 넘어가 첫 후보가 자동 선택된다:

- `HT로보틱스`(396300, 개명 전 이름 `세아메카닉스`만 유니버스에 있음) → 이름 실패 → **`DUKE Robotics Corp.`(DUKR)로 자동 확정** → 최종 저장 행에 한국 코드 `396300`과 미국 티커 `DUKR`가 **함께** 들어간다(하이브리드 행, 검증은 통과).
- 신한 2장을 넣은 기준선에서 상위 6개 모델 전부 이 하이브리드 1건. 합성 100장에서는 모델당 2~52건(22모델 합계 309건).

### 발견 2 — 리졸버 수정: **PR #425 머지·운영 배포 완료(2026-12-23 17:39 KST, `c1a6caa`)**

조회 순서에 **"화면 코드/티커 정확 일치"** 를 추가한다: ① 확정 해석 ② 이름 ③ 이름이 실패했을 때만 화면 코드·티커 **정확 일치**(한 글자라도 틀리면 근사 매칭 안 함) ④ 동명이인은 화면 코드가 이름 후보 안에 있으면 코드 우선(`F&F` 007700/383220). 기존 단위·회귀 테스트 28개 통과 + 추가 5개.

| 모델 | **운영 코드(기준선)** | **PR #425** | **+ 유니버스 갱신(#426·#427)** | 변화(누적) | 완전샘플 | 하이브리드 행 | 미해석 | 오매칭 |
|---|---|---|---|---|---|---|---|---|""")
order = sorted(code.values(), key=lambda a: (-(a['rowCorrect'] / a['truth']), -(a['rowCorrect'] / max(a['matched'], 1))))
for i, a in enumerate(order, 1):
    b = base[a['model']]; t = a['truth']; u2 = univ.get(a['model'])
    mid = f"{a['rowCorrect']/t*100:.1f}%" if u2 else f"**{a['rowCorrect']/t*100:.1f}% ({a['rowCorrect']}/{t})**"
    last = u2
    cum = ((u2 or a)['rowCorrect'] - b['rowCorrect']) / t * 100 if u2 else (a['rowCorrect'] - b['rowCorrect']) / t * 100
    L.append(f"| {i}. `{a['model']}` | {b['rowCorrect']/t*100:.1f}% ({b['rowCorrect']}/{t}) | {mid} | **{last['rowCorrect']/t*100:.1f}% ({last['rowCorrect']}/{t})** | {cum:+.1f}pp | {b['perfect']}→{a['perfect']}→{last['perfect']}/{a['samples']} | {b['hybrid']}→{a['hybrid']}→{last['hybrid']} | {b['tags'].get('UNRESOLVED',0)}→{a['tags'].get('UNRESOLVED',0)}→{last['tags'].get('UNRESOLVED',0)} | {b['tags'].get('WRONG_IDENTITY',0)}→{a['tags'].get('WRONG_IDENTITY',0)}→{last['tags'].get('WRONG_IDENTITY',0)} |")
T = sum(a['truth'] for a in code.values()); tb = sum(b['rowCorrect'] for b in base.values()); tn = sum(a['rowCorrect'] for a in code.values())
tu = sum(a['rowCorrect'] for a in univ.values()) if univ else tn
L.append(f"| **22모델 합계** | {tb/T*100:.1f}% | {tn/T*100:.1f}% | **{tu/T*100:.1f}%** | {(tu-tb)/T*100:+.1f}pp | | {sum(b['hybrid'] for b in base.values())}→{sum(a['hybrid'] for a in code.values())}→{sum(a['hybrid'] for a in (univ or code).values())} | | |")
L.append("""
합성 100장(1,142행)에 같은 프로토타입을 적용하면: `muse-ember-1.1` **95.3% → 96.5%(완전샘플 68 → 78/100, 미해석 17 → 8)**, 22모델 평균 **79.0% → 82.3%(+3.3pp)**, 하이브리드 행 309 → 168. 상세는 `artifacts/ocr-bench/adversarial-v1-pipeline-codeaware/`.

약한 모델의 오답이 일부 늘어난 것(예: gemma-26b WRONG_ID 10→12)은 측정상 자연스럽다 — 전에는 미해석으로 버려지던 행이 코드로 살아나면서, 그 모델이 **잘못 읽은 수량·평단**이 이제 드러난다. 리졸버가 나빠진 게 아니라 OCR 오독이 가려지지 않게 된 것이다.

### 유니버스 갱신 (PR #426 · #427, 2026-12-23 머지·운영 배포 19:04 KST)

유니버스를 실시간 상장 목록으로 재생성했다 — **16,147 → 23,398종**.

| 대상 | 소스 | 결과 |
|---|---|---|
| KR 주식 | KRX KIND | 2,774 현재상장(정본=현재 상호, 옛 상호는 별칭: `HT로보틱스`←`세아메카닉스` 등 457건) + 폐지 이력 보존(`대유위니아`, `비올`) |
| KR ETF/ETN | 네이버 금융(전체 이름) | 1,206 / 362 + 이력 |
| US 주식 | SEC + kr-us 한글명 맵 | 10,314 + **한국어 별칭 8,181**(`샌디스크`, `알파벳 Class A`, …) |
| US ETF | Nasdaq Trader SymDir | **5,889종**(`SOXL`, `TQQQ`, …) — 기존 `QQQ`·`SPY`도 kind `etf`로 정리 |

| 단계 | 실캡처 22모델 합계(682) | muse-ember-1.1 | 합성 22모델 합계(25,124) |
|---|---|---|---|
| 운영 코드 | 65.25% | 90.3% (28/31) | 78.98% |
| PR #425 (리졸버) | 68.62% | 93.5% (29/31) | 82.90% |
| **+ 유니버스 갱신** | **72.87% (+4.25pp)** | **100% (31/31, 완전샘플 9/11)** | 82.97% (+0.07pp) |

- 합성은 정답 셋이 구 유니버스로 만들어져 개선 여지가 작다(미해석 984→970, 완전샘플 1,200→1,215).
- **빌드 교훈**: 3.9MB JSON을 TS 모듈로 정적 import하면 Next 빌드의 타입 추론이 768MB 힙을 넘어 운영 배포가 실패했다(#426 직후). `loadInstrumentUniverse()`로 런타임 `fs` 로드를 바꿔 해결(#427). runner에 `src/lib/data` 복사가 빠져 있어 **크롤러의 ETF/ETN 타입 맵이 운영에서 항상 비어 있던 잠복 결함**도 같이 고쳤다.
- 남은 미해석 1건(일부 모델): OCR 이름·코드가 둘 다 유니버스와 안 맞는 경우(예: `샌디스코`) — 수동 확인.

## 한계
- 표본 11장·40행(파이프라인 31보유)·1회 반복 — 통계적 힘이 약하다. 다만 신한 2장의 거래량 오인(10/10)·하이브리드 행은 반복 없이도 명백한 구조적 실패다.
- 정답 판독은 수동 전사 + 확대 검증(`이뮨온시아`·`인벤테라`는 저해상도에서 오독하기 쉬워 7배 확대로 확정).
- 파이프라인 시세는 정답 평단·수익률 기반 스텁, 기존 포트폴리오는 빈 상태. 폴백 체인·브라우저 UI·실제 저장은 미포함.
- 증권사 식별: 키움·NH나무·토스·신한 4곳, 나머지 6장은 `other`.
- 원본: `artifacts/ocr-bench/real-captures-2026-12-23/` · `real-pipeline-2026-12-23/`(기준선) · `resolver-modes/`(4변형, `real-final`·`synth-final`=머지본) · 사이트 `real.html`
""")
out = 'benchmarks/ocr/docs/real-captures-report-2026-12-23.md'
open(out, 'w', encoding='utf-8').write('\n'.join(L))
print('written', out, '| samples', n_samples, 'rows', n_rows, 'expected', exp_total, 'cost', round(total_cost, 4))
