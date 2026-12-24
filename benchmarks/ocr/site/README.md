# adversarial-v1 연구 뷰어 사이트 (정적 HTML)

```bash
# 1) 사이트 빌드 — 결과(results.json)·데이터셋(이미지/정답 JSON) → artifacts/ocr-bench/site/
npx tsx --tsconfig tsconfig.json benchmarks/ocr/site/build_site.ts
#    옵션: --results <results.json> --dataset <adversarial-v1 dir> --out <siteDir>
# 2) 정적 서버 (의존성 0)
node benchmarks/ocr/site/serve.mjs artifacts/ocr-bench/site 8801 0.0.0.0
# → http://127.0.0.1:8801/  (폰: http://<tailscale-ip>:8801/)
```

- `prep_assets.py` — 원본 복사 + `assets/full/*.jpg`(h≤1400) · `assets/thumb/*.jpg`(w280)
- `build_site.ts` — 페이지 생성: `index` · `leaderboard` · `themes` · `samples`(갤러리) · `samples/<id>.html`(100) · `models/<slug>.html`(22) · `method` · `data/samples/<id>.json`(샘플별 22모델 예측) · `docs/`
- `serve.mjs` — 정적 파일 서버
- 데이터 의존: `artifacts/ocr-bench/adversarial-v1-full/results.json`(merge_runs.mts 산출) + `benchmarks/ocr/dataset/adversarial-v1/`
