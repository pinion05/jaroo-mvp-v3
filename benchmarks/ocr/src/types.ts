// OCR 종목 벤치마크 — 공용 타입.
// 프로덕션 OCR 행 타입(OcrRow)은 그대로 재사용해 "벤치마크용 파서"와 운영 파서가 어긋나지 않게 한다.
import type { OcrRow } from '@/lib/screenshot-ocr'

export type BrokerInfo = {
  id: string
  name: string
  app?: string
  platform?: 'android' | 'ios' | 'both'
  /** 레이아웃 특징 메모(거래량 강조, 무부호 색상 표기 등) — 리포트에 그대로 싣는다. */
  notes?: string
}

export type GroundTruthRow = {
  /** 화면에 보이는 종목명(장식 문자 제외). OCR name 필드의 정답. */
  name: string
  /** KR 6자리 종목코드. 화면에 보이지 않아도 종목 해석(resolve) 정답으로 쓴다. */
  code?: string
  /** US 티커. */
  ticker?: string
  quantity: string
  /** 부호가 있는 수익률 숫자 텍스트. 예: "+12.4", "-3.18", "0" */
  profitRate: string
  averagePrice?: string
  /** 화면에 코드가 보인다 → OCR code 필드를 채점한다. 기본 false. */
  codeVisible?: boolean
  /** 기본: averagePrice가 있으면 true. */
  averagePriceVisible?: boolean
  /** 화면에는 보이지만 선택돼선 안 되는 값(거래량·거래대금 등). 오독 분류용. */
  distractors?: {
    quantity?: string[]
    averagePrice?: string[]
  }
  /** 실제 캡처용: 화면에 보유수량 열이 없거나 잘려 안 보이면 false — quantity '' 허용·수량 채점 제외. */
  quantityVisible?: boolean
  /** 같은 종목의 다른 허용 표기(줄바꿈·약칭·전체 이름 등). nameExact·배정에 함께 사용. */
  nameAlternates?: string[]
  /** 다른 허용 수익률 표기(예: 해외잔고의 원/외화 두 벌 컬럼). */
  profitRateAlternates?: string[]
}

export type GroundTruth = {
  id: string
  broker: string
  app?: string
  screen?: string
  /** 데이터셋 폴더 기준 상대경로. 미지정 시 같은 이름의 이미지 파일. */
  image?: string
  synthetic?: boolean
  source?: string
  notes?: string
  tags?: string[]
  rows: GroundTruthRow[]
}

export type Sample = GroundTruth & {
  imagePath: string
  imageDataUrl: string
  brokerInfo: BrokerInfo | null
  synthetic: boolean
  relativePath: string
}

export type RequestRecord = {
  status: 'ok' | 'error'
  httpStatus?: number
  attempts: number
  latencyMs: number
  cached: boolean
  error?: string
  finishReason?: string
  provider?: string
  usage?: {
    promptTokens?: number
    completionTokens?: number
    cost?: number
  }
  rawContent?: string
}

export type FailureTag =
  | 'MISSED_ROW'
  | 'HALLUCINATED_ROW'
  | 'NAME_WRONG'
  | 'QTY_WRONG'
  | 'QTY_FROM_DISTRACTOR'
  | 'RATE_WRONG'
  | 'SIGN_FLIPPED'
  | 'AVG_PRICE_WRONG'
  | 'CODE_WRONG'
  | 'UNRESOLVED'
  | 'WRONG_RESOLUTION'

export type RowScore = {
  truthIndex: number
  predIndex: number | null
  via: 'code' | 'ticker' | 'resolved-code' | 'resolved-ticker' | 'name' | 'none'
  nameSimilarity: number
  nameExact: boolean
  quantityCorrect: boolean | null
  quantityFromDistractor: boolean
  profitRateCorrect: boolean | null
  signCorrect: boolean | null
  averagePriceCorrect: boolean | null
  codeCorrect: boolean | null
  resolvedAny: boolean
  resolvedCorrect: boolean | null
  /** 종목·수량·수익률(·화면에 보인 평단)이 모두 맞았다. */
  rowCorrect: boolean
  tags: FailureTag[]
}

export type SampleScore = {
  sampleId: string
  broker: string
  synthetic: boolean
  model: string
  repeat?: number
  request: RequestRecord
  pairs: Array<{ truthIndex: number; predIndex: number; via: string; score: number; nameSimilarity: number }>
  truthRows: GroundTruthRow[]
  rows: OcrRow[]
  resolved: OcrRow[]
  rowScores: RowScore[]
  summary: Aggregate
}

export type Aggregate = {
  samples: number
  requestErrors: number
  truthRows: number
  predRows: number
  matched: number
  missed: number
  hallucinated: number
  /** matched / truthRows */
  rowRecall: number | null
  /** matched / predRows */
  rowPrecision: number | null
  nameAccuracy: number | null
  quantityAccuracy: number | null
  profitRateAccuracy: number | null
  signAccuracy: number | null
  averagePriceAccuracy: number | null
  codeAccuracy: number | null
  /** 해석 가능 행(matched & truth 식별자 있음) 중 resolvedAny 비율 */
  resolutionRate: number | null
  /** 해석 가능 행 중 정확 해석 비율 */
  resolutionAccuracy: number | null
  /** matched 중 rowCorrect 비율 */
  rowAccuracy: number | null
  perfectSamples: number
  /** 평균 지연(ms) — 오류 제외 */
  avgLatencyMs: number | null
  totalCost: number | null
  tagCounts: Record<string, number>
}

export type RunResult = {
  version: 1
  runId: string
  startedAt: string
  finishedAt: string
  dataset: {
    dir: string
    sampleCount: number
    syntheticOnly: boolean
    brokers: string[]
  }
  models: string[]
  useJsonSchema: boolean
  tickerMap: boolean
  repeat?: number
  promptHash: string
  rescoredAt?: string
  items: SampleScore[]
}
