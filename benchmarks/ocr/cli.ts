// OCR 종목 벤치마크 CLI.
//   tsx benchmarks/ocr/cli.ts [run] [--models a,b] [--brokers a,b] [--samples a,b] [--synthetic only|exclude|include]
//                              [--json-schema] [--no-ticker-map] [--concurrency 3] [--no-cache] [--refresh] [--limit N] [--repeat N] [--out DIR] [--strict false]
//   tsx benchmarks/ocr/cli.ts rescore <results.json> [--out results.rescored.json]
//   tsx benchmarks/ocr/cli.ts dataset [--sync] [--strict]
import fs from 'node:fs'
import path from 'node:path'

import { BENCHMARK_ROOT, DEFAULT_DATASET_DIR, loadDataset, writeManifest } from './src/dataset'
import { buildMarkdown, buildSummaryJson, summarize } from './src/report'
import { DEFAULT_OUTPUT_ROOT, rescoreResults, runBenchmark, writeRunOutputs } from './src/run'
import type { RunResult } from './src/types'

type Args = Record<string, string | boolean | string[] | undefined>

function parseArgs(argv: string[]): Args & { _: string[] } {
  const args: Args & { _: string[] } = { _: [] }
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]
    if (token.startsWith('--')) {
      const equals = token.indexOf('=')
      if (equals > 0) {
        args[token.slice(2, equals)] = token.slice(equals + 1)
        continue
      }
      const next = argv[i + 1]
      if (next !== undefined && !next.startsWith('--')) {
        args[token.slice(2)] = next
        i += 1
      } else {
        args[token.slice(2)] = true
      }
    } else {
      args._.push(token)
    }
  }
  return args
}

function csv(value: string | boolean | string[] | undefined) {
  if (typeof value !== 'string') {
    return undefined
  }
  return value.split(',').map((item) => item.trim()).filter(Boolean)
}

/** .env.local의 KEY=VALUE를 읽어 빠져 있는 환경변수만 채운다(이미 설정된 값은 건드리지 않는다). */
function loadLocalEnv(file: string) {
  if (!fs.existsSync(file)) {
    return
  }
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)\s*$/)
    if (!match || process.env[match[1]] !== undefined) {
      continue
    }
    let value = match[2].trim()
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1)
    }
    process.env[match[1]] = value
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2))
  const command = args._[0] ?? 'run'
  loadLocalEnv(path.join(BENCHMARK_ROOT, '..', '..', '.env.local'))
  const quiet = Boolean(args.quiet)

  if (command === 'dataset') {
    const dataset = loadDataset({ datasetDir: typeof args.dir === 'string' ? path.resolve(args.dir) : DEFAULT_DATASET_DIR })
    if (args.sync) {
      const manifest = writeManifest(dataset.datasetDir)
      console.log(`manifest.json 갱신: ${manifest.sampleCount}샘플 / ${manifest.brokers.length}증권사`)
    }
    for (const issue of dataset.issues) {
      console.log(`[${issue.severity}] ${issue.sampleId}: ${issue.message} (${issue.file})`)
    }
    console.log(`샘플 ${dataset.samples.length}개 / 증권사 ${new Set(dataset.samples.map((sample) => sample.broker)).size}개 / 행 ${dataset.samples.reduce((sum, sample) => sum + sample.rows.length, 0)}개`)
    for (const broker of dataset.brokers) {
      const samples = dataset.samples.filter((sample) => sample.broker === broker.id)
      console.log(`- ${broker.id.padEnd(12)} ${broker.name}${broker.app ? ` (${broker.app})` : ''}: ${samples.length}샘플, ${samples.reduce((sum, sample) => sum + sample.rows.length, 0)}행`)
    }
    if (args.strict !== false && dataset.issues.some((issue) => issue.severity === 'error')) {
      process.exit(1)
    }
    return
  }

  if (command === 'rescore') {
    const file = args._[1]
    if (!file) {
      throw new Error('rescore <results.json> 경로가 필요하다')
    }
    const results = JSON.parse(fs.readFileSync(file, 'utf8')) as RunResult
    const rescored = await rescoreResults(results, { tickerMap: args['no-ticker-map'] ? false : undefined })
    const summaries = await summarize(rescored)
    const out = typeof args.out === 'string' ? args.out : file.replace(/\.json$/, '.rescored.json')
    const outDir = path.dirname(out)
    writeRunOutputs(rescored, outDir, buildMarkdown(rescored, summaries, { brokers: loadDataset().brokers }))
    fs.renameSync(path.join(outDir, 'results.json'), out)
    fs.writeFileSync(out.replace(/\.json$/, '.summary.json'), JSON.stringify(buildSummaryJson(rescored, summaries), null, 1))
    console.log(`재채점 완료 → ${out}`)
    console.log(`행 재현율 ${percentOf(summaries.overall.rowRecall)} · 행 정밀도 ${percentOf(summaries.overall.rowPrecision)} · 종목명 ${percentOf(summaries.overall.nameAccuracy)} · 종목 해석 ${percentOf(summaries.overall.resolutionAccuracy)}`)
    return
  }

  if (command !== 'run') {
    throw new Error(`알 수 없는 명령: ${command}`)
  }

  const syntheticArg = typeof args.synthetic === 'string' ? args.synthetic : undefined
  if (syntheticArg && !['only', 'exclude', 'include'].includes(syntheticArg)) {
    throw new Error('--synthetic는 only|exclude|include')
  }
  const result = await runBenchmark({
    datasetDir: typeof args.dir === 'string' ? path.resolve(args.dir) : undefined,
    brokers: csv(args.brokers),
    sampleIds: csv(args.samples),
    synthetic: (syntheticArg as 'only' | 'exclude' | 'include' | undefined) ?? 'include',
    models: csv(args.models),
    useJsonSchema: Boolean(args['json-schema']),
    noTickerMap: Boolean(args['no-ticker-map']),
    concurrency: typeof args.concurrency === 'string' ? Number(args.concurrency) : undefined,
    cacheDir: args['no-cache'] ? null : undefined,
    refresh: Boolean(args.refresh),
    limit: typeof args.limit === 'string' ? Number(args.limit) : undefined,
    strict: args.strict === false ? false : undefined,
    repeat: typeof args.repeat === 'string' ? Number(args.repeat) : undefined,
    onProgress: quiet ? undefined : (message) => console.log(message),
  })
  const summaries = await summarize(result)
  const outDir = typeof args.out === 'string' ? path.resolve(args.out) : path.join(DEFAULT_OUTPUT_ROOT, result.runId)
  writeRunOutputs(result, outDir, buildMarkdown(result, summaries, { brokers: loadDataset().brokers }))
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(buildSummaryJson(result, summaries), null, 1))
  console.log(`\n리포트 → ${path.join(outDir, 'report.md')}`)
  console.log(`원본 → ${path.join(outDir, 'results.json')}`)
  console.log(`행 재현율 ${percentOf(summaries.overall.rowRecall)} · 행 정밀도 ${percentOf(summaries.overall.rowPrecision)} · 종목명 ${percentOf(summaries.overall.nameAccuracy)} · 종목 해석 ${percentOf(summaries.overall.resolutionAccuracy)} · 행 전체 ${percentOf(summaries.overall.rowAccuracy)}`)
}

function percentOf(value: number | null) {
  return value === null ? '-' : `${(value * 100).toFixed(1)}%`
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error))
  process.exit(1)
})
