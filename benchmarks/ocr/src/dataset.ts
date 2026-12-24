// 데이터셋 로더·검증. dataset/ 아래의 모든 *.json(README 제외)을 재귀 탐색해 샘플로 삼는다.
// manifest.json은 사람·CI용 요약이며 생성 도구(synthetic 렌더러·cli dataset --sync)가 쓴다.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseOcrNumber } from '@/lib/screenshot-ocr'

import type { BrokerInfo, GroundTruth, Sample } from './types'

export const BENCHMARK_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_DATASET_DIR = path.join(BENCHMARK_ROOT, 'dataset')
export const DEFAULT_BROKERS_FILE = path.join(BENCHMARK_ROOT, 'brokers.json')

const IMAGE_EXTENSIONS: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
}

export type DatasetIssue = {
  sampleId: string
  file: string
  severity: 'error' | 'warning'
  message: string
}

export function loadBrokers(file = DEFAULT_BROKERS_FILE): BrokerInfo[] {
  if (!fs.existsSync(file)) {
    return []
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { brokers?: BrokerInfo[] }
  return Array.isArray(parsed.brokers) ? parsed.brokers : []
}

function walkJsonFiles(dir: string, out: string[] = []) {
  if (!fs.existsSync(dir)) {
    return out
  }
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name.startsWith('.')) {
        continue
      }
      walkJsonFiles(fullPath, out)
    } else if (entry.isFile() && entry.name.endsWith('.json') && entry.name !== 'manifest.json') {
      out.push(fullPath)
    }
  }
  return out.sort()
}

function resolveImagePath(samplePath: string, truth: GroundTruth) {
  if (truth.image) {
    return path.resolve(path.dirname(samplePath), truth.image)
  }
  const ext = path.extname(samplePath)
  const stem = samplePath.slice(0, samplePath.length - ext.length)
  for (const candidateExt of Object.keys(IMAGE_EXTENSIONS)) {
    const candidate = `${stem}${candidateExt}`
    if (fs.existsSync(candidate)) {
      return candidate
    }
  }
  return `${stem}.png`
}

export function readImageDataUrl(imagePath: string) {
  const ext = path.extname(imagePath).toLowerCase()
  const mime = IMAGE_EXTENSIONS[ext]
  if (!mime) {
    throw new Error(`unsupported image extension: ${imagePath}`)
  }
  return `data:${mime};base64,${fs.readFileSync(imagePath).toString('base64')}`
}

export function validateGroundTruth(truth: GroundTruth, file: string): DatasetIssue[] {
  const issues: DatasetIssue[] = []
  const push = (severity: 'error' | 'warning', message: string) => issues.push({ sampleId: truth.id, file, severity, message })

  if (!truth.id?.trim()) {
    push('error', 'id가 비어 있다')
  }
  if (!truth.broker?.trim()) {
    push('error', 'broker가 비어 있다')
  }
  if (!Array.isArray(truth.rows) || truth.rows.length === 0) {
    push('error', 'rows가 비어 있다')
    return issues
  }
  truth.rows.forEach((row, index) => {
    const label = `rows[${index}]`
    if (!row.name?.trim()) {
      push('error', `${label}.name이 비어 있다`)
    }
    if (!row.code && !row.ticker) {
      push('warning', `${label}: code/ticker가 없어 종목 해석(resolve) 채점에서 제외된다`)
    }
    if (row.quantityVisible === false) {
      if (row.quantity !== undefined && row.quantity !== '') {
        push('warning', `${label}: quantityVisible=false 인데 quantity가 채워져 있다(무시된다)`)
      }
    } else if (parseOcrNumber(row.quantity) === null) {
      push('error', `${label}.quantity를 숫자로 읽을 수 없다: "${row.quantity}"`)
    }
    if (parseOcrNumber(row.profitRate) === null) {
      push('error', `${label}.profitRate를 숫자로 읽을 수 없다: "${row.profitRate}"`)
    } else if (!/^[+-]/.test(row.profitRate.trim()) && parseOcrNumber(row.profitRate) !== 0) {
      push('warning', `${label}.profitRate에 부호가 없다(무부호 정답은 부호 채점이 건너뛰어진다): "${row.profitRate}"`)
    }
    if (row.averagePrice !== undefined && parseOcrNumber(row.averagePrice) === null) {
      push('error', `${label}.averagePrice를 숫자로 읽을 수 없다: "${row.averagePrice}"`)
    }
    for (const alt of row.profitRateAlternates ?? []) {
      if (parseOcrNumber(alt) === null) {
        push('error', `${label}.profitRateAlternates를 숫자로 읽을 수 없다: "${alt}"`)
      }
    }
  })
  const names = truth.rows.map((row) => row.name.trim())
  const duplicateNames = names.filter((name, index) => names.indexOf(name) !== index)
  if (duplicateNames.length > 0) {
    push('warning', `같은 종목명이 여러 행에 있다(행 배정이 꼬일 수 있음): ${[...new Set(duplicateNames)].join(', ')}`)
  }
  return issues
}

export type LoadDatasetOptions = {
  datasetDir?: string
  brokersFile?: string
  brokers?: string[]
  sampleIds?: string[]
  synthetic?: 'only' | 'exclude' | 'include'
}

export function loadDataset(options: LoadDatasetOptions = {}) {
  const datasetDir = options.datasetDir ?? DEFAULT_DATASET_DIR
  const brokers = loadBrokers(options.brokersFile)
  const brokerById = new Map(brokers.map((broker) => [broker.id, broker]))
  const issues: DatasetIssue[] = []
  const samples: Sample[] = []
  const seenIds = new Set<string>()

  for (const file of walkJsonFiles(datasetDir)) {
    let truth: GroundTruth
    try {
      truth = JSON.parse(fs.readFileSync(file, 'utf8')) as GroundTruth
    } catch (error) {
      issues.push({ sampleId: path.basename(file), file, severity: 'error', message: `JSON 파싱 실패: ${error instanceof Error ? error.message : String(error)}` })
      continue
    }
    issues.push(...validateGroundTruth(truth, file))
    if (seenIds.has(truth.id)) {
      issues.push({ sampleId: truth.id, file, severity: 'error', message: '중복 id' })
    }
    seenIds.add(truth.id)

    const imagePath = resolveImagePath(file, truth)
    if (!fs.existsSync(imagePath)) {
      issues.push({ sampleId: truth.id, file, severity: 'error', message: `이미지가 없다: ${imagePath}` })
      continue
    }
    if (!brokerById.has(truth.broker)) {
      issues.push({ sampleId: truth.id, file, severity: 'warning', message: `brokers.json에 없는 증권사 id: ${truth.broker}` })
    }

    samples.push({
      ...truth,
      imagePath,
      imageDataUrl: readImageDataUrl(imagePath),
      brokerInfo: brokerById.get(truth.broker) ?? null,
      synthetic: truth.synthetic ?? file.includes(`${path.sep}synthetic${path.sep}`),
      relativePath: path.relative(datasetDir, file),
    })
  }

  const filtered = samples.filter((sample) => {
    if (options.synthetic === 'only' && !sample.synthetic) {
      return false
    }
    if (options.synthetic === 'exclude' && sample.synthetic) {
      return false
    }
    if (options.brokers?.length && !options.brokers.includes(sample.broker)) {
      return false
    }
    if (options.sampleIds?.length && !options.sampleIds.includes(sample.id)) {
      return false
    }
    return true
  })

  return { samples: filtered, allSamples: samples, brokers, issues, datasetDir }
}

export function writeManifest(datasetDir = DEFAULT_DATASET_DIR) {
  const { samples, brokers } = loadDataset({ datasetDir })
  const manifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    sampleCount: samples.length,
    brokers: brokers.map((broker) => ({
      id: broker.id,
      name: broker.name,
      samples: samples.filter((sample) => sample.broker === broker.id).length,
      rows: samples.filter((sample) => sample.broker === broker.id).reduce((sum, sample) => sum + sample.rows.length, 0),
    })),
    samples: samples.map((sample) => ({
      id: sample.id,
      broker: sample.broker,
      truth: sample.relativePath,
      image: path.relative(datasetDir, sample.imagePath),
      synthetic: sample.synthetic,
      rows: sample.rows.length,
      tags: sample.tags ?? [],
    })),
  }
  fs.writeFileSync(path.join(datasetDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return manifest
}
