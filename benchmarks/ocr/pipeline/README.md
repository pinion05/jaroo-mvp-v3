# 풀 파이프라인 평가 (adversarial-v1)

저장된 OCR 모델 응답(`artifacts/ocr-bench/adversarial-v1-full/results.json` 의 `rows`)을 **프로덕션 파이프라인 코드**에 통과시켜
최종 포트폴리오 저장 스키마까지 검증한다(OpenRouter 재호출 없음, 비용 0).

```
OCR rows → buildOcrSourceRows → toReviewRow → POST /api/instruments/resolve (핸들러 직접 호출)
 → applyInstrumentResolutionResult → applyReviewCandidate → resolutionState==='resolved' 필터
 → aggregateResolvedOcrReviewRows → fillMissingAveragePricesFromQuotes (시세 스텁) → markMissingAveragePriceErrors
 → buildMergeRowsFromReviewRows → buildAppliedPortfolioFromMergeRows → planPortfolioMerge(기존 빈)
 → mapAppliedRowsToSaveRows → getPortfolioRowsValidationError → buildPortfolioItemsFromAppliedHomePortfolioRows/buildHomeHoldingsFromPortfolioItems
```

- `run_pipeline_eval.ts` — 평가기. `--results <results.json> --dataset <adversarial-v1> --resolve-cache <cache.json> --out <dir>`
- `resolve_shard.mts` — 유니크 OCR 행(3,483개)을 실제 `/api/instruments/resolve` POST 핸들러로 12분할 병렬 해석(한국어 오독명이 행당 ~0.85s라 사전 병렬화).
- **주의**: `@/lib/...` 임포트는 실행하는 리포의 `src/` 를 쓴다. 이 평가는 origin/master(034bfd8, PR #423 머지 시점) 워크트리에서 실행했다 —
  로컬 master(bede00f)는 `ocr-portfolio-apply`·`ocr-review-aggregation`·`portfolio-sync` 가 낡아 결과가 조금 다를 수 있다.
  재현: `git worktree add /tmp/wt origin/master && cd /tmp/wt && npm ci && npx tsx --tsconfig tsconfig.json <이 스크립트> ...`
- 시세 스텁: `fillMissingAveragePricesFromQuotes` 의 fetcher 를 가짜로 주입 — 정답 평단·수익률로 계산한 현재가(avg×(1+rate/100))를
  정답 종목 코드/티커에만 `status:'ok'` 로 응답(다른 종목은 `status:'error'`). 평단 미표시 화면(agent-a 47행)의 정답 평단은
  `distractors` 에서 재구성(매입금액/수량 또는 table 스타일 마지막 distractor).
