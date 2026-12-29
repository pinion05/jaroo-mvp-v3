// 분할 실행한 results.json(모델 그룹별)을 하나로 합쳐 report.md/summary.json/results.json 생성.
//   npx tsx --tsconfig tsconfig.json benchmarks/ocr/tools/merge_runs.mts <outDir> <runDir1> <runDir2> ...
import fs from 'node:fs'
import path from 'node:path'
import { buildMarkdown, buildSummaryJson, summarize } from '../src/report'
import { loadDataset } from '../src/dataset'
import type { RunResult } from '../src/types'

const [outDir, ...runDirs] = process.argv.slice(2)
if (!outDir || runDirs.length === 0) {
  console.error('usage: merge_runs.mts <outDir> <runDir...>')
  process.exit(2)
}
const runs = runDirs.map((dir) => JSON.parse(fs.readFileSync(path.join(dir, 'results.json'), 'utf8')) as RunResult)
// 같은 (sampleId, model, repeat) 항목이 뒤 실행에 있으면 뒤 것을 쓴다(예: 특정 샘플 이미지 수정 후 재실행분).
const byKey = new Map<string, RunResult['items'][number]>()
for (const run of runs) {
  for (const item of run.items) {
    byKey.set(`${item.sampleId}|${item.model}|${item.repeat ?? 0}`, item)
  }
}
const items = [...byKey.values()]
items.sort((a, b) => a.sampleId.localeCompare(b.sampleId) || a.model.localeCompare(b.model) || (a.repeat ?? 0) - (b.repeat ?? 0))
const models = [...new Set(runs.flatMap((run) => run.models))]
const merged: RunResult = {
  ...runs[0],
  runId: `merged-${runs[0].runId}`,
  startedAt: runs.map((run) => run.startedAt).sort()[0],
  finishedAt: runs.map((run) => run.finishedAt).sort().at(-1) ?? runs[0].finishedAt,
  models,
  items,
  dataset: runs[0].dataset,
}
const summaries = await summarize(merged)
fs.mkdirSync(outDir, { recursive: true })
const markdown = buildMarkdown(merged, summaries, { brokers: loadDataset().brokers, maxFailureEntries: 80 })
fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(merged, null, 1))
fs.writeFileSync(path.join(outDir, 'report.md'), markdown)
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(buildSummaryJson(merged, summaries), null, 1))
console.log(`merged ${runs.length} runs → ${outDir} (${models.length} models, ${items.length} items)`)
for (const [model, summary] of summaries.byModel) {
  console.log(`${model.padEnd(44)} row=${(summary.rowAccuracy! * 100).toFixed(1)}% recall=${(summary.rowRecall! * 100).toFixed(1)}% name=${(summary.nameAccuracy! * 100).toFixed(1)}% res=${(summary.resolutionAccuracy! * 100).toFixed(1)}% perfect=${summary.perfectSamples}/${summary.samples} err=${summary.requestErrors} cost=${(summary.totalCost ?? 0).toFixed(4)}`)
}
