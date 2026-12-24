// 벤치마크 실행기: 데이터셋 × 모델 → (캐시|API) → 프로덕션 파서 → 종목 해석 → 채점 → results.json
import fs from 'node:fs'
import path from 'node:path'

import { DEFAULT_OCR_MODEL, getFallbackModels } from '@/app/api/ocr/shared'

import { BENCHMARK_ROOT, loadDataset } from './dataset'
import { parseOcrContent, promptHash, requestBodyHash, readCache, requestOcr, writeCache } from './openrouter'
import { resolveRowsLikeProduction } from './resolve'
import { scoreSample } from './score'
import type { OcrRow } from '@/lib/screenshot-ocr'
import type { RunResult, SampleScore } from './types'

export type RunOptions = {
  datasetDir?: string
  brokers?: string[]
  sampleIds?: string[]
  synthetic?: 'only' | 'exclude' | 'include'
  models?: string[]
  useJsonSchema?: boolean
  noTickerMap?: boolean
  concurrency?: number
  cacheDir?: string | null
  refresh?: boolean
  limit?: number
  strict?: boolean
  /** 같은 (샘플, 모델)을 N번 호출해 공급자 라우팅 분산을 측정한다. */
  repeat?: number
  onProgress?: (message: string) => void
}

export const DEFAULT_OUTPUT_ROOT = path.join(BENCHMARK_ROOT, '..', '..', 'artifacts', 'ocr-bench')
export const DEFAULT_CACHE_DIR = path.join(BENCHMARK_ROOT, '..', '..', 'artifacts', 'ocr-bench', 'cache')

export function defaultModels() {
  return [DEFAULT_OCR_MODEL, ...getFallbackModels(DEFAULT_OCR_MODEL)]
}

export function buildRunId(now = new Date()) {
  return now.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z')
}

async function runPool(tasks: Array<() => Promise<void>>, concurrency: number) {
  let index = 0
  const workers = Array.from({ length: Math.max(1, concurrency) }, async () => {
    while (index < tasks.length) {
      const current = index
      index += 1
      await tasks[current]()
    }
  })
  await Promise.all(workers)
}

export async function runBenchmark(options: RunOptions): Promise<RunResult> {
  const startedAt = new Date().toISOString()
  const runId = buildRunId()
  const progress = options.onProgress ?? (() => undefined)
  const dataset = loadDataset({
    datasetDir: options.datasetDir,
    brokers: options.brokers,
    sampleIds: options.sampleIds,
    synthetic: options.synthetic ?? 'include',
  })
  const errors = dataset.issues.filter((issue) => issue.severity === 'error')
  if (errors.length > 0) {
    for (const issue of errors) {
      console.error(`[dataset:${issue.severity}] ${issue.sampleId}: ${issue.message} (${issue.file})`)
    }
    if (options.strict !== false) {
      throw new Error(`데이터셋 검증 오류 ${errors.length}건 — --strict false로 무시할 수 있다`)
    }
  }
  for (const warning of dataset.issues.filter((issue) => issue.severity === 'warning')) {
    console.warn(`[dataset:warning] ${warning.sampleId}: ${warning.message}`)
  }

  let samples = dataset.samples
  if (options.limit) {
    samples = samples.slice(0, options.limit)
  }
  const models = options.models?.length ? options.models : defaultModels()
  if (samples.length === 0) {
    throw new Error(`실행할 샘플이 없다: ${dataset.datasetDir}`)
  }

  const apiKey = process.env.OPENROUTER_API_KEY ?? ''
  if (!apiKey) {
    throw new Error('OPENROUTER_API_KEY가 없다')
  }
  const cacheDir = options.cacheDir === undefined ? DEFAULT_CACHE_DIR : options.cacheDir
  const tickerMap = !options.noTickerMap
  const useJsonSchema = Boolean(options.useJsonSchema)
  const concurrency = options.concurrency ?? 3
  const repeat = Math.max(1, options.repeat ?? 1)
  const items: SampleScore[] = []
  let done = 0
  const total = samples.length * models.length * repeat

  const tasks = samples.flatMap((sample) => models.flatMap((model) => Array.from({ length: repeat }, (_, repeatIndex) => async () => {
    const baseOptions = {
      model,
      useJsonSchema,
      broker: sample.broker,
      fileName: path.basename(sample.imagePath),
      imageDataUrl: sample.imageDataUrl,
    }
    const key = `${requestBodyHash(baseOptions)}${repeatIndex > 0 ? `-r${repeatIndex}` : ''}`
    const cached = options.refresh ? null : readCache(cacheDir ?? undefined, key)
    let request = cached?.request
    let content = cached?.content ?? null
    let rows: OcrRow[] = []

    if (cached && cached.promptHash === promptHash() && cached.request.status === 'ok') {
      request = { ...cached.request, cached: true }
      const parsed = content ? parseOcrContent(content) : { error: 'empty' }
      rows = 'error' in parsed ? [] : parsed.rows
    } else {
      const result = await requestOcr({ ...baseOptions, apiKey })
      request = result.request
      content = result.content
      rows = result.rows
      if (cacheDir && result.request.status === 'ok') {
        writeCache(cacheDir, { key, model, createdAt: new Date().toISOString(), promptHash: promptHash(), request: result.request, content })
      }
    }

    const resolved = rows.length > 0 ? await resolveRowsLikeProduction(rows, { tickerMap }) : []
    const score = scoreSample({
      sampleId: sample.id,
      broker: sample.broker,
      synthetic: sample.synthetic,
      model,
      repeat: repeatIndex,
      request,
      truthRows: sample.rows,
      rows,
      resolved,
    })
    items.push(score)
    done += 1
    const flag = score.request.status === 'error' ? `ERROR ${score.request.error ?? ''}` : `recall ${percent(score.summary.rowRecall)} rows ${score.summary.matched}/${score.truthRows.length}`
    progress(`[${done}/${total}] ${sample.id} × ${model}${repeatIndex > 0 ? ` #${repeatIndex + 1}` : ''} → ${flag} (${score.request.latencyMs}ms${score.request.cached ? ', cached' : ''})`)
  })))

  await runPool(tasks, concurrency)
  items.sort((left, right) => left.sampleId.localeCompare(right.sampleId) || left.model.localeCompare(right.model) || (left.repeat ?? 0) - (right.repeat ?? 0))

  return {
    version: 1,
    runId,
    startedAt,
    finishedAt: new Date().toISOString(),
    dataset: {
      dir: dataset.datasetDir,
      sampleCount: samples.length,
      syntheticOnly: samples.every((sample) => sample.synthetic),
      brokers: [...new Set(samples.map((sample) => sample.broker))].sort(),
    },
    models,
    useJsonSchema,
    tickerMap,
    repeat,
    promptHash: promptHash(),
    items,
  }
}

/** 저장된 results.json의 rawContent를 다시 파싱·해석·채점한다(API 호출 없음 — 리졸버·채점 규칙 변경 검증용). */
export async function rescoreResults(results: RunResult, options: { tickerMap?: boolean } = {}) {
  const tickerMap = options.tickerMap ?? results.tickerMap
  const items: SampleScore[] = []
  for (const item of results.items) {
    const parsed = item.request.rawContent ? parseOcrContent(item.request.rawContent) : { error: 'no content' }
    const rows = 'error' in parsed ? [] : parsed.rows
    const resolved = rows.length > 0 ? await resolveRowsLikeProduction(rows, { tickerMap }) : []
    items.push(scoreSample({
      sampleId: item.sampleId,
      broker: item.broker,
      synthetic: item.synthetic,
      model: item.model,
      request: { ...item.request, cached: true },
      truthRows: item.truthRows,
      rows,
      resolved,
    }))
  }
  return { ...results, items, rescoredAt: new Date().toISOString(), tickerMap } satisfies RunResult
}

export function percent(value: number | null) {
  return value === null ? '-' : `${(value * 100).toFixed(1)}%`
}

export function writeRunOutputs(result: RunResult, outDir: string, reportMarkdown?: string) {
  fs.mkdirSync(outDir, { recursive: true })
  fs.writeFileSync(path.join(outDir, 'results.json'), JSON.stringify(result, null, 1))
  if (reportMarkdown) {
    fs.writeFileSync(path.join(outDir, 'report.md'), reportMarkdown)
  }
  return outDir
}
