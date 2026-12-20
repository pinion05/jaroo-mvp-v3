// AI 트레이더 프로필 목업 원장 — 인격 에이전트 11인의 가상 거래 기록(실제 배포 전 화면 검수용).
// 결정론: Math.random 금지 · 시드 고정 PRNG(mulberry32) · 시계 의존 없음. 두 번 생성해도 같은 JSON.
// 계약은 profile-types.ts(LedgerTrader·NewsReaction). fact 모양은 scripts/ai-trader/run-turn-live.mjs 를 따르고,
// 규칙 발화 순서·주사위는 scripts/ai-trader/discipline.mjs 의 evaluateRules 를 미러링한다.
import { PERSONA_AGENTS_INFO, type PersonaAgentInfo } from './persona-agents.generated'
import type { LedgerJudgment, LedgerPosition, LedgerTrader, NewsReaction, QuoteMap } from './profile-types'
import {
  GENERIC_POOLS,
  NEWS_HEADLINES,
  NEWS_REACTION_TEXTS,
  RATIONALE_OPENERS,
  RATIONALE_POOLS,
  RATIONALE_TAILS,
  STATUS_TEMPLATES,
  type RationaleEvent,
} from './profile-mock-templates'

/** 목업 기준일(거래 마지막 날, 금) */
export const MOCK_TODAY = '2026-12-18'
/** 목업 첫 거래일(화) */
export const MOCK_START = '2026-11-24'
/** 전 인격 공통 초기 현금 */
export const MOCK_INITIAL_CASH = 10_000_000

// ---------------------------------------------------------------- PRNG — 시드 고정

type Rng = () => number

/** mulberry32 — 32비트 시드 결정론 난수 */
function mulberry32(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const rand = (rng: Rng, [lo, hi]: [number, number]) => lo + rng() * (hi - lo)
function pick<T>(rng: Rng, arr: readonly T[]): T {
  return arr[Math.floor(rng() * arr.length)]
}

// ---------------------------------------------------------------- 거래일 캘린더(KST, 평일만)

const KST = '+09:00'

function buildTradingDays(start: string, end: string): string[] {
  const [y, m, d] = start.split('-').map(Number)
  const out: string[] = []
  for (let t = Date.UTC(y, m - 1, d); ; t += 86_400_000) {
    const dt = new Date(t)
    const iso = dt.toISOString().slice(0, 10)
    if (iso > end) break
    const wd = dt.getUTCDay()
    if (wd !== 0 && wd !== 6) out.push(iso)
  }
  return out
}

/** 2026-11-24 ~ 2026-12-18 평일 19일 */
const DAYS = buildTradingDays(MOCK_START, MOCK_TODAY)

/** date 에서 n 거래일 뒤(창 밖은 평일로 외삽 — 존버 목표일용) */
function addTradingDays(date: string, n: number): string {
  const i = DAYS.indexOf(date)
  if (i >= 0 && i + n < DAYS.length) return DAYS[i + n]
  let left = i >= 0 ? n - (DAYS.length - 1 - i) : n
  const [y, m, d] = date.split('-').map(Number)
  let t = Date.UTC(y, m - 1, d)
  while (left > 0) {
    t += 86_400_000
    const wd = new Date(t).getUTCDay()
    if (wd !== 0 && wd !== 6) left -= 1
  }
  return new Date(t).toISOString().slice(0, 10)
}
/** 판단 시각 — 하루 i번째 판단: 16:45 부터 24초 간격(+0~11초 지터) */
function judgmentTime(date: string, i: number, rng: Rng): string {
  const total = 45 * 60 + i * 24 + Math.floor(rng() * 12)
  const mm = String(Math.floor(total / 60)).padStart(2, '0')
  const ss = String(total % 60).padStart(2, '0')
  return `${date}T16:${mm}:${ss}${KST}`
}

// ---------------------------------------------------------------- 종목 고정표(한국 대형·중형 30종, 실제 6자리 코드)

type Theme = '반도체' | '전자부품' | '2차전지' | '바이오' | '플랫폼' | '게임' | '자동차' | '조선' | '방산' | '철강' | '금융' | '통신' | '지주'
type Stock = { code: string; name: string; start: number; theme: Theme; large: boolean; dividend: boolean; tier: 1 | 2 }

const STOCKS: Stock[] = [
  { code: '005930', name: '삼성전자', start: 177800, theme: '반도체', large: true, dividend: true, tier: 1 },
  { code: '000660', name: 'SK하이닉스', start: 210500, theme: '반도체', large: true, dividend: true, tier: 1 },
  { code: '009150', name: '삼성전기', start: 170000, theme: '전자부품', large: true, dividend: true, tier: 1 },
  { code: '006400', name: '삼성SDI', start: 310000, theme: '2차전지', large: true, dividend: true, tier: 1 },
  { code: '373220', name: 'LG에너지솔루션', start: 410000, theme: '2차전지', large: true, dividend: false, tier: 1 },
  { code: '096770', name: 'SK이노베이', start: 190000, theme: '2차전지', large: true, dividend: true, tier: 1 },
  { code: '003670', name: '포스코퓨처엠', start: 480000, theme: '2차전지', large: false, dividend: false, tier: 2 },
  { code: '247540', name: '에코프로비엠', start: 450000, theme: '2차전지', large: false, dividend: false, tier: 2 },
  { code: '207940', name: '삼성바이오로직스', start: 790000, theme: '바이오', large: true, dividend: false, tier: 1 },
  { code: '068270', name: '셀트리온', start: 170000, theme: '바이오', large: true, dividend: false, tier: 1 },
  { code: '091990', name: '셀트리온헬스케어', start: 62000, theme: '바이오', large: false, dividend: false, tier: 2 },
  { code: '035420', name: 'NAVER', start: 220000, theme: '플랫폼', large: true, dividend: false, tier: 1 },
  { code: '035720', name: '카카오', start: 62000, theme: '플랫폼', large: true, dividend: false, tier: 1 },
  { code: '259960', name: '크래프톤', start: 290000, theme: '게임', large: true, dividend: false, tier: 1 },
  { code: '036570', name: '엔씨소프트', start: 240000, theme: '게임', large: false, dividend: false, tier: 2 },
  { code: '005380', name: '현대차', start: 280000, theme: '자동차', large: true, dividend: true, tier: 1 },
  { code: '000270', name: '기아', start: 103000, theme: '자동차', large: true, dividend: true, tier: 1 },
  { code: '012330', name: '현대모비스', start: 230000, theme: '자동차', large: true, dividend: true, tier: 2 },
  { code: '009540', name: '한국조선해양', start: 210000, theme: '조선', large: true, dividend: true, tier: 1 },
  { code: '042660', name: '한화오션', start: 70000, theme: '조선', large: false, dividend: false, tier: 2 },
  { code: '012450', name: '한화에어로스페이스', start: 110000, theme: '방산', large: true, dividend: false, tier: 1 },
  { code: '005490', name: 'POSCO홀딩스', start: 278000, theme: '철강', large: true, dividend: true, tier: 1 },
  { code: '055550', name: '신한지주', start: 58900, theme: '금융', large: true, dividend: true, tier: 1 },
  { code: '105560', name: 'KB금융', start: 92700, theme: '금융', large: true, dividend: true, tier: 1 },
  { code: '086790', name: '하나금융지주', start: 65000, theme: '금융', large: true, dividend: true, tier: 1 },
  { code: '316140', name: '우리금융지주', start: 17000, theme: '금융', large: false, dividend: true, tier: 2 },
  { code: '017670', name: 'SK텔레콤', start: 48000, theme: '통신', large: true, dividend: true, tier: 1 },
  { code: '030200', name: 'KT', start: 40000, theme: '통신', large: true, dividend: true, tier: 1 },
  { code: '028260', name: '삼성물산', start: 130000, theme: '지주', large: true, dividend: true, tier: 1 },
]
const STOCK_BY_CODE: Record<string, Stock> = Object.fromEntries(STOCKS.map((s) => [s.code, s]))

// ---------------------------------------------------------------- 시장 이벤트 캘린더(가상, 고정)

type DisclosureKind = '자사주 소각' | '공급계약' | '실적' | '주주환원' | '분기 배당'
/** 공시(도장이·다람이 진입 트리거) */
const DISCLOSURES: Record<string, { code: string; kind: DisclosureKind }[]> = {
  '2026-11-24': [{ code: '005930', kind: '자사주 소각' }],
  '2026-11-26': [{ code: '012450', kind: '공급계약' }, { code: '017670', kind: '분기 배당' }],
  '2026-11-30': [{ code: '009540', kind: '공급계약' }, { code: '247540', kind: '공급계약' }],
  '2026-12-02': [{ code: '068270', kind: '실적' }],
  '2026-12-04': [{ code: '035720', kind: '자사주 소각' }],
  '2026-12-08': [{ code: '005490', kind: '주주환원' }, { code: '005930', kind: '공급계약' }],
  '2026-12-10': [{ code: '259960', kind: '실적' }],
  '2026-12-14': [{ code: '000270', kind: '주주환원' }],
  '2026-12-16': [{ code: '373220', kind: '공급계약' }],
  '2026-12-18': [{ code: '055550', kind: '자사주 소각' }],
}
/** 실적·리포트·목표가 상향 뉴스(뚝심이 진입 트리거) */
const RESEARCH_UPS: Record<string, { code: string; kind: string }[]> = {
  '2026-11-24': [{ code: '005930', kind: '목표가 상향' }],
  '2026-11-25': [{ code: '042660', kind: '목표가 상향' }],
  '2026-11-27': [{ code: '207940', kind: '실적 컨센서스 상향' }],
  '2026-12-01': [{ code: '000660', kind: '실적 리포트 상향' }],
  '2026-12-02': [{ code: '012330', kind: '목표가 상향' }],
  '2026-12-04': [{ code: '005380', kind: '목표가 상향' }],
  '2026-12-07': [{ code: '028260', kind: '자산 매각' }],
  '2026-12-10': [{ code: '003670', kind: '실적 호조' }],
  '2026-12-11': [{ code: '005490', kind: '목표가 상향' }],
  '2026-12-15': [{ code: '055550', kind: '실적 호조' }],
  '2026-12-16': [{ code: '373220', kind: '공급계약' }],
}
/** 다람이의 배당주 우주 — 2차전지·바이오·게임·플랫폼은 '배당주'로 안 친다 */
const DIVIDEND_THEMES = new Set<Theme>(['금융', '통신', '철강', '자동차', '지주', '반도체', '전자부품', '조선'])
/** 다람이 — 배당 삭감 공시(1건) */
const DIVIDEND_CUT_ON: Record<string, string> = { '2026-12-09': '017670' }
/** 도장이 — 악재 공시(1건) */
const BAD_DISCLOSURE_ON: Record<string, string> = { '2026-12-11': '009540' }

/** 대본 일별 등락(%) — 급등·폭락·공시 반응 등 서사용 고정 이벤트 */
const SCRIPTED_RETURNS: Record<string, Record<string, number>> = {
  '2026-11-24': { '005930': 3.2 },
  '2026-11-26': { '012450': 5.1, '017670': 2.0, '042660': -3.5 },
  '2026-11-27': { '017670': -3.5, '042660': -3.0, '207940': 1.5 },
  '2026-11-30': { '247540': 12.4, '009540': 4.0, '003670': 4.5, '096770': 3.2, '042660': -1.0, '017670': -1.0, '207940': -3.0 },
  '2026-12-01': { '247540': 10.1, '042660': -9.2, '009540': 6.5, '017670': -2.0, '207940': -2.5 },
  '2026-12-02': { '068270': 4.2, '042660': -10.4, '009540': 2.0, '017670': -1.5, '003670': -1.5, '207940': -1.5 },
  '2026-12-03': { '247540': -7.3, '042660': -11.0, '009540': 1.5, '207940': -1.0 },
  '2026-12-04': { '247540': -8.1, '042660': -8.0, '035720': 3.3, '009540': 2.0, '017670': -1.0, '003670': -2.0, '207940': -0.5 },
  '2026-12-07': { '247540': -6.0, '042660': -7.0, '009540': 3.0, '259960': 2.0, '017670': -1.0, '003670': -2.5, '207940': -1.0 },
  '2026-12-08': { '005490': 4.0, '005930': 4.2, '000660': 5.0, '373220': -5.2, '009540': 2.0, '017670': -2.0, '003670': -2.0, '096770': -1.5, '042660': -4.0, '207940': -1.5 },
  '2026-12-09': { '017670': -6.1, '259960': -9.0, '096770': -6.3, '003670': -7.1, '006400': -4.0, '247540': -5.0, '009540': 1.0, '042660': 1.0, '207940': -0.5 },
  '2026-12-10': { '259960': -8.2, '009540': 2.0, '207940': -1.0 },
  '2026-12-11': { '009540': -9.3, '259960': -8.1, '003670': 3.5 },
  '2026-12-14': { '000270': 3.1, '259960': -7.0 },
  '2026-12-15': { '259960': -5.2, '091990': 4.0 },
  '2026-12-16': { '373220': 6.2, '091990': 8.3, '068270': 3.0 },
  '2026-12-17': { '091990': 7.1, '068270': 2.5 },
  '2026-12-18': { '055550': 2.1 },
}
/** 주차별 뜨거운/식은 테마(메뚜기 테마 순환용) */
const WEEK_THEMES: { hot: Theme[]; cold: Theme[] }[] = [
  { hot: ['반도체'], cold: ['자동차'] },
  { hot: ['2차전지'], cold: ['플랫폼'] },
  { hot: ['조선', '방산'], cold: ['금융'] },
  { hot: ['바이오', '게임'], cold: ['2차전지'] },
]
const weekOf = (d: number) => Math.min(Math.floor(d / 5), WEEK_THEMES.length - 1)

// ---------------------------------------------------------------- 가격 — 결정론적 일별 등락(±15% 랜덤워크 + 대본)

/** 시장(가격 경로) 씨드 — 인격 씨드(PROFILES.seed)와 독립이다 */
const MARKET_SEED = 42

type Market = { closes: Record<string, number[]>; rets: Record<string, number[]> }

/** 한국 호가 단위로 반올림 */
function tickRound(px: number): number {
  const tick = px >= 500_000 ? 1000 : px >= 100_000 ? 500 : px >= 50_000 ? 100 : px >= 10_000 ? 50 : 10
  return Math.round(px / tick) * tick
}

/**
 * closes[code][0] = 시작가(11/23 마감), closes[code][d+1] = DAYS[d] 마감.
 * rets[code][d] = DAYS[d] 등락(%). 대본이 있으면 대본, 없으면 종모양(±6%) 랜덤워크 + 드문 급등락(±6~15%, 7%) + 테마 드리프트.
 */
function buildMarket(seed: number): Market {
  const rng = mulberry32(seed)
  const closes: Record<string, number[]> = {}
  const rets: Record<string, number[]> = {}
  for (const s of STOCKS) {
    const arr = [s.start]
    const r: number[] = []
    for (let d = 0; d < DAYS.length; d++) {
      const scripted = SCRIPTED_RETURNS[DAYS[d]]?.[s.code]
      let pct: number
      if (scripted != null) pct = scripted
      else {
        const base = ((rng() + rng() + rng() - 1.5) / 1.5) * 6 // 종모양 ±6%
        // 무작위 급등락 점프는 쓰지 않는다 — 급등락은 SCRIPTED_RETURNS 대본이 담당한다. 고정된 시드 결과를 지키기 위해 뽑기만 유지
        if (rng() < 0.07) { rng(); rng() }
        const wk = WEEK_THEMES[weekOf(d)]
        const drift = wk.hot.includes(s.theme) ? 1.0 : wk.cold.includes(s.theme) ? -0.8 : 0
        pct = base + drift
      }
      arr.push(tickRound(arr[arr.length - 1] * (1 + pct / 100)))
      r.push(round1((arr[arr.length - 1] / arr[arr.length - 2] - 1) * 100)) // 호가 단위 반올림이 반영된 실제 등락
    }
    closes[s.code] = arr
    rets[s.code] = r
  }
  return { closes, rets }
}
const pxOf = (m: Market, code: string, d: number) => m.closes[code][d + 1]
const retOf = (m: Market, code: string, d: number) => m.rets[code][d]
/** 시작가 대비 누적(%) */
const cumOf = (m: Market, code: string, d: number) => (pxOf(m, code, d) / m.closes[code][0] - 1) * 100
/** 창 내 고점 대비(%) */
const fromHighOf = (m: Market, code: string, d: number) => (pxOf(m, code, d) / Math.max(...m.closes[code].slice(0, d + 2)) - 1) * 100
/** 직전 n거래일 종가 최고 */
const priorMaxOf = (m: Market, code: string, d: number, n = 5) => Math.max(...m.closes[code].slice(Math.max(0, d + 1 - n), d + 1))
/** 테마 평균 등락(%) — 테마 식음 판정용 */
function themeAvgRet(m: Market, theme: Theme, d: number): number {
  const list = STOCKS.filter((s) => s.theme === theme)
  return list.reduce((sum, s) => sum + retOf(m, s.code, d), 0) / list.length
}

// ---------------------------------------------------------------- 인격별 시뮬레이션 파라미터

type EntryStyle = 'momentum' | 'analyst' | 'bargain' | 'dip' | 'breakout' | 'pattern' | 'qualityNews' | 'dividend' | 'largecap' | 'disclosure' | 'theme'
type SimProfile = {
  seed: number
  entry: EntryStyle
  /** 신규 매수 의사 금액 범위 */
  amount: [number, number]
  /** 불타기 금액 범위(탑승이·칼같이) */
  addOnAmount: [number, number] | null
  /** 물타기 금액 범위(본전이는 계산형이라 미사용) */
  avgDownAmount: [number, number] | null
  maxBuys: number
  maxSells: number
  buysPerDay: number
  /** 하루 판단 상한(0~5) */
  maxPerDay: number
  /** 신규 진입을 멈추는 보유 종목 수 */
  maxPositions: number
  /** 규칙이 발화하지 않은 포지션의 관망 로그 확률 */
  holdChance: number
  /** 미보유 종목 관찰 로그 확률(하루 1건, 그날 판단이 없을 때) */
  watchChance: number
  /** 포지션·일일 '산 이유 소멸' 확률(한번 소멸하면 에피소드 끝까지) */
  thesisChance: number
  /** 이번 달 딥스크린 사용 상한(인격별) — 등급 상한과 함께 적용 */
  deepscanMax: number
}

const PROFILES: Record<string, SimProfile> = {
  topsungi: { seed: 128, entry: 'momentum', amount: [900_000, 1_500_000], addOnAmount: [600_000, 1_100_000], avgDownAmount: null, maxBuys: 24, maxSells: 15, buysPerDay: 2, maxPerDay: 5, maxPositions: 7, holdChance: 0.35, watchChance: 0.3, thesisChance: 0.06, deepscanMax: 1 },
  dobogi: { seed: 3, entry: 'analyst', amount: [1_200_000, 1_800_000], addOnAmount: null, avgDownAmount: [500_000, 800_000], maxBuys: 12, maxSells: 10, buysPerDay: 1, maxPerDay: 3, maxPositions: 6, holdChance: 0.3, watchChance: 0.45, thesisChance: 0.12, deepscanMax: 20 },
  jupjupi: { seed: 2, entry: 'bargain', amount: [800_000, 1_200_000], addOnAmount: null, avgDownAmount: [400_000, 800_000], maxBuys: 18, maxSells: 10, buysPerDay: 2, maxPerDay: 4, maxPositions: 7, holdChance: 0.3, watchChance: 0.2, thesisChance: 0.02, deepscanMax: 1 },
  bonjeoni: { seed: 5, entry: 'dip', amount: [1_400_000, 2_000_000], addOnAmount: null, avgDownAmount: null, maxBuys: 16, maxSells: 13, buysPerDay: 1, maxPerDay: 4, maxPositions: 5, holdChance: 0.3, watchChance: 0.25, thesisChance: 0.03, deepscanMax: 8 },
  kalgachi: { seed: 63, entry: 'breakout', amount: [1_400_000, 2_000_000], addOnAmount: [700_000, 1_100_000], avgDownAmount: null, maxBuys: 18, maxSells: 15, buysPerDay: 2, maxPerDay: 4, maxPositions: 4, holdChance: 0.25, watchChance: 0.2, thesisChance: 0.06, deepscanMax: 0 },
  geurimi: { seed: 3, entry: 'pattern', amount: [600_000, 950_000], addOnAmount: null, avgDownAmount: [350_000, 650_000], maxBuys: 24, maxSells: 10, buysPerDay: 2, maxPerDay: 5, maxPositions: 12, holdChance: 0.3, watchChance: 0.2, thesisChance: 0.04, deepscanMax: 2 },
  dukshimi: { seed: 2, entry: 'qualityNews', amount: [1_400_000, 2_000_000], addOnAmount: null, avgDownAmount: [600_000, 1_000_000], maxBuys: 14, maxSells: 8, buysPerDay: 1, maxPerDay: 4, maxPositions: 7, holdChance: 0.3, watchChance: 0.15, thesisChance: 0.02, deepscanMax: 20 },
  darami: { seed: 3, entry: 'dividend', amount: [1_000_000, 1_500_000], addOnAmount: null, avgDownAmount: [500_000, 900_000], maxBuys: 14, maxSells: 10, buysPerDay: 1, maxPerDay: 4, maxPositions: 8, holdChance: 0.3, watchChance: 0.2, thesisChance: 0.01, deepscanMax: 8 },
  sosimi: { seed: 1, entry: 'largecap', amount: [300_000, 500_000], addOnAmount: null, avgDownAmount: null, maxBuys: 14, maxSells: 12, buysPerDay: 1, maxPerDay: 3, maxPositions: 4, holdChance: 0.45, watchChance: 0.35, thesisChance: 0.03, deepscanMax: 8 },
  dojangi: { seed: 2, entry: 'disclosure', amount: [1_000_000, 1_400_000], addOnAmount: null, avgDownAmount: [400_000, 600_000], maxBuys: 12, maxSells: 10, buysPerDay: 1, maxPerDay: 3, maxPositions: 7, holdChance: 0.3, watchChance: 0.3, thesisChance: 0.02, deepscanMax: 8 },
  mettwigi: { seed: 3, entry: 'theme', amount: [800_000, 1_200_000], addOnAmount: null, avgDownAmount: [300_000, 500_000], maxBuys: 25, maxSells: 15, buysPerDay: 2, maxPerDay: 5, maxPositions: 12, holdChance: 0.25, watchChance: 0.2, thesisChance: 0.02, deepscanMax: 0 },
}

/** 딥스크린 등급 상한 — discipline.mjs DEEPSCAN_TIERS 와 같은 숫자 */
const DEEPSCAN_TIERS = {
  often: { perTurn: 2, perMonth: 20 },
  sometimes: { perTurn: 1, perMonth: 8 },
  rare: { perTurn: 1, perMonth: 2 },
}

// ---------------------------------------------------------------- 시뮬레이션 상태·판단

type Jongsu = { targetPrice: number; heroScore: number; deadlineDate: string; setAt: string }
type Pos = {
  stock: Stock
  qty: number
  basis: number
  openIdx: number
  avgDowns: number
  addOns: number
  thesisDropped: boolean
  /** 에피소드 중 한 번이라도 -3% 아래로 내려갔는지 — 본전 규칙은 물렸던 포지션에만 */
  wasUnderwater: boolean
  breakevenArrived: boolean
  breakevenStayed: boolean
  retrapLogged: boolean
  highPx: number
  jongsu: Jongsu | null
}
type Signals = { pnlPct: number; tradingDaysHeld: number; avgDowns: number; fromHighPct: number }
type RuleFact = { id: string; label: string; keep: number; draw: 'kept' | 'wavered' | 'forced'; action: 'sell' | 'buy' | 'hold' | null }
type Decision = { action: 'buy' | 'sell' | 'hold'; event: RationaleEvent; rule?: RuleFact; qty?: number; amountKrw?: number }

type Sim = {
  agent: PersonaAgentInfo
  key: string
  p: SimProfile
  rng: Rng
  market: Market
  cash: number
  positions: Pos[]
  soldSymbols: Set<string>
  /** 종목별 마지막 매도 거래일(본전이 재매수 쿨다운) */
  soldOn: Map<string, number>
  judgments: LedgerJudgment[]
  buys: number
  sells: number
  realized: number
  deepscanUses: number
  deepscanToday: number
  todayCount: number
  buysToday: number
  /** 마지막 날 체결(오늘의 한마디용) */
  todayFills: { side: 'buy' | 'sell'; name: string; pnlPct: number; ruleId?: string }[]
  lastDayFills: { side: 'buy' | 'sell'; name: string; pnlPct: number; ruleId?: string }[]
}

const keyOf = (slug: string) => slug.replace(/^p-/, '')
const round1 = (v: number) => Math.round(v * 10) / 10
const round2 = (v: number) => Math.round(v * 100) / 100
const fmt = (n: number) => Math.round(n).toLocaleString('en-US')
const fmtPct = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(1)}%`
const fmtMan = (krw: number) => `${Math.round(krw / 10_000)}만원`
const mmdd = (iso: string) => `${Number(iso.slice(5, 7))}/${iso.slice(8, 10)}`

function signalsOf(pos: Pos, px: number, d: number): Signals {
  const avg = pos.basis / pos.qty
  return {
    pnlPct: round1((px / avg - 1) * 100),
    tradingDaysHeld: d - pos.openIdx,
    avgDowns: pos.avgDowns,
    fromHighPct: round1((px / Math.max(pos.highPx, px) - 1) * 100),
  }
}

/** evaluateRules(discipline.mjs) 미러 — 발화 순서·라벨·주사위 같게. 첫 발화만 돌려준다. */
function evaluateRules(sim: Sim, pos: Pos, sig: Signals, date: string): Decision | null {
  const rp = sim.agent.ruleParams
  const draw = (keep: number) => (sim.rng() < keep ? 'kept' : 'wavered')
  const [zoneMin, zoneMax] = rp.breakevenZone

  // ⑤ 결말 — 공통 강제 정리(-30% / 60거래일)
  if (sig.pnlPct <= -30 || sig.tradingDaysHeld >= 60) {
    return { action: 'sell', event: 'forced', rule: { id: 'forcedLiquidation', label: '멘탈 붕괴 손절', keep: 1, draw: 'forced', action: 'sell' } }
  }
  // 이벤트 규칙 — 배당 삭감(다람이) / 악재 공시(도장이): 예외 없이 지킨다
  if (sim.key === 'darami' && DIVIDEND_CUT_ON[date] === pos.stock.code) {
    draw(1)
    return { action: 'sell', event: 'dividendCut', rule: { id: 'dividendCut', label: '배당 삭감 공시', keep: 1, draw: 'kept', action: 'sell' } }
  }
  if (sim.key === 'dojangi' && BAD_DISCLOSURE_ON[date] === pos.stock.code) {
    draw(1)
    return { action: 'sell', event: 'badDisclosure', rule: { id: 'badDisclosure', label: '악재 공시', keep: 1, draw: 'kept', action: 'sell' } }
  }
  let stopWavered: RuleFact | null = null
  // ② 첫 하락 — 손절. 지키면 판다, 놓치면(주사위 wavered) 같은 날 물타기 규칙까지 내려가 본다
  //    (그림이·뚝심이·도장이는 손절선이 물타기선보다 위/같아서, 발화 순서만 지키면 물타기가 영영 안 나온다)
  if (rp.stopPct != null && rp.stopKeepPct != null && sig.pnlPct <= rp.stopPct) {
    const d = draw(rp.stopKeepPct)
    const rule: RuleFact = { id: 'stop', label: `${rp.stopPct}% 손절`, keep: rp.stopKeepPct, draw: d, action: d === 'kept' ? 'sell' : 'hold' }
    if (d === 'kept') return { action: 'sell', event: 'stopKept', rule }
    stopWavered = rule
  }
  // 기한 매매(도장이)
  if (rp.timeStopDays != null && rp.timeStopKeepPct != null && sig.tradingDaysHeld >= rp.timeStopDays) {
    const d = draw(rp.timeStopKeepPct)
    const rule: RuleFact = { id: 'timeStop', label: `${rp.timeStopDays}거래일 기한`, keep: rp.timeStopKeepPct, draw: d, action: d === 'kept' ? 'sell' : 'hold' }
    return d === 'kept' ? { action: 'sell', event: 'timeStop', rule } : { action: 'hold', event: 'timeStopMissed', rule }
  }
  // 익절(본전이)
  if (rp.takeProfitPct != null && rp.takeProfitKeepPct != null && sig.pnlPct >= rp.takeProfitPct) {
    const d = draw(rp.takeProfitKeepPct)
    const rule: RuleFact = { id: 'takeProfit', label: `+${rp.takeProfitPct}% 익절`, keep: rp.takeProfitKeepPct, draw: d, action: d === 'kept' ? 'sell' : 'hold' }
    return d === 'kept' ? { action: 'sell', event: 'takeProfit', rule } : { action: 'hold', event: 'takeProfitMissed', rule }
  }
  // ③ 버티는 근거가 깨짐 — 산 이유 소멸
  if (pos.thesisDropped) {
    const keep = rp.thesisBrokenKeepPct ?? rp.stopKeepPct
    if (keep != null) {
      const d = draw(keep)
      const rule: RuleFact = { id: 'thesisBroken', label: '산 이유 소멸', keep, draw: d, action: d === 'kept' ? 'sell' : 'hold' }
      return d === 'kept' ? { action: 'sell', event: 'thesisKept', rule } : { action: 'hold', event: 'thesisMissed', rule }
    }
  }
  // ④ 본전 근처 — 에피소드당 한 번. 안 팔기로 하면 재물림(sticky)은 기록만.
  if (rp.breakevenExitPct != null && pos.wasUnderwater && sig.pnlPct >= zoneMin && sig.pnlPct <= zoneMax) {
    if (pos.breakevenStayed) return null
    const d = pos.breakevenArrived ? 'kept' : draw(rp.breakevenExitPct)
    pos.breakevenArrived = true
    if (d === 'kept') {
      return { action: 'sell', event: 'breakevenExit', rule: { id: 'breakeven', label: '본전 탈출', keep: rp.breakevenExitPct, draw: 'kept', action: 'sell' } }
    }
    pos.breakevenStayed = true
    return { action: 'hold', event: 'breakevenStay', rule: { id: 'breakeven', label: '본전 탈출', keep: rp.breakevenExitPct, draw: 'wavered', action: 'hold' } }
  }
  // 존버 모드(뚝심이) — 목표일이 지나면 정리
  if (pos.jongsu && date >= pos.jongsu.deadlineDate) {
    return { action: 'sell', event: 'jongsu', rule: { id: 'jongsuDeadline', label: '존버 D-day', keep: 1, draw: 'forced', action: 'sell' } }
  }
  // ② 첫 하락 — 물타기(한도 내) / 한도 초과(줍줍이 30%). 손절을 놓친 날 여기까지 내려온다
  if (rp.avgDownTriggerPct != null && rp.avgDownKeepPct != null && rp.avgDownMax != null && sig.pnlPct <= rp.avgDownTriggerPct) {
    if (pos.avgDowns < rp.avgDownMax) {
      const d = draw(rp.avgDownKeepPct)
      if (d === 'kept') return { action: 'buy', event: 'avgDown', rule: { id: 'avgDown', label: '물타기', keep: rp.avgDownKeepPct, draw: d, action: 'buy' } }
      if (stopWavered) return { action: 'hold', event: 'stopMissed', rule: stopWavered }
      return { action: 'hold', event: 'avgDownHold', rule: { id: 'avgDown', label: '물타기', keep: rp.avgDownKeepPct, draw: d, action: 'hold' } }
    }
    const over = sim.key === 'jupjupi' ? 0.3 : 0
    const d = draw(over)
    if (d === 'kept') return { action: 'buy', event: 'overshoot', rule: { id: 'overshoot', label: '물타기 한도 초과', keep: over, draw: d, action: 'buy' } }
    if (stopWavered) return { action: 'hold', event: 'stopMissed', rule: stopWavered }
    return { action: 'hold', event: 'avgDownHold', rule: { id: 'overshoot', label: '물타기 한도 초과', keep: over, draw: d, action: 'hold' } }
  }
  if (stopWavered) return { action: 'hold', event: 'stopMissed', rule: stopWavered }
  return null
}

/** 인격 전용 재량 판단 — 규칙이 발화하지 않은 날(불타기·배당주 차익 실현·테마 정리) */
function discretionary(sim: Sim, pos: Pos, sig: Signals, d: number): Decision | null {
  const ret = retOf(sim.market, pos.stock.code, d)
  switch (sim.key) {
    case 'topsungi':
      if (sig.pnlPct >= 3 && ret >= 2 && sim.rng() < 0.5 && sim.p.addOnAmount) {
        return { action: 'buy', event: 'addOn', amountKrw: Math.round(rand(sim.rng, sim.p.addOnAmount) / 10_000) * 10_000 }
      }
      return null
    case 'kalgachi':
      if (sig.pnlPct >= 2 && ret >= 2 && sim.rng() < 0.25 && sim.p.addOnAmount) {
        return { action: 'buy', event: 'addOn', amountKrw: Math.round(rand(sim.rng, sim.p.addOnAmount) / 10_000) * 10_000 }
      }
      return null
    case 'darami':
      // 배당주가 오르면 배당+차익을 함께 실현한다(손절은 없다)
      if (sig.pnlPct >= 3 && sig.tradingDaysHeld >= 3) return { action: 'sell', event: 'takeProfit' }
      return null
    case 'mettwigi': {
      // 테마가 식으면(주차 바뀜·테마 평균 -1.5% 이하) 물린 것 빼고 일괄 정리
      if (sig.tradingDaysHeld < 2) return null
      const wk = WEEK_THEMES[weekOf(d)]
      const themeDead = !wk.hot.includes(pos.stock.theme) || themeAvgRet(sim.market, pos.stock.theme, d) < -1.5
      if (themeDead && sig.pnlPct > -3) return { action: 'sell', event: 'themeExit' }
      return null
    }
    default:
      return null
  }
}

/** 신규 진입 후보(선호 순). 인격의 entry 방식대로 고른다. */
function entryCandidates(sim: Sim, d: number, date: string): Stock[] {
  const { market: m, rng } = sim
  const held = new Set(sim.positions.map((x) => x.stock.code))
  // 판 종목은 3거래일 뒤에만 다시 산다(판 날 바로 다시 사는 기계 루프 방지) — 모든 진입 방식 공통
  const cooldownOver = (s: Stock) => d - (sim.soldOn.get(s.code) ?? -99) >= 3
  const free = STOCKS.filter((s) => !held.has(s.code) && cooldownOver(s))
  const ret = (s: Stock) => retOf(m, s.code, d)
  const byCode = (list: { code: string }[]) => list.map((e) => STOCK_BY_CODE[e.code]).filter((s): s is Stock => !!s)
  const recentEvent = (s: Stock) => {
    for (let k = Math.max(0, d - 7); k <= d; k++) {
      const day = DAYS[k]
      if ((DISCLOSURES[day] ?? []).some((e) => e.code === s.code) || (RESEARCH_UPS[day] ?? []).some((e) => e.code === s.code)) return k
    }
    return -1
  }
  switch (sim.p.entry) {
    case 'momentum':
      return free
        .filter((s) => ret(s) >= 2.5 || (ret(s) >= 1.5 && d > 0 && retOf(m, s.code, d - 1) >= 2.5))
        .sort((a, b) => ret(b) - ret(a))
    case 'analyst':
      if (rng() >= 0.65) return []
      return free
        .filter((s) => s.large && recentEvent(s) >= 0 && Math.abs(ret(s)) <= 3)
        .sort((a, b) => recentEvent(b) - recentEvent(a))
    case 'bargain':
      return free.filter((s) => s.large && (ret(s) <= -3 || cumOf(m, s.code, d) <= -6)).sort((a, b) => ret(a) - ret(b))
    case 'dip':
      return free
        .filter((s) => cumOf(m, s.code, d) <= -8 || fromHighOf(m, s.code, d) <= -15 || (sim.soldSymbols.has(s.code) && ret(s) <= -2))
        .sort((a, b) => Number(sim.soldSymbols.has(b.code)) - Number(sim.soldSymbols.has(a.code)) || cumOf(m, a.code, d) - cumOf(m, b.code, d))
    case 'breakout':
      return free.filter((s) => ret(s) >= 2.5 && pxOf(m, s.code, d) > priorMaxOf(m, s.code, d)).sort((a, b) => ret(b) - ret(a))
    case 'pattern':
      return free
        .filter((s) => (d > 0 && retOf(m, s.code, d - 1) < 0 && ret(s) > 0 && ret(s) <= 4) || ret(s) <= -3)
        .sort((a, b) => ret(a) - ret(b))
    case 'qualityNews':
      return byCode(RESEARCH_UPS[date] ?? []).filter((s) => !held.has(s.code))
    case 'dividend': {
      const ev = byCode((DISCLOSURES[date] ?? []).filter((e) => e.kind === '자사주 소각' || e.kind === '주주환원' || e.kind === '분기 배당')).filter((s) => s.dividend)
      if (ev.length) return ev
      const quiet = free.filter((s) => s.dividend && DIVIDEND_THEMES.has(s.theme) && Math.abs(ret(s)) <= 1)
      return rng() < 0.3 && quiet.length ? [pick(rng, quiet)] : []
    }
    case 'largecap':
      if (rng() >= 0.7) return []
      return free.filter((s) => s.large && Math.abs(ret(s)) <= 1.5).sort((a, b) => Math.abs(ret(a)) - Math.abs(ret(b)))
    case 'disclosure':
      return byCode(DISCLOSURES[date] ?? []).filter((s) => !held.has(s.code) && Math.abs(ret(s)) >= 2)
    case 'theme': {
      const wk = WEEK_THEMES[weekOf(d)]
      const hot = free.filter((s) => wk.hot.includes(s.theme))
      if (d % 5 === 0) return hot.sort((a, b) => cumOf(m, b.code, d) - cumOf(m, a.code, d)).slice(0, 2)
      const movers = hot.filter((s) => ret(s) >= 2)
      const surge = free.filter((s) => ret(s) >= 4 && !wk.hot.includes(s.theme))
      return [...movers, ...surge].sort((a, b) => ret(b) - ret(a)).slice(0, 2)
    }
  }
}

/** 관찰(미보유) 로그용 후보 */
function watchCandidate(sim: Sim, d: number): Stock | null {
  const { market: m, rng } = sim
  const held = new Set(sim.positions.map((x) => x.stock.code))
  const free = STOCKS.filter((s) => !held.has(s.code))
  const pool = (() => {
    switch (sim.p.entry) {
      case 'largecap':
        return free.filter((s) => s.large)
      case 'dividend':
        return free.filter((s) => s.dividend)
      case 'analyst':
        return free.filter((s) => Math.abs(retOf(m, s.code, d)) >= 1)
      default:
        return free.filter((s) => Math.abs(retOf(m, s.code, d)) >= 2)
    }
  })()
  return pool.length ? pick(rng, pool) : null
}

/** 딥스크린을 쓸지 — 등급 상한(perTurn·perMonth)과 인격 트리거. 존버 모드 진입도 여기서 세운다. */
function wantsDeepscan(sim: Sim, pos: Pos | null, sig: Signals | null, dec: Decision, d: number, date: string): boolean {
  const tier = DEEPSCAN_TIERS[sim.agent.deepscanTier]
  if (sim.deepscanUses >= sim.p.deepscanMax || sim.deepscanUses >= tier.perMonth || sim.deepscanToday >= tier.perTurn) return false
  const ruleId = dec.rule?.id
  let wanted: boolean
  switch (sim.key) {
    case 'topsungi':
      wanted = !!pos && !!sig && sig.pnlPct <= -15
      break
    case 'dobogi':
      wanted = true // often — 새 픽 검증용
      break
    case 'dukshimi':
      wanted = !pos || !sig || (sig.pnlPct < 0 && (!!ruleId || sig.tradingDaysHeld >= 10 || sim.rng() < 0.3)) // often — 새 픽·물린 종목(존버 판단)
      break
    case 'jupjupi':
      wanted = ruleId === 'avgDown' || ruleId === 'overshoot' // 물타기 직전
      break
    case 'bonjeoni':
      wanted = ruleId === 'breakeven' // 본전에서 욕심이 날 때
      break
    case 'kalgachi':
    case 'mettwigi':
      wanted = false // 안 쓴다
      break
    case 'geurimi':
      wanted = !!pos && pos.avgDowns >= 3 // 선이 여러 개
      break
    case 'darami':
      wanted = !!pos && !!sig && sig.pnlPct <= -8 // 배당락 후 빠졌을 때
      break
    case 'sosimi':
      wanted = !!pos && !!sig && sig.pnlPct <= -4 // 물렸을 때 위로받으려고
      break
    case 'dojangi':
      wanted = ruleId === 'timeStop' // 기한을 늘릴지 고민할 때
      break
    default:
      wanted = false
  }
  if (!wanted) return false
  // 존버 모드(뚝심이) — 딥스크린을 쓴 시점에 목표가·목표일을 정한다
  if (sim.key === 'dukshimi' && pos && sig && !pos.jongsu && sig.pnlPct < 0 && sig.tradingDaysHeld >= 10) {
    const px = pxOf(sim.market, pos.stock.code, d)
    const targetPrice = tickRound(px * 1.15)
    pos.jongsu = { targetPrice, heroScore: 0, deadlineDate: addTradingDays(date, 5), setAt: date }
  }
  return true
}
function heroScoreOf(sim: Sim, sig: Signals | null, pos: Pos | null): number {
  const base = 62 + (sig?.pnlPct ?? 0) * 1.2 + (sim.rng() - 0.5) * 16
  const score = Math.round(Math.min(94, Math.max(18, base)))
  if (pos?.jongsu) pos.jongsu.heroScore = score
  return score
}

// ---------------------------------------------------------------- 서사(rationale)

const PLACEHOLDER = /\{(\w+)\}/g

function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(PLACEHOLDER, (m, k: string) => (k in vars ? String(vars[k]) : ''))
}
/** 약간 변형 — 입버릇을 앞(18%) 또는 뒤(30%)에 붙인다. */
function vary(sim: Sim, text: string): string {
  const r = sim.rng()
  const openers = RATIONALE_OPENERS[sim.key] ?? []
  const tails = RATIONALE_TAILS[sim.key] ?? []
  if (r < 0.18 && openers.length) {
    const o = pick(sim.rng, openers)
    return o.slice(0, 3) && text.includes(o.slice(0, 3)) ? text : `${o} ${text}`
  }
  if (r < 0.48 && tails.length) return `${text} ${pick(sim.rng, tails)}`
  return text
}
/** 그 로그에 없는 사실(포지션 없는 관찰 로그의 {days}, 공시가 아닌 매수의 {kind})은 문장에서 빼고 고른다 */
function pickRationale(sim: Sim, event: RationaleEvent, vars: Record<string, string | number>): string {
  const pools = RATIONALE_POOLS[sim.key] ?? {}
  const pool = pools[event] ?? GENERIC_POOLS[event] ?? GENERIC_POOLS.hold ?? []
  const usable = (t: string) => (t.match(PLACEHOLDER) ?? []).every((m) => vars[m.slice(1, -1)] !== undefined && vars[m.slice(1, -1)] !== '')
  for (let i = 0; i < 5; i++) {
    const t = pick(sim.rng, pool)
    if (usable(t)) return t
  }
  return pool.find(usable) ?? pool[0]
}

// ---------------------------------------------------------------- 체결·로그 기록

function emit(sim: Sim, pos: Pos | null, sig: Signals | null, stock: Stock, px: number, d: number, date: string, dec: Decision): void {
  const { p, rng } = sim
  if (sim.todayCount >= p.maxPerDay) return
  let quantity: number | null = null
  let orderStatus: 'filled' | 'skipped' = 'skipped'
  let amount = 0
  let realizedPct = 0

  const isNewPick = !pos // 신규 진입 여부는 포지션을 만들기 전에 판정한다
  if (dec.action === 'sell') {
    if (!pos || pos.qty <= 0 || sim.sells >= p.maxSells) return
    quantity = pos.qty
    orderStatus = 'filled'
  } else if (dec.action === 'buy') {
    if (sim.buys >= p.maxBuys || sim.buysToday >= p.buysPerDay) return
    amount = dec.amountKrw ?? Math.round(rand(rng, pos ? (p.avgDownAmount ?? p.amount) : p.amount) / 10_000) * 10_000
    let qty = dec.qty ?? Math.floor(amount / px)
    if (qty * px > sim.cash) qty = Math.floor((sim.cash * 0.98) / px) // 현금 가드
    if (qty < 1) return
    quantity = qty
    orderStatus = 'filled'
  }

  // 딥스크린(판단 전 사용 결정) — 존버 모드 세우기 포함
  const useDs = wantsDeepscan(sim, pos, sig, dec, d, date)
  const heroScore = useDs ? heroScoreOf(sim, sig, pos) : null

  const rule = dec.rule
  const fact: Record<string, unknown> = {
    asOf: date,
    source: 'mock',
    heroScore,
    amountIntentKrw: dec.action === 'buy' && quantity ? quantity * px : null,
    sellRatio: dec.action === 'sell' ? 1 : null,
  }
  if (sig) fact.signals = { pnlPct: sig.pnlPct, tradingDaysHeld: sig.tradingDaysHeld, avgDowns: sig.avgDowns, fromHighPct: sig.fromHighPct }
  if (rule) fact.rule = { id: rule.id, label: rule.label, keep: rule.keep, draw: rule.draw, action: rule.action }
  if (useDs) {
    sim.deepscanUses += 1
    sim.deepscanToday += 1
    fact.deepscan = { used: true, tier: sim.agent.deepscanTier, jongsu: pos?.jongsu ?? null }
  }

  // 체결 반영
  let pnlAfter: number | null = null
  if (dec.action === 'sell' && pos && quantity) {
    const avg = pos.basis / pos.qty
    realizedPct = round1((px / avg - 1) * 100)
    sim.realized += quantity * (px - avg)
    sim.cash += quantity * px
    sim.soldSymbols.add(pos.stock.code)
    sim.soldOn.set(pos.stock.code, d)
    sim.positions = sim.positions.filter((x) => x !== pos)
    sim.sells += 1
    sim.todayFills.push({ side: 'sell', name: stock.name, pnlPct: realizedPct, ruleId: rule?.id })
  } else if (dec.action === 'buy' && quantity) {
    if (pos) {
      pos.basis += quantity * px
      pos.qty += quantity
      if (dec.event === 'avgDown' || dec.event === 'overshoot') pos.avgDowns += 1
      if (dec.event === 'addOn') pos.addOns += 1
    } else {
      const created: Pos = { stock, qty: quantity, basis: quantity * px, openIdx: d, avgDowns: 0, addOns: 0, thesisDropped: false, wasUnderwater: false, breakevenArrived: false, breakevenStayed: false, retrapLogged: false, highPx: px, jongsu: null }
      sim.positions.push(created)
      pos = created
    }
    sim.cash -= quantity * px
    sim.buys += 1
    sim.buysToday += 1
    sim.todayFills.push({ side: 'buy', name: stock.name, pnlPct: 0 })
    if (dec.event === 'avgDown') pnlAfter = round1((px / (pos.basis / pos.qty) - 1) * 100)
  }

  // 서사 — 숫자는 이 로그의 실제 수치로만
  const event: RationaleEvent = dec.action === 'hold' && useDs && pos?.jongsu && sim.key === 'dukshimi' ? 'jongsuHold' : dec.event
  const rp = sim.agent.ruleParams
  const avgNow = pos && pos.qty > 0 ? pos.basis / pos.qty : px
  const line =
    event === 'takeProfit' || event === 'takeProfitMissed' ? `+${rp.takeProfitPct ?? 3}%` : `${rp.stopPct ?? rp.avgDownTriggerPct ?? -10}%`
  const entry = event === 'newBuy' ? (DISCLOSURES[date] ?? []).find((e) => e.code === stock.code) : undefined
  const news = event === 'newBuy' ? (RESEARCH_UPS[date] ?? []).find((e) => e.code === stock.code) : undefined
  const vars: Record<string, string | number> = {
    name: stock.name,
    code: stock.code,
    qty: quantity ?? pos?.qty ?? 0,
    price: fmt(px),
    pnl: fmtPct(sig?.pnlPct ?? retOf(sim.market, stock.code, d)),
    pnlAbs: fmtPct(Math.abs(sig?.pnlPct ?? 0)),
    drop: fmtPct(retOf(sim.market, stock.code, d)),
    high: fmtPct(sig?.fromHighPct ?? fromHighOf(sim.market, stock.code, d)),
    cum: fmtPct(cumOf(sim.market, stock.code, d)),
    amount: fmtMan(quantity ? quantity * px : amount),
    line,
    trigger: `${rp.avgDownTriggerPct ?? -5}%`,
    max: rp.avgDownMax ?? 3,
    limit: rp.timeStopDays ?? 10,
    score: heroScore ?? 0,
  }
  if (pos) {
    vars.avg = fmt(avgNow)
    vars.days = sig?.tradingDaysHeld ?? 0
    vars.downs = pos.avgDowns
    vars.addOns = pos.addOns
  }
  if (pos?.jongsu) {
    vars.target = fmt(pos.jongsu.targetPrice)
    vars.deadline = mmdd(pos.jongsu.deadlineDate)
  }
  if (pnlAfter != null) vars.pnlAfter = fmtPct(pnlAfter)
  if (entry) vars.kind = entry.kind
  if (news) vars.news = news.kind
  const rationale = fill(vary(sim, pickRationale(sim, event, vars)), vars)
  const reasonCode = `persona_${dec.action}_${isNewPick ? 'new' : 'existing'}`
  const order = { orderId: null, orderStatus, errorMessage: null }

  sim.judgments.push({
    logId: String(2000 + sim.judgments.length),
    at: judgmentTime(date, sim.todayCount, rng),
    decision: dec.action,
    symbol: stock.code,
    symbolName: stock.name,
    quantity,
    priceKrw: px,
    reasonCode,
    rationale,
    fact,
    orderId: null,
    orderStatus,
    errorMessage: null,
    order,
  })
  sim.todayCount += 1
}

// ---------------------------------------------------------------- 인격 시뮬레이션 본체

function simulate(agent: PersonaAgentInfo, market: Market, seedOverride?: number): Sim {
  const key = keyOf(agent.slug)
  const p = PROFILES[key]
  const sim: Sim = {
    agent,
    key,
    p,
    rng: mulberry32(seedOverride ?? p.seed),
    market,
    cash: MOCK_INITIAL_CASH,
    positions: [],
    soldSymbols: new Set(),
    soldOn: new Map(),
    judgments: [],
    buys: 0,
    sells: 0,
    realized: 0,
    deepscanUses: 0,
    deepscanToday: 0,
    todayCount: 0,
    buysToday: 0,
    todayFills: [],
    lastDayFills: [],
  }
  const rp = agent.ruleParams
  const [zoneMin] = rp.breakevenZone

  for (let d = 0; d < DAYS.length; d++) {
    const date = DAYS[d]
    sim.todayCount = 0
    sim.deepscanToday = 0
    sim.buysToday = 0
    sim.todayFills = []

    // 1) 보유 종목 — 규칙 → 재량 → 재물림 → 관망
    for (const pos of [...sim.positions]) {
      if (pos.qty <= 0) continue
      const px = pxOf(market, pos.stock.code, d)
      pos.highPx = Math.max(pos.highPx, px)
      const sig = signalsOf(pos, px, d)
      if (sig.pnlPct < zoneMin) pos.wasUnderwater = true // 물린 적 있어야 '본전 근처에 처음 오는' 것이다
      if (!pos.thesisDropped && sim.rng() < p.thesisChance) pos.thesisDropped = true
      else if (pos.thesisDropped && sim.rng() < 0.15) pos.thesisDropped = false // 원문을 다시 읽고 이유가 살아났다(에피소드 중 되살아남)
      let dec = evaluateRules(sim, pos, sig, date)
      if (!dec) dec = discretionary(sim, pos, sig, d)
      // 뚝심이 — 물린 지 10거래일이 넘으면 존버 모드: 딥스크린으로 목표가·목표일을 정한다(그날 판단을 강제로 남긴다)
      if (!dec && sim.key === 'dukshimi' && sig.pnlPct < 0 && sig.tradingDaysHeld >= 10 && !pos.jongsu) dec = { action: 'hold', event: 'hold' }
      if (!dec && pos.breakevenStayed && sig.pnlPct < zoneMin && !pos.retrapLogged && sim.rng() < 0.8) {
        pos.retrapLogged = true
        dec = { action: 'hold', event: 'retrap' }
      }
      if (!dec && sim.rng() < p.holdChance) dec = { action: 'hold', event: 'hold' }
      if (dec) emit(sim, pos, sig, pos.stock, px, d, date, dec)
    }

    // 2) 신규 진입
    if (sim.buys < p.maxBuys && sim.buysToday < p.buysPerDay && sim.positions.length < p.maxPositions && sim.todayCount < p.maxPerDay) {
      for (const s of entryCandidates(sim, d, date)) {
        if (sim.buys >= p.maxBuys || sim.buysToday >= p.buysPerDay || sim.positions.length >= p.maxPositions || sim.todayCount >= p.maxPerDay) break
        if (sim.positions.some((x) => x.stock.code === s.code)) continue
        const event: RationaleEvent = sim.key === 'bonjeoni' && sim.soldSymbols.has(s.code) ? 'reentry' : 'newBuy'
        emit(sim, null, null, s, pxOf(market, s.code, d), d, date, { action: 'buy', event })
      }
    }

    // 3) 그날 판단이 없으면 미보유 종목 관찰 로그 한 건
    if (sim.todayCount === 0 && sim.rng() < p.watchChance) {
      const s = watchCandidate(sim, d)
      if (s) emit(sim, null, null, s, pxOf(market, s.code, d), d, date, { action: 'hold', event: 'hold' })
    }
    if (d === DAYS.length - 1) sim.lastDayFills = sim.todayFills
  }
  return sim
}

// ---------------------------------------------------------------- 오늘의 한마디

function statusMessage(sim: Sim): NonNullable<LedgerTrader['statusMessage']> {
  const last = MOCK_TODAY
  const templates = STATUS_TEMPLATES[sim.key]
  const sell = sim.lastDayFills.find((f) => f.side === 'sell')
  const buy = sim.lastDayFills.find((f) => f.side === 'buy')
  let pool: string[]
  let vars: Record<string, string | number> = { line: `${sim.agent.ruleParams.stopPct ?? -10}%` }
  if (sell) {
    const special = sell.ruleId ? templates.special?.[sell.ruleId] : undefined
    pool = special ?? (sell.pnlPct > 0 ? templates.profit : templates.loss)
    vars = { ...vars, name: sell.name, pnl: fmtPct(sell.pnlPct) }
  } else if (buy) {
    pool = templates.buy
    vars = { ...vars, name: buy.name }
  } else {
    pool = templates.idle
  }
  return { text: fill(pick(sim.rng, pool), vars), at: `${last}T16:57:00${KST}`, fallback: false }
}

// ---------------------------------------------------------------- 조립

export type MockLedger = { traders: Record<string, LedgerTrader>; newsReactions: NewsReaction[] }
export type MockLedgerOptions = { seeds?: Record<string, number>; marketSeed?: number }

/** 원장 전체를 결정론적으로 생성한다(테스트에서 두 번 불러 비교). seeds·marketSeed 는 튜닝용 오버라이드 — 기본값은 고정 */
export function buildMockLedger(options: MockLedgerOptions = {}): MockLedger {
  const market = buildMarket(options.marketSeed ?? MARKET_SEED)
  const traders: Record<string, LedgerTrader> = {}
  for (const agent of PERSONA_AGENTS_INFO) {
    const sim = simulate(agent, market, options.seeds?.[keyOf(agent.slug)])
    const positions: LedgerPosition[] = sim.positions
      .filter((pos) => pos.qty > 0)
      .map((pos) => ({ symbol: pos.stock.code, name: pos.stock.name, quantity: pos.qty, avgPriceKrw: round2(pos.basis / pos.qty), basisKrw: pos.basis }))
    const invested = positions.reduce((sum, pos) => sum + (pos.basisKrw ?? 0), 0)
    traders[agent.slug] = {
      slug: agent.slug,
      displayName: agent.name,
      temperament: agent.type,
      narrativeGoal: agent.tagline,
      principles: agent.rulesText,
      initialCashKrw: MOCK_INITIAL_CASH,
      accountId: `mock-${agent.slug}`,
      account: {
        cashKrw: sim.cash,
        initialCashKrw: MOCK_INITIAL_CASH,
        positionCount: positions.length,
        investedBasisKrw: invested,
        realizedPnlTotalKrw: Math.round(sim.realized),
        feeTotalKrw: 0,
        createdAt: `${MOCK_START}T09:00:00${KST}`,
      },
      positions,
      judgments: sim.judgments,
      statusMessage: statusMessage(sim),
    }
  }
  const newsReactions: NewsReaction[] = NEWS_HEADLINES.map((h, i) => ({
    id: `nr-${i + 1}`,
    headline: h.headline,
    source: h.source,
    at: h.at,
    reactions: PERSONA_AGENTS_INFO.map((a) => ({ slug: a.slug, name: a.name, emoji: a.emoji, text: NEWS_REACTION_TEXTS[keyOf(a.slug)][i] })),
  }))
  return { traders, newsReactions }
}

const built = buildMockLedger()

/** 11인 원장 — 키 = slug */
export const MOCK_TRADERS: Record<string, LedgerTrader> = built.traders
/** "같은 뉴스, 11개의 반응" — 헤드라인 3건 */
export const MOCK_NEWS_REACTIONS: NewsReaction[] = built.newsReactions
/** 기준일(MOCK_TODAY) 종가 — 보유 평가용 시세. 판단은 그날 종가로 체결되므로 마지막 봉이 기준가다. */
export const MOCK_QUOTES: QuoteMap = Object.fromEntries(
  Object.entries(buildMarket(MARKET_SEED).closes).map(([code, arr]) => [code, { price: arr[arr.length - 1] }]),
)
