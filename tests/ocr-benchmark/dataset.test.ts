import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { DEFAULT_DATASET_DIR, loadDataset, validateGroundTruth, writeManifest } from '../../benchmarks/ocr/src/dataset'
import { buildMarkdown, summarize } from '../../benchmarks/ocr/src/report'
import { defaultModels } from '../../benchmarks/ocr/src/run'
import { aggregate } from '../../benchmarks/ocr/src/score'
import type { RunResult } from '../../benchmarks/ocr/src/types'

test('synthetic 데이터셋: 이미지·정답이 1:1이고 검증 오류가 없다', () => {
  const dataset = loadDataset({ datasetDir: DEFAULT_DATASET_DIR, synthetic: 'only' })
  assert.ok(dataset.samples.length >= 12)
  assert.equal(dataset.issues.filter((issue) => issue.severity === 'error').length, 0)
  for (const sample of dataset.samples) {
    assert.ok(fs.existsSync(sample.imagePath))
    assert.ok(sample.imageDataUrl.startsWith('data:image/'))
    assert.ok(sample.synthetic)
    assert.ok(sample.rows.length > 0)
    assert.ok(sample.brokerInfo, `brokers.json에 ${sample.broker}가 있어야 한다`)
  }
  const excluded = loadDataset({ datasetDir: DEFAULT_DATASET_DIR, synthetic: 'exclude' })
  // real/ 실제 캡처(9장)만 synthetic=false — 전부 실제 캡처여야 한다(비어 있거나 real만).
  assert.ok(excluded.samples.every((sample) => !sample.synthetic))
  assert.ok(excluded.samples.every((sample) => sample.relativePath.startsWith('real')))
})

test('validateGroundTruth: 숫자가 아닌 수량·부호 없는 수익률·식별자 없는 행을 지적한다', () => {
  const issues = validateGroundTruth({
    id: 'x', broker: 'kiwoom', rows: [
      { name: 'A', quantity: 'abc', profitRate: '+1' },
      { name: 'B', quantity: '1', profitRate: '5' },
    ],
  }, 'x.json')
  assert.ok(issues.some((issue) => issue.severity === 'error' && issue.message.includes('quantity')))
  assert.ok(issues.some((issue) => issue.severity === 'warning' && issue.message.includes('부호')))
  assert.ok(issues.filter((issue) => issue.message.includes('code/ticker')).length === 2)
})

test('manifest 생성은 디스크 샘플 수와 일치한다 (임시 디렉터리)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ocr-bench-'))
  fs.copyFileSync(path.join(DEFAULT_DATASET_DIR, 'synthetic', 'hantu-001.png'), path.join(dir, 'hantu-001.png'))
  fs.copyFileSync(path.join(DEFAULT_DATASET_DIR, 'synthetic', 'hantu-001.json'), path.join(dir, 'hantu-001.json'))
  try {
    const manifest = writeManifest(dir)
    assert.equal(manifest.sampleCount, 1)
    assert.equal(manifest.samples[0].image, 'hantu-001.png')
    assert.equal(JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8')).samples[0].id, 'hantu-001')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('리포트: 모델×증권사 행렬과 태그 표가 만들어진다', async () => {
  const base = { request: { status: 'ok' as const, attempts: 1, latencyMs: 5, cached: true }, synthetic: true, pairs: [], rows: [], resolved: [], rowScores: [] }
  const item = (sampleId: string, broker: string, model: string) => ({
    ...base, sampleId, broker, model,
    truthRows: [{ name: '삼성전자', code: '005930', quantity: '12', profitRate: '+12.4' }],
    rowScores: [{ truthIndex: 0, predIndex: null, via: 'none', nameSimilarity: 0, nameExact: false, quantityCorrect: null, quantityFromDistractor: false, profitRateCorrect: null, signCorrect: null, averagePriceCorrect: null, codeCorrect: null, resolvedAny: false, resolvedCorrect: null, rowCorrect: false, tags: ['MISSED_ROW' as const] }],
    summary: aggregate([]),
  })
  const items = [item('shinhan-001', 'shinhan', defaultModels()[0]), item('kiwoom-001', 'kiwoom', defaultModels()[0])]
  for (const entry of items) {
    entry.summary = aggregate([entry as never])
  }
  const results: RunResult = {
    version: 1, runId: 'r', startedAt: '', finishedAt: '', dataset: { dir: '.', sampleCount: 2, syntheticOnly: true, brokers: ['shinhan', 'kiwoom'] },
    models: [defaultModels()[0]], useJsonSchema: false, tickerMap: true, promptHash: 'abc', items: items as never,
  }
  const summaries = await summarize(results)
  const markdown = buildMarkdown(results, summaries, { brokers: loadDataset().brokers })
  assert.ok(markdown.includes('행 재현율 — 모델 × 증권사'))
  assert.ok(markdown.includes('신한투자증권'))
  assert.ok(markdown.includes('`MISSED_ROW`'))
  assert.ok(markdown.includes('합성 스크린샷만'))
})
