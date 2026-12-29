// 저장된 results.json 의 항목별 summary 를 현재 aggregate() 규칙으로 다시 계산하고 summary.json/report.md 를 재생성(API·해석 호출 없음).
//   npx tsx --tsconfig tsconfig.json benchmarks/ocr/tools/reaggregate-results.mts <runDir> [<runDir>...]
import fs from 'node:fs'
import path from 'node:path'
import { aggregate, scoreSample } from '../src/score'
import { summarize, buildMarkdown, buildSummaryJson } from '../src/report'
import { loadDataset } from '../src/dataset'
import type { RunResult, SampleScore } from '../src/types'

for (const dir of process.argv.slice(2)) {
  const file = path.join(dir, 'results.json')
  const result = JSON.parse(fs.readFileSync(file, 'utf8')) as RunResult
  // 저장된 rows/resolved/truthRows 를 현재 채점기(align+score)로 다시 채점한다. 모델 호출·해석은 다시 하지 않는다.
  result.items = result.items.map((item) => {
    const rescored = scoreSample({
      sampleId: item.sampleId, broker: item.broker, synthetic: item.synthetic, model: item.model, repeat: item.repeat,
      request: item.request, truthRows: item.truthRows, rows: item.rows, resolved: item.resolved,
    })
    return { ...item, ...rescored, summary: aggregate([rescored]) }
  })
  const summaries = await summarize(result)
  fs.writeFileSync(file, JSON.stringify(result, null, 1))
  fs.writeFileSync(path.join(dir, 'summary.json'), JSON.stringify(buildSummaryJson(result, summaries), null, 1))
  fs.writeFileSync(path.join(dir, 'report.md'), buildMarkdown(result, summaries, { brokers: loadDataset().brokers }))
  console.log(`reaggregated ${dir}`)
}
