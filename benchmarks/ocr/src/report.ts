// results.json → 집계 + 마크다운 리포트.
import { percent } from './run'
import type { Aggregate, BrokerInfo, FailureTag, RunResult } from './types'

export const TAG_LABELS: Record<FailureTag, string> = {
  MISSED_ROW: '행 누락 (정답 행을 못 읽음)',
  HALLUCINATED_ROW: '허위 행 (없는 행을 만듦)',
  NAME_WRONG: '종목명 오독',
  QTY_WRONG: '수량 오독',
  QTY_FROM_DISTRACTOR: '거래량 등 다른 숫자를 수량/평단으로 오인',
  RATE_WRONG: '수익률 오독',
  SIGN_FLIPPED: '부호 반전',
  AVG_PRICE_WRONG: '평단 오독',
  CODE_WRONG: '종목코드 오독',
  UNRESOLVED: '종목 해석 실패',
  WRONG_RESOLUTION: '종목 해석 오류(다른 종목)',
}

export const TAG_ORDER: FailureTag[] = [
  'MISSED_ROW', 'HALLUCINATED_ROW', 'NAME_WRONG', 'QTY_WRONG', 'QTY_FROM_DISTRACTOR', 'RATE_WRONG', 'SIGN_FLIPPED',
  'AVG_PRICE_WRONG', 'CODE_WRONG', 'UNRESOLVED', 'WRONG_RESOLUTION',
]

// 집계는 score.aggregate를 그대로 쓴다(순환 import 방지를 위해 지연 import).
export async function summarize(results: RunResult) {
  const { aggregate } = await import('./score')
  const byModel = new Map<string, Aggregate>()
  const byModelBroker = new Map<string, Map<string, Aggregate>>()
  const byBroker = new Map<string, Aggregate>()

  for (const model of results.models) {
    const modelItems = results.items.filter((item) => item.model === model)
    byModel.set(model, aggregate(modelItems))
    byModelBroker.set(model, new Map())
    for (const broker of results.dataset.brokers) {
      byModelBroker.get(model)!.set(broker, aggregate(modelItems.filter((item) => item.broker === broker)))
    }
  }
  for (const broker of results.dataset.brokers) {
    byBroker.set(broker, aggregate(results.items.filter((item) => item.broker === broker)))
  }
  const overall = aggregate(results.items)
  return { byModel, byModelBroker, byBroker, overall }
}

export type Summaries = Awaited<ReturnType<typeof summarize>>

function cell(value: number | null, bold = false) {
  const text = percent(value)
  return bold ? `**${text}**` : text
}

function count(value: number | null | undefined) {
  return typeof value === 'number' ? value.toFixed(4) : '-'
}

function latency(value: number | null) {
  return value === null ? '-' : `${(value / 1000).toFixed(1)}s`
}

export function buildMarkdown(results: RunResult, summaries: Summaries, options: { brokers: BrokerInfo[]; maxFailureEntries?: number }) {
  const { byModel, byModelBroker } = summaries
  const brokerName = new Map(options.brokers.map((broker) => [broker.id, broker]))
  const nameOf = (id: string) => brokerName.get(id)?.name ?? id
  const syntheticOnly = results.dataset.syntheticOnly
  const truthRows = results.items.filter((item) => item.model === results.models[0]).reduce((sum, item) => sum + item.truthRows.length, 0)
  const lines: string[] = []

  lines.push(`# OCR 종목 벤치마크 리포트 — ${results.runId}`)
  lines.push('')
  lines.push(`- 데이터셋: **${results.dataset.sampleCount}**샘플 · ${results.dataset.brokers.length}증권사 · ${truthRows}행${syntheticOnly ? ' · ⚠️ **합성 스크린샷만** (실제 앱 캡처가 아님 — 하네스 검증·회귀용)' : ' · 실제 캡처 포함'}`)
  lines.push(`- 모델: ${results.models.map((model) => `\`${model}\``).join(', ')}`)
  lines.push(`- 프롬프트 해시 \`${results.promptHash}\`` + ` · JSON 스키마 강제 ${results.useJsonSchema ? 'on' : 'off'} · 티커맵 ${results.tickerMap ? 'on' : 'off'}` + (results.repeat && results.repeat > 1 ? ` · 각 샘플×모델 **${results.repeat}회 반복** (공급자 라우팅 분산 측정)` : ''))
  if (results.rescoredAt) {
    lines.push(`- 재채점: ${results.rescoredAt} (저장된 응답을 다시 파싱·해석·채점)`)
  }
  lines.push('')

  lines.push('## 1. 모델 요약')
  lines.push('')
  lines.push('| 모델 | 행 재현율 | 행 정밀도 | 종목명 | 수량 | 수익률 | 부호 | 평단 | 종목 해석 | 행 전체 정확 | 완전 샘플 | 오류 | 평균 지연 | 비용($) | 공급자(응답 수) |')
  lines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|')
  const providersOf = (model: string) => {
    const counts = new Map<string, number>()
    for (const item of results.items) {
      if (item.model === model && item.request.provider) {
        counts.set(item.request.provider, (counts.get(item.request.provider) ?? 0) + 1)
      }
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([provider, count]) => `${provider}×${count}`).join(', ') || '-'
  }
  const best = (pick: (summary: Aggregate) => number | null) => {
    let bestModel: string | null = null
    let bestValue = -Infinity
    for (const [model, summary] of byModel) {
      const value = pick(summary)
      if (value !== null && value > bestValue) {
        bestValue = value
        bestModel = model
      }
    }
    return bestModel
  }
  const bestRecall = best((summary) => summary.rowRecall)
  const bestName = best((summary) => summary.nameAccuracy)
  const bestResolution = best((summary) => summary.resolutionAccuracy)
  const bestRow = best((summary) => summary.rowAccuracy)
  for (const [model, summary] of byModel) {
    lines.push(`| \`${model}\` | ${cell(summary.rowRecall, model === bestRecall)} | ${percent(summary.rowPrecision)} | ${cell(summary.nameAccuracy, model === bestName)} | ${percent(summary.quantityAccuracy)} | ${percent(summary.profitRateAccuracy)} | ${percent(summary.signAccuracy)} | ${percent(summary.averagePriceAccuracy)} | ${cell(summary.resolutionAccuracy, model === bestResolution)} | ${cell(summary.rowAccuracy, model === bestRow)} | ${summary.perfectSamples}/${summary.samples} | ${summary.requestErrors} | ${latency(summary.avgLatencyMs)} | ${count(summary.totalCost)} | ${providersOf(model)} |`)
  }
  lines.push('')
  lines.push(`- 지표 정의: 행 재현율 = 배정된 정답 행 / 전체 정답 행(누락·다른 종목으로 뭉개진 행은 감점) · 행 정밀도 = 배정된 예측 행 / 전체 예측 행(허위 행 감점) · 필드별 정확도는 그 필드를 채점할 수 있는 배정 행 기준(화면에 없어 채점 제외된 값은 분모 제외) · 종목 해석 = 정답 식별자(코드/티커)가 있는 행에서 코드로 올바르게 해석된 비율 · 행 전체 정확 = 종목명·수량·수익률(·보이는 평단)이 모두 맞은 비율`)
  lines.push('')

  const matrix = (title: string, pick: (summary: Aggregate) => number | null, note?: string) => {
    lines.push(`## ${title}`)
    lines.push('')
    if (note) {
      lines.push(note)
      lines.push('')
    }
    lines.push(`| 증권사 | 행 | ${results.models.map((model) => `\`${model}\``).join(' | ')} |`)
    lines.push(`|---|---|${results.models.map(() => '---').join('|')}|`)
    for (const broker of results.dataset.brokers) {
      const brokerSummary = summaries.byBroker.get(broker)
      const info = brokerName.get(broker)
      const cells = results.models.map((model) => {
        const summary = byModelBroker.get(model)?.get(broker)
        return summary ? percent(pick(summary)) : '-'
      })
      lines.push(`| ${nameOf(broker)}${info?.app ? ` (${info.app})` : ''}${info?.notes ? `<br><sub>${info.notes}</sub>` : ''} | ${brokerSummary?.truthRows ?? 0} | ${cells.join(' | ')} |`)
    }
    lines.push('')
  }
  matrix('2. 행 재현율 — 모델 × 증권사', (summary) => summary.rowRecall, '증권사별로 떨어지는 조합이 "그 앱 레이아웃에서 못 읽는다"는 신호다.')
  matrix('3. 종목명 정확도 — 모델 × 증권사', (summary) => summary.nameAccuracy)
  matrix('4. 종목 해석 정확도 — 모델 × 증권사', (summary) => summary.resolutionAccuracy, '종목명이 조금 틀려도 코드로 올바른 종목으로 해석됐는지. 해석 정확도 ≫ 종목명 정확도면 리졸버가 OCR 오독을 만회하는 중.')
  matrix('5. 행 전체 정확도 — 모델 × 증권사', (summary) => summary.rowAccuracy)

  lines.push('## 6. 실패 유형 — 모델별 건수')
  lines.push('')
  lines.push(`| 태그 | 의미 | ${results.models.map((model) => `\`${model}\``).join(' | ')} |`)
  lines.push(`|---|---|${results.models.map(() => '---').join('|')}|`)
  for (const tag of TAG_ORDER) {
    const cells = results.models.map((model) => String(byModel.get(model)?.tagCounts[tag] ?? 0))
    lines.push(`| \`${tag}\` | ${TAG_LABELS[tag]} | ${cells.join(' | ')} |`)
  }
  lines.push('')

  lines.push('## 7. 실패 사례 (모델별, 태그 오름차순 정렬)')
  lines.push('')
  const maxEntries = options.maxFailureEntries ?? 60
  let entries = 0
  for (const model of results.models) {
    const failures = results.items.filter((item) => item.model === model && (item.repeat ?? 0) === 0 && item.rowScores.some((row) => row.tags.length > 0))
    if (failures.length === 0) {
      continue
    }
    lines.push(`### \`${model}\``)
    lines.push('')
    for (const item of failures) {
      const badRows = item.rowScores.filter((row) => row.tags.length > 0)
      lines.push(`- **${item.sampleId}** (${nameOf(item.broker)}) — ${item.request.status === 'error' ? `요청 오류: ${item.request.error}` : `${badRows.length}건`}`)
      for (const row of badRows.slice(0, 8)) {
        if (row.truthIndex < 0) {
          const pred = item.resolved[row.predIndex ?? 0]
          lines.push(`  - \`${row.tags.join(',')}\` 허위 행: \`${pred?.name ?? ''}\` 수량 \`${pred?.quantity ?? ''}\` 수익률 \`${pred?.profitRate ?? ''}\``)
          continue
        }
        const truth = item.truthRows[row.truthIndex]
        const pred = row.predIndex === null ? null : item.resolved[row.predIndex]
        const truthText = `${truth.name}${truth.code ? `(${truth.code})` : ''}${truth.ticker ? `(${truth.ticker})` : ''} 수량 ${truth.quantity} 수익률 ${truth.profitRate}${truth.averagePrice ? ` 평단 ${truth.averagePrice}` : ''}`
        const predText = pred
          ? `${pred.name}${pred.resolvedCode ? `→${pred.resolvedCode}` : pred.resolvedTicker ? `→${pred.resolvedTicker}` : ''} 수량 ${pred.quantity || '-'} 수익률 ${pred.profitRate || '-'}${pred.averagePrice ? ` 평단 ${pred.averagePrice}` : ''}`
          : '(없음)'
        lines.push(`  - \`${row.tags.join(',')}\` 정답 \`${truthText}\` / 예측 ${predText}`)
      }
      entries += 1
      if (entries >= maxEntries) {
        lines.push(`- … (출력 ${maxEntries}건으로 제한, 전체는 results.json 참고)`)
        break
      }
    }
    lines.push('')
    if (entries >= maxEntries) {
      break
    }
  }

  lines.push('## 8. 주의사항')
  lines.push('')
  lines.push('- 비용은 OpenRouter `usage.cost` 합계(USD)이며 캐시된 응답은 0으로 집계된다.')
  lines.push('- 같은 모델도 공급자(provider)마다 결과가 크게 다를 수 있다 — 한 모델의 공급자가 여러 개면 `--repeat 3`으로 분산을 확인하고, 특정 공급자에서만 0행·허위 행이 나오면 OpenRouter 설정에서 그 공급자를 제외한다(2026-12-22 합성 기준: gemma-4-31b가 OpenInference에서만 0행·허위 행).')
  if (syntheticOnly) {
    lines.push('- 합성 스크린샷은 실제 앱의 폰트·레이아아웃·압축 잡음을 재현하지 못한다. 이 리포트의 절대 수치는 **하네스 점검용**이며, 증권사별 신뢰도는 `dataset/real/`에 실제 캡처(개인정보 마스킹)를 채운 뒤에만 해석한다.')
  }
  lines.push(`- 전체 원본: \`results.json\` · 재채점: \`tsx benchmarks/ocr/cli.ts rescore results.json\` (API 호출 없음)`)
  lines.push('')
  return lines.join('\n')
}

export function buildSummaryJson(results: RunResult, summaries: Summaries) {
  return {
    runId: results.runId,
    promptHash: results.promptHash,
    dataset: results.dataset,
    overall: summaries.overall,
    byModel: Object.fromEntries(summaries.byModel),
    byBroker: Object.fromEntries(summaries.byBroker),
    byModelBroker: Object.fromEntries([...summaries.byModelBroker].map(([model, brokers]) => [model, Object.fromEntries(brokers)])),
  }
}
