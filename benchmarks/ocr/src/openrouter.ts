// OpenRouter 호출기. 요청 본문은 프로덕션 buildOpenRouterOcrBody로 만들어 프롬프트·스키마가 운영과 어긋나지 않게 한다.
// 벤치마크 전용 차이는 usage: {include:true}(비용 집계) 하나뿐이다.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import {
  buildOpenRouterOcrBody,
  extractJsonObjectText,
  extractTextContent,
  OCR_SYSTEM_PROMPT,
  OCR_UPSTREAM_TIMEOUT_MS,
  type OpenRouterResponse,
} from '@/app/api/ocr/shared'
import { sanitizeOcrRows, type OcrRow } from '@/lib/screenshot-ocr'

import type { RequestRecord } from './types'

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1/chat/completions'

export type OcrRequestOptions = {
  apiKey: string
  model: string
  broker: string
  fileName: string
  imageDataUrl: string
  useJsonSchema: boolean
  timeoutMs?: number
  maxAttempts?: number
  baseUrl?: string
}

export type OcrRequestResult = {
  request: RequestRecord
  content: string | null
  rows: OcrRow[]
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

export function promptHash() {
  return createHash('sha256').update(OCR_SYSTEM_PROMPT).digest('hex').slice(0, 12)
}

export function requestBodyHash(options: Pick<OcrRequestOptions, 'model' | 'useJsonSchema' | 'broker' | 'fileName' | 'imageDataUrl'>) {
  const body = buildOpenRouterOcrBody(options)
  return createHash('sha256').update(JSON.stringify({ model: options.model, useJsonSchema: options.useJsonSchema, body })).digest('hex')
}

type CacheEntry = {
  key: string
  model: string
  createdAt: string
  promptHash: string
  request: RequestRecord
  content: string | null
}

export function readCache(cacheDir: string | undefined, key: string): CacheEntry | null {
  if (!cacheDir) {
    return null
  }
  const file = path.join(cacheDir, `${key}.json`)
  if (!fs.existsSync(file)) {
    return null
  }
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')) as CacheEntry
  } catch {
    return null
  }
}

export function writeCache(cacheDir: string | undefined, entry: CacheEntry) {
  if (!cacheDir) {
    return
  }
  fs.mkdirSync(cacheDir, { recursive: true })
  fs.writeFileSync(path.join(cacheDir, `${entry.key}.json`), JSON.stringify(entry))
}

export function parseOcrContent(content: string): { rows: OcrRow[] } | { error: string } {
  let parsed: unknown
  try {
    parsed = JSON.parse(extractJsonObjectText(content))
  } catch {
    return { error: 'invalid JSON' }
  }
  const rows = sanitizeOcrRows((parsed as { rows?: unknown })?.rows)
  return { rows }
}

export async function requestOcr(options: OcrRequestOptions): Promise<OcrRequestResult> {
  const maxAttempts = Math.max(1, options.maxAttempts ?? 3)
  const timeoutMs = options.timeoutMs ?? OCR_UPSTREAM_TIMEOUT_MS
  const url = options.baseUrl ?? OPENROUTER_URL
  const body = {
    ...buildOpenRouterOcrBody(options),
    usage: { include: true },
  }
  const headers = {
    Authorization: `Bearer ${options.apiKey}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': 'http://localhost:3200',
    'X-Title': 'jaroo-mvp-v3 OCR benchmark',
  }

  let lastError = ''
  let lastStatus: number | undefined

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const startedAt = Date.now()
    let response: Response
    try {
      response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
    } catch (error) {
      lastError = error instanceof Error && error.name === 'TimeoutError' ? 'timeout' : `network error: ${error instanceof Error ? error.message : String(error)}`
      lastStatus = undefined
      if (attempt < maxAttempts) {
        await sleep(1000 * attempt)
        continue
      }
      return {
        request: { status: 'error', attempts: attempt, latencyMs: Date.now() - startedAt, cached: false, error: lastError, httpStatus: lastStatus },
        content: null,
        rows: [],
      }
    }

    const latencyMs = Date.now() - startedAt
    const result = (await response.json().catch(() => null)) as OpenRouterResponse | null
    const errorMessage = typeof result?.error?.message === 'string' ? result.error.message.trim() : ''

    if (!response.ok || errorMessage) {
      lastError = errorMessage || `HTTP ${response.status}`
      lastStatus = response.status
      const retryable = response.status >= 500 || response.status === 429
      if (retryable && attempt < maxAttempts) {
        await sleep(1000 * attempt * (response.status === 429 ? 3 : 1))
        continue
      }
      return {
        request: { status: 'error', attempts: attempt, latencyMs, cached: false, error: lastError, httpStatus: response.status },
        content: null,
        rows: [],
      }
    }

    const content = extractTextContent(result?.choices?.[0]?.message?.content)
    const usage = (result as { usage?: Record<string, unknown> } | null)?.usage
    const cost = typeof usage?.cost === 'number' ? usage.cost : undefined
    const base: RequestRecord = {
      status: 'ok',
      httpStatus: response.status,
      attempts: attempt,
      latencyMs,
      cached: false,
      finishReason: (result as { choices?: Array<{ finish_reason?: string }> } | null)?.choices?.[0]?.finish_reason,
      provider: (result as { provider?: string } | null)?.provider,
      usage: {
        promptTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : undefined,
        completionTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : undefined,
        cost,
      },
      rawContent: content,
    }
    if (!content) {
      return { request: { ...base, status: 'error', error: 'empty response' }, content: null, rows: [] }
    }
    const parsed = parseOcrContent(content)
    if ('error' in parsed) {
      return { request: { ...base, status: 'error', error: parsed.error }, content, rows: [] }
    }
    return { request: base, content, rows: parsed.rows }
  }

  return {
    request: { status: 'error', attempts: maxAttempts, latencyMs: 0, cached: false, error: lastError || 'unknown error', httpStatus: lastStatus },
    content: null,
    rows: [],
  }
}
