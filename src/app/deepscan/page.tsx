'use client'

import type { JarooDeepScanPayload } from '../../../packages/contracts/src/deepscan'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LineChart } from 'lucide-react'
import { DeepScanInlineResults } from '@/components/deepscan-inline-results'
import { DeepScanLoadingScreen, type LoadingStageKey } from '@/components/deepscan-loading-screen'
import { DeepScanCreditShortageScreen } from '@/components/deepscan-credit-shortage-screen'
import { DeepScanHaltScreen } from '@/components/deepscan-halt-screen'
import { SnapshotProvenanceBar } from '@/components/deepscan-inline-results'
import { DeepScanTraderHoldingCard } from '@/components/deepscan-trader-holding-card'
import { JarooShell } from '@/components/jaroo-shell'
import { buildTraderHoldingDetailsBySymbol, type TraderPositions } from '@/lib/ai-trader/trader-holdings'
import { loadTraderPositions, readCachedTraderPositions } from '@/lib/ai-trader/trader-positions-loader'
import {
  DEEPSCAN_HALT_CHECK_TIMEOUT_MS,
  isHaltedHomeHolding,
  resolveDeepScanHaltVerdict,
} from '@/lib/deepscan-halt'
import { DeepScanApiError, fetchDeepScanCanonicalPayload, type DeepScanCanonicalTargetSession } from '@/lib/deepscan-canonical'
import { computePriceDriftPct, extractSnapshotPriceBasis, resolveDeepScanSnapshotKey } from '@/lib/deepscan-snapshot-policy'
import { type LoadingBriefingSnapshot } from '@/lib/deepscan-briefing-snapshot'
import { fetchLoadingProxyJson } from '@/lib/loading-fetch-retry'
import { DEEPSCAN_CREDIT_COST } from '@/lib/payments/products'
import { resolveDeepScanPageCacheState } from '@/lib/deepscan-page-projection'
import { resolveDeepScanLoadingCurrentPrice } from '@/lib/deepscan-loading-current-price'
import { isDeepScanInlineResultsReady } from '@/lib/deepscan-loading-behavior'
import { resolveDeepScanHydratedTarget, resolveDeepScanHydrationApplication, resolveDeepScanStartAfterHydration } from '@/lib/deepscan-target-hydration'
import { clearDeepScanRunIntent, readDeepScanRunIntent } from '@/lib/deepscan-run-intent'
import { readAppliedHomePortfolio, resolveDeepScanTargetSession } from '@/lib/jaroo-home-data'
import { buildProfitIntroMention } from '@/lib/deepscan-intro-mention'
import { parseOcrNumber } from '@/lib/screenshot-ocr'
import { useDeepScanStore } from '@/lib/stores/use-deepscan-store'
import { getDeepScanTargetKey } from '@/lib/workflow-types'

import {
  DEEPSCAN_STAGE_FILL_DELAY_MS,
  DEEPSCAN_STAGE_WAIT_MS,
  emptyDeepScanSteps,
  type DeepScanCommitteeStatusResponse,
  type DeepScanLoadingSequenceState,
  type DeepScanLoadingStageArrivalState,
  type HomeMarketTone,
  type LoadingQuickQuote,
  type QuotesCurrentProxyResponse,
  type TargetLoadingBriefingSnapshot,
  type TargetLoadingMarketSnapshot,
  type UsMarketIndicatorsProxyResponse,
} from './deepscan-page-types'

import {
  buildLoadingFindingProgress,
  buildLoadingPerformanceComment,
  buildLoadingTradingVolume,
  createDeepScanLoadingSequence,
  createDeepScanLoadingStageArrival,
  allCommitteeLoadingStageKeys,
  extractLoadingStageKeysFromCommitteeAxes,
  extractLoadingStageKeysFromCommitteeResults,
  uniqueLoadingStageKeys,
} from './deepscan-page-stages'

import {
  buildDeepScanTargetInputFromSession,
  buildLoadingBriefingSnapshotUrl,
  buildLoadingQuickQuoteUrl,
  buildUsLoadingMarketSnapshot,
  fetchHydrationUsdKrwRate,
  isDeepScanUsTarget,
  normalizeQuoteCurrency,
  selectLoadingQuickQuoteItem,
} from './deepscan-page-fetchers'

import { buildLoadingQuickFacts } from './deepscan-page-loading-facts'

export default function DeepScanPage() {
  const target = useDeepScanStore((state) => state.target)
  const setDeepScanTarget = useDeepScanStore((state) => state.setTarget)
  const requestStatus = useDeepScanStore((state) => state.requestStatus)
  const errorMessage = useDeepScanStore((state) => state.errorMessage)
  const errorCode = useDeepScanStore((state) => state.errorCode)
  const errorCredit = useDeepScanStore((state) => state.errorCredit)
  const activePayload = useDeepScanStore((state) => state.activePayload)
  const activeTargetKey = useDeepScanStore((state) => state.activeTargetKey)
  const lastSuccessful = useDeepScanStore((state) => state.lastSuccessful)
  const startRequest = useDeepScanStore((state) => state.startRequest)
  // 명시적 재분석(스냅샷 캐시 무시) — 에포크 변경이 fetch effect를 재실행한다
  const [refreshEpoch, setRefreshEpoch] = useState(0)
  const pendingRefreshRef = useRef(false)
  // 읽기 전용(cacheOnly) 조회 표식 — 명시적 의도 없는 방문(재방문·기록 열람)의
  // 스냅샷 조회에 붙는다. 미스면 서버가 과금 없이 snapshot-miss(404)를 내린다.
  const pendingCacheOnlyRef = useRef(false)
  // 명시적 실행 의도 — 홈 종목카드 "딥스캔 분석" 클릭에서 이어진 방문인가.
  // 유료 실행 계약(실측 §5-A/B): 페이지 방문만으로 유료 파이프라인이 발사되지
  // 않게 하는 클라이언트 게이트다. 마운트 시 1회 판정한다(원샷 표식, 30s 윈도).
  // 렌더 출력에는 관여하지 않으므로(시작 결정 전용) lazy 초기화로 SSR 무해하다.
  const [explicitRunIntent] = useState(() => readDeepScanRunIntent())
  const finishSuccess = useDeepScanStore((state) => state.finishSuccess)
  const updateActivePayload = useDeepScanStore((state) => state.updateActivePayload)
  const finishError = useDeepScanStore((state) => state.finishError)
  const abandonInFlight = useDeepScanStore((state) => state.abandonInFlight)
  const [loadingQuickQuote, setLoadingQuickQuote] = useState<LoadingQuickQuote | null>(null)
  const [loadingBriefingSnapshot, setLoadingBriefingSnapshot] = useState<TargetLoadingBriefingSnapshot | null>(null)
  const [loadingMarketSnapshot, setLoadingMarketSnapshot] = useState<TargetLoadingMarketSnapshot | null>(null)
  const [loadingSequence, setLoadingSequence] = useState<DeepScanLoadingSequenceState>(() => createDeepScanLoadingSequence(null))
  const [arrivedLoadingStages, setArrivedLoadingStages] = useState<DeepScanLoadingStageArrivalState>(() => createDeepScanLoadingStageArrival(null))
  const [displayedLoadingStages, setDisplayedLoadingStages] = useState<DeepScanLoadingStageArrivalState>(() => createDeepScanLoadingStageArrival(null))
  const [hydratedTargetKey, setHydratedTargetKey] = useState<string | null>(null)
  // 하이드레이션 완료 플래그 — 세션 복원 전(SSR 포함)에는 '분석할 종목이 없습니다' 빈 상태를
  // 띄우지 않는다. 보유 대상이 있는 사용자에게 잘못된 빈 상태가 첫 페인트/웹뷰 잔재로
  // 보이는 문제(test 배포 피드백 #277) 때문. SSR은 중립 안내 카드만 내린다.
  const [hydrationChecked, setHydrationChecked] = useState(false)
  // 거래정지 2층 판정 상태(이슈 #276) — 1차 힌트는 홈이 계산한 카드 톤(cardTone 'halt')을
  // 세션 hydration에서, 2차 권위는 퀵시세 당일 거래량(volume 0)에서 나온다.
  const [haltHintTargetKey, setHaltHintTargetKey] = useState<string | null>(null)
  const [haltCheckExpiredTargetKey, setHaltCheckExpiredTargetKey] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    const hydrateTarget = async () => {
      const sessionTarget = resolveDeepScanTargetSession()
      const hydratedTarget = buildDeepScanTargetInputFromSession(sessionTarget)
      if (!hydratedTarget) {
        if (!cancelled) {
          setHaltHintTargetKey(null)
          setHydratedTargetKey(target ? getDeepScanTargetKey(target) : null)
          setHydrationChecked(true)
        }
        return
      }

      const nextTarget = await resolveDeepScanHydratedTarget({
        currentTarget: target,
        hydratedTarget,
        loadUsdKrwRate: fetchHydrationUsdKrwRate,
      })

      if (!cancelled) {
        // 하이드레이션은 원샷 시드다(TC-BBSC-007 웨지 회귀 계약 — 순수 판정은
        // resolveDeepScanHydrationApplication). 이미 메모리 타깃이 있을 때 새
        // 객체로 덮어쓰면 target 참조가 매 이펙트 주기마다 바뀌고, [target]을
        // deps로 가진 이펙트(퀵시세·브리핑 스냅샷·정규 요청)가 무한 재실행되며
        // 런 중 새로고침에서 페이지가 웨지(RSS 폭발)된다. 시드는 스토어가 비어
        // 있을 때만, 그 이후의 명시적 타깃(홈 핸드오프·기록 열람)은 유지한다.
        const { apply: shouldApplyHydratedTarget, hydratedTargetKey: nextHydratedTargetKey, sessionHaltHintEligible } = resolveDeepScanHydrationApplication({
          currentTarget: target,
          nextTarget,
        })
        if (shouldApplyHydratedTarget) {
          setDeepScanTarget(nextTarget)
        }
        setHaltHintTargetKey(sessionHaltHintEligible && sessionTarget && isHaltedHomeHolding(sessionTarget.holding) ? nextHydratedTargetKey : null)
        setHydratedTargetKey(nextHydratedTargetKey)
        setHydrationChecked(true)
      }
    }

    void hydrateTarget()

    return () => {
      cancelled = true
    }
  }, [setDeepScanTarget, target])

  const targetKey = useMemo(() => (target ? getDeepScanTargetKey(target) : null), [target])
  // 스냅샷 키(code|ticker) — 위원회 쓰래백이 갱신할 스냅샷 행 지정에 쓴다.
  const snapshotKey = useMemo(() => (target ? resolveDeepScanSnapshotKey({ code: target.code, ticker: target.ticker }) : null), [target])

  // 거래정지 판정 — 퀵시세 미도착 시 제한 시간 뒤 fail-open(기존 플로우)으로 돌아간다.
  const activeQuickQuoteForHalt = loadingQuickQuote?.targetKey === targetKey ? loadingQuickQuote : null
  const haltVerdict = useMemo(() => resolveDeepScanHaltVerdict({
    targetKey,
    isUsTarget: isDeepScanUsTarget(target),
    instrumentKind: target?.kind ?? null,
    haltHint: haltHintTargetKey !== null && haltHintTargetKey === targetKey,
    quickQuoteVolume: activeQuickQuoteForHalt?.tradingVolume,
    quickQuoteTradeHalted: activeQuickQuoteForHalt?.tradeHalted,
    checkExpired: haltCheckExpiredTargetKey !== null && haltCheckExpiredTargetKey === targetKey,
  }), [activeQuickQuoteForHalt, haltCheckExpiredTargetKey, haltHintTargetKey, target, targetKey])

  useEffect(() => {
    if (!targetKey) {
      return
    }

    const timeoutId = setTimeout(() => {
      setHaltCheckExpiredTargetKey(targetKey)
    }, DEEPSCAN_HALT_CHECK_TIMEOUT_MS)

    return () => {
      clearTimeout(timeoutId)
    }
  }, [targetKey])
// 스펙 spec_v7 §4 인트로 멘트(손익 5단계). 판정 = 손익액 ÷ 전체 포트폴리오 평가액(즉시 데이터, 금액 미표시).
  // 분모 우선순위: ① 적용 포트폴리오 세션(OCR 평가액 합산) ② 서버 포트폴리오 합산(재방문 세션 부재 폴백).
  // 둘 다 없으면 null → 기존 안내 문구.
  const introSessionTotal = useMemo(
    () => (readAppliedHomePortfolio()?.rows ?? []).reduce((sum, row) => sum + (parseOcrNumber(row.evaluationAmount ?? '') ?? 0), 0),
    [],
  )
  const [introFetchedTotal, setIntroFetchedTotal] = useState<number | null>(null)
  // 세션 합계가 있으면 즉시 파생값으로 사용하고, 없을 때만 서버 조회로 채운다.
  // 이펙트 본문의 동기 setState(연쇄 렌더 — react-hooks lint)를 피하기 위해
  // 세션 우선 판정은 렌더 시점 파생으로 옮겼다.
  const introPortfolioTotal = introSessionTotal > 0 ? introSessionTotal : introFetchedTotal
  useEffect(() => {
    if (introSessionTotal > 0) {
      return
    }
    let cancelled = false
    void fetch('/api/portfolio')
      .then((response) => (response.ok ? (response.json() as Promise<{ rows?: Array<{ evaluation_amount: number | null; average_price: number | null; quantity: number | null }> }>) : null))
      .then((body) => {
        if (cancelled || !body?.rows?.length) {
          return
        }
        const total = body.rows.reduce(
          (sum, row) => sum + (row.evaluation_amount ?? (row.average_price ?? 0) * (row.quantity ?? 0)),
          0,
        )
        if (total > 0) {
          setIntroFetchedTotal(total)
        }
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [introSessionTotal])
  const introMention = useMemo(() => {
    if (!target || target.kind === 'etf' || introPortfolioTotal === null) {
      return null
    }
    const costBasis = target.quantity * target.averagePrice
    const evaluation = target.evaluationAmount ?? (typeof target.currentPrice === 'number' ? target.currentPrice * target.quantity : undefined)
    if (!Number.isFinite(costBasis) || costBasis <= 0 || typeof evaluation !== 'number' || !Number.isFinite(evaluation)) {
      return null
    }
    return buildProfitIntroMention({ name: target.name, profitAmount: evaluation - costBasis, costBasis, portfolioTotal: introPortfolioTotal })
  }, [introPortfolioTotal, target])
  const targetKeyRef = useRef(targetKey)
  const requestSeed = useMemo<DeepScanCanonicalTargetSession | null>(
    () =>
      target
        ? {
            holding: {
              name: target.name,
              code: target.code,
              identifierCode: target.code,
              ticker: target.ticker,
              identifierTicker: target.ticker,
              shares: String(target.quantity),
              averagePrice: String(target.averagePrice),
              averagePriceCurrency: target.averagePriceCurrency,
              currentPrice: typeof target.currentPrice === 'number' ? String(target.currentPrice) : undefined,
              currentPriceCurrency: target.currentPriceCurrency,
              currentProfitRate: typeof target.currentProfitRate === 'number' ? String(target.currentProfitRate) : undefined,
              evaluationAmount: typeof target.evaluationAmount === 'number' ? String(target.evaluationAmount) : undefined,
              usdKrwRate: typeof target.usdKrwRate === 'number' ? String(target.usdKrwRate) : undefined,
              market: target.market ?? target.marketTone?.toUpperCase() ?? '미확인',
              marketTone: (target.marketTone ?? (target.kind === 'etf' || target.kind === 'etn' ? 'etf' : 'kospi')) as HomeMarketTone,
              kind: target.kind,
            },
            selectedAt: undefined,
          }
        : null,
    [target],
  )
  const { payload, fetchState, shouldStartRequest } = resolveDeepScanPageCacheState({
    hasTarget: Boolean(target),
    targetKey,
    requestStatus,
    activePayload,
    activeTargetKey,
    lastSuccessful,
  })
  useEffect(() => {
    targetKeyRef.current = targetKey
  }, [targetKey])
  const markDeepScanLoadingSuccess = useCallback((successTargetKey: string | null) => {
    if (!successTargetKey) {
      return
    }

    setLoadingSequence((previous) => {
      if (previous.targetKey !== successTargetKey) {
        return {
          ...createDeepScanLoadingSequence(successTargetKey),
          firstSuccessObserved: true,
        }
      }

      if (previous.firstSuccessObserved) {
        return previous
      }

      return {
        ...previous,
        firstSuccessObserved: true,
      }
    })
  }, [])
  const appendArrivedLoadingStageKeys = useCallback((successTargetKey: string | null, stageKeys: LoadingStageKey[]) => {
    if (!successTargetKey || stageKeys.length === 0) {
      return
    }

    setArrivedLoadingStages((previous) => {
      const previousKeys = previous.targetKey === successTargetKey ? previous.stageKeys : []
      const nextStageKeys = uniqueLoadingStageKeys([...previousKeys, ...stageKeys])
      if (previous.targetKey === successTargetKey && nextStageKeys.length === previous.stageKeys.length) {
        return previous
      }

      return {
        targetKey: successTargetKey,
        stageKeys: nextStageKeys,
      }
    })
  }, [])

  useEffect(() => {
    if (!loadingSequence.targetKey || !loadingSequence.firstSuccessObserved || loadingSequence.sequenceComplete) {
      return undefined
    }

    const sequenceTargetKey = loadingSequence.targetKey
    if (loadingSequence.visibleStageCount === 1) {
      const timeoutId = window.setTimeout(() => {
        setLoadingSequence((previous) => (
          previous.targetKey === sequenceTargetKey && previous.visibleStageCount === 1
            ? { ...previous, visibleStageCount: 2 }
            : previous
        ))
      }, DEEPSCAN_STAGE_WAIT_MS)

      return () => {
        window.clearTimeout(timeoutId)
      }
    }

    if (loadingSequence.visibleStageCount === 2) {
      const timeoutId = window.setTimeout(() => {
        setLoadingSequence((previous) => (
          previous.targetKey === sequenceTargetKey && previous.visibleStageCount === 2
            ? { ...previous, visibleStageCount: 3 }
            : previous
        ))
      }, DEEPSCAN_STAGE_WAIT_MS)

      return () => {
        window.clearTimeout(timeoutId)
      }
    }

    if (loadingSequence.visibleStageCount === 3) {
      const timeoutId = window.setTimeout(() => {
        setLoadingSequence((previous) => (
          previous.targetKey === sequenceTargetKey && previous.visibleStageCount === 3
            ? { ...previous, sequenceComplete: true }
            : previous
        ))
      }, DEEPSCAN_STAGE_WAIT_MS)

      return () => {
        window.clearTimeout(timeoutId)
      }
    }

    return undefined
  }, [loadingSequence.firstSuccessObserved, loadingSequence.sequenceComplete, loadingSequence.targetKey, loadingSequence.visibleStageCount])

  useEffect(() => {
    if (!targetKey || arrivedLoadingStages.targetKey !== targetKey) {
      return undefined
    }

    const displayedStageKeys = displayedLoadingStages.targetKey === targetKey ? displayedLoadingStages.stageKeys : []
    if (
      displayedStageKeys.length >= arrivedLoadingStages.stageKeys.length
      || displayedStageKeys.length >= loadingSequence.visibleStageCount
    ) {
      return undefined
    }

    const nextStageKey = arrivedLoadingStages.stageKeys[displayedStageKeys.length]
    if (!nextStageKey) {
      return undefined
    }

    const releaseTargetKey = targetKey
    const timeoutId = window.setTimeout(() => {
      if (targetKeyRef.current !== releaseTargetKey) {
        return
      }

      setDisplayedLoadingStages((previous) => {
        const previousKeys = previous.targetKey === releaseTargetKey ? previous.stageKeys : []
        if (previousKeys.includes(nextStageKey)) {
          return previous
        }

        return {
          targetKey: releaseTargetKey,
          stageKeys: uniqueLoadingStageKeys([...previousKeys, nextStageKey]),
        }
      })
    }, DEEPSCAN_STAGE_FILL_DELAY_MS)

    return () => {
      window.clearTimeout(timeoutId)
    }
  }, [arrivedLoadingStages.stageKeys, arrivedLoadingStages.targetKey, displayedLoadingStages.stageKeys, displayedLoadingStages.targetKey, loadingSequence.visibleStageCount, targetKey])

  // 유료 실행 계약(실측 §5-A/B): 하이드레이션이 타깃을 복원해도 '명시적 실행 의도'가
  // 없으면 유료 파이프라인을 발사하지 않는다. 명시적 진입(홈 종목카드 → "딥스캔
  // 분석" 클릭)만 자동 실행되고, 그 외 방문(재방문·기록 열람)은 읽기 전용 조회로
  // 저장된 결과만 연다 — 미스면 snapshot-miss 화면이 확인 버튼(다시 분석, 크레딧
  // 사용)으로 유도한다. 과금은 언제나 확인 뒤에만 일어난다.
  const startDecision = resolveDeepScanStartAfterHydration({
    shouldStartRequest,
    targetKey,
    hydratedTargetKey,
    explicitRunIntent,
  })
  useEffect(() => {
    if (startDecision === 'idle' || haltVerdict !== 'active') {
      return
    }

    if (startDecision === 'run-explicit') {
      clearDeepScanRunIntent()
      startRequest()
      return
    }

    pendingCacheOnlyRef.current = true
    startRequest()
  }, [haltVerdict, startDecision, startRequest])

  useEffect(() => {
    const quickQuoteUrl = buildLoadingQuickQuoteUrl(target)
    if (!quickQuoteUrl || !targetKey) {
      return
    }

    const requestedTargetKey = targetKey
    const controller = new AbortController()

    const run = async () => {
      const result = await fetchLoadingProxyJson<NonNullable<QuotesCurrentProxyResponse['data']>>(quickQuoteUrl, {
        signal: controller.signal,
      })
      if (!result.ok || controller.signal.aborted) {
        return
      }

      const item = selectLoadingQuickQuoteItem({ ok: true, data: result.data }, target)
      if (!item) {
        return
      }

      setLoadingQuickQuote({
        targetKey: requestedTargetKey,
        ...(typeof item.price === 'number' && Number.isFinite(item.price)
          ? { currentPrice: item.price }
          : {}),
        ...(typeof item.volume === 'number' && Number.isFinite(item.volume)
          ? { tradingVolume: item.volume }
          : {}),
        ...(typeof item.tradeHalted === 'boolean'
          ? { tradeHalted: item.tradeHalted }
          : {}),
        ...(typeof item.week52High === 'number' && Number.isFinite(item.week52High)
          ? { week52High: item.week52High }
          : {}),
        ...(typeof item.week52Low === 'number' && Number.isFinite(item.week52Low)
          ? { week52Low: item.week52Low }
          : {}),
        ...(normalizeQuoteCurrency(item.currency)
          ? { currentPriceCurrency: normalizeQuoteCurrency(item.currency) }
          : {}),
      })
    }

    void run()

    return () => {
      controller.abort()
    }
  }, [markDeepScanLoadingSuccess, target, targetKey])

  useEffect(() => {
    const snapshotUrl = buildLoadingBriefingSnapshotUrl(target)
    if (!snapshotUrl || !targetKey || loadingBriefingSnapshot?.targetKey === targetKey || haltVerdict === 'halted') {
      return
    }

    const requestedTargetKey = targetKey
    const controller = new AbortController()

    const run = async () => {
      // Retry with backoff: briefing snapshot is crawler-backed and can 502
      // transiently when Polygon.io rate-limits (429). Without retries the
      // chart / one-month / volume cards stay stuck in their loading fallback.
      const result = await fetchLoadingProxyJson<LoadingBriefingSnapshot>(snapshotUrl, {
        signal: controller.signal,
      })
      if (!result.ok || controller.signal.aborted) {
        return
      }

      setLoadingBriefingSnapshot({
        ...result.data,
        targetKey: requestedTargetKey,
      })
    }

    void run()

    return () => {
      controller.abort()
    }
  }, [haltVerdict, loadingBriefingSnapshot?.targetKey, target, targetKey])

  useEffect(() => {
    if (!isDeepScanUsTarget(target) || !targetKey || loadingMarketSnapshot?.targetKey === targetKey) {
      return undefined
    }

    const requestedTargetKey = targetKey
    const controller = new AbortController()

    const run = async () => {
      const result = await fetchLoadingProxyJson<NonNullable<UsMarketIndicatorsProxyResponse['data']>>('/api/market/us-indicators', {
        signal: controller.signal,
      })
      if (!result.ok || controller.signal.aborted) {
        return
      }

      const snapshot = buildUsLoadingMarketSnapshot({ ok: true, data: result.data }, requestedTargetKey)
      if (snapshot) {
        setLoadingMarketSnapshot(snapshot)
      }
    }

    void run()

    return () => {
      controller.abort()
    }
  }, [loadingMarketSnapshot?.targetKey, target, targetKey])

  // 정규 요청 이펙트의 게이트는 '거래정지(halted)' 불리언만 필요하다 — haltVerdict
  // 객체 자체를 deps에 걸면 퀵시세 도착 등으로 판정 객체가 갱신될 때마다 진행 중
  // 요청이 abort·재발사된다(TC-BBSC-007 스톰의 증폭 경로). 객체 정체성이 아니라
  // 파생 불리언만 구독한다.
  const canonicalRequestHalted = haltVerdict === 'halted'

  useEffect(() => {
    if (!requestSeed || !targetKey || requestStatus !== 'loading' || canonicalRequestHalted) {
      return
    }

    const requestedTargetKey = targetKey
    const controller = new AbortController()
    let settled = false

    const run = async () => {
      try {
        const nextPayload = await fetchDeepScanCanonicalPayload(
          requestSeed,
          (input, init) => fetch(input, { ...init, signal: controller.signal }),
          { refresh: pendingRefreshRef.current, cacheOnly: pendingCacheOnlyRef.current },
        )
        pendingRefreshRef.current = false
        pendingCacheOnlyRef.current = false

        if (controller.signal.aborted || targetKeyRef.current !== requestedTargetKey) {
          return
        }

        settled = true

        if (!nextPayload) {
          finishError('DeepScan 데이터를 표시할 수 없어요. 잠시 후 다시 시도해주세요.')
          return
        }

        markDeepScanLoadingSuccess(requestedTargetKey)
        if (!nextPayload.metadata.llmCommittee?.requestId) {
          appendArrivedLoadingStageKeys(requestedTargetKey, extractLoadingStageKeysFromCommitteeAxes(nextPayload.committee.axes))
        }
        finishSuccess(nextPayload)
      } catch (error) {
        if (controller.signal.aborted || targetKeyRef.current !== requestedTargetKey) {
          return
        }

        settled = true
        finishError(
          error instanceof Error ? error.message : 'DeepScan 데이터를 표시할 수 없어요. 잠시 후 다시 시도해주세요.',
          error instanceof DeepScanApiError ? error.code : null,
          error instanceof DeepScanApiError && error.creditBalance != null && error.creditCost != null
            ? { balance: error.creditBalance, cost: error.creditCost }
            : null,
        )
      }
    }

    void run()

    return () => {
      controller.abort()

      if (!settled) {
        abandonInFlight()
      }
    }
  }, [abandonInFlight, appendArrivedLoadingStageKeys, canonicalRequestHalted, finishError, finishSuccess, markDeepScanLoadingSuccess, refreshEpoch, requestSeed, requestStatus, targetKey])

  useEffect(() => {
    const llmCommittee = payload?.metadata.llmCommittee
    const needsPartialPolling = llmCommittee?.status === 'partial'
    const needsCompleteArrivalLookup = llmCommittee?.status === 'complete' && arrivedLoadingStages.targetKey !== targetKey
    if (fetchState !== 'success' || !payload || !targetKey || !llmCommittee?.requestId || (!needsPartialPolling && !needsCompleteArrivalLookup)) {
      return
    }

    const requestedTargetKey = targetKey
    let stopped = false
    let timeoutId: ReturnType<typeof setTimeout> | null = null

    const poll = async () => {
      try {
        const response = await fetch(`/api/deepscan/committee-status?requestId=${encodeURIComponent(llmCommittee.requestId)}${snapshotKey ? `&snapshotKey=${encodeURIComponent(snapshotKey)}` : ''}`, { cache: 'no-store' })
        const body = (await response.json()) as DeepScanCommitteeStatusResponse

        if (stopped || !body.ok || body.requestId !== llmCommittee.requestId) {
          return
        }

        if (body.status === 'partial' || body.status === 'complete') {
          markDeepScanLoadingSuccess(requestedTargetKey)
          appendArrivedLoadingStageKeys(
            requestedTargetKey,
            extractLoadingStageKeysFromCommitteeResults(body.results).length > 0
              ? extractLoadingStageKeysFromCommitteeResults(body.results)
              : extractLoadingStageKeysFromCommitteeAxes(body.committeeAxes),
          )
        }

        if (body.status === 'not_found' || body.status === 'error') {
          // 위원회 상태 스토어가 만료된 캐시 스냅샷(또는 서버 측 위원회 실패) —
          // 더 도착할 데이터가 없다. 캐시된 부분 결과를 즉시 도착 처리하지 않으면
          // 팀 카드 스켈레톤이 영구 유지된다.
          markDeepScanLoadingSuccess(requestedTargetKey)
          appendArrivedLoadingStageKeys(requestedTargetKey, allCommitteeLoadingStageKeys())
        }

        updateActivePayload((currentPayload: JarooDeepScanPayload) => {
          const currentCommittee = currentPayload.metadata.llmCommittee
          if (currentCommittee?.requestId !== llmCommittee.requestId) {
            return currentPayload
          }

          const nextStatus = body.status === 'not_found'
            ? 'error'
            : body.status === 'complete' || body.status === 'partial' || body.status === 'error'
            ? body.status
            : currentCommittee.status
          const nextPending = body.status === 'not_found'
            ? 0
            : Array.isArray(body.pending) ? body.pending.length : currentCommittee.pending
          const nextErrors = body.status === 'not_found'
            ? Math.max(currentCommittee.errors, 1)
            : Array.isArray(body.errors) ? body.errors.length : currentCommittee.errors

          return {
            ...currentPayload,
            committee: Array.isArray(body.committeeAxes)
              ? {
                  ...currentPayload.committee,
                  axes: body.committeeAxes,
                }
              : currentPayload.committee,
            metadata: {
              ...currentPayload.metadata,
              llmCommittee: {
                ...currentCommittee,
                status: nextStatus,
                completed: typeof body.completed === 'number' ? body.completed : currentCommittee.completed,
                pending: nextPending,
                errors: nextErrors,
                softDeadlineMs: body.softDeadlineMs ?? currentCommittee.softDeadlineMs,
              },
            },
          }
        })

        if (body.status === 'partial') {
          timeoutId = setTimeout(poll, 2500)
        }
      } catch {
        if (!stopped) {
          timeoutId = setTimeout(poll, 5000)
        }
      }
    }

    timeoutId = setTimeout(poll, 1500)

    return () => {
      stopped = true
      if (timeoutId) {
        clearTimeout(timeoutId)
      }
    }
  }, [appendArrivedLoadingStageKeys, arrivedLoadingStages.targetKey, fetchState, markDeepScanLoadingSuccess, payload, snapshotKey, targetKey, updateActivePayload])

  // AI 트레이더 보유 현황 카드(위원 카드 앞) — 분석 결과와 무관한 원장 데이터라 마운트 즉시 받아 둔다.
  // 홈이 이미 받은 원장이 있으면(공유 캐시) 첫 페인트부터 그려서, 화면이 뜬 뒤에 가운데서 카드가
  // 벌어지며 아래 위원 카드들을 밀어 내리는 일이 없게 한다. 원장을 못 받으면 빈 배열로 두어 카드를 생략한다.
  const [traderPositions, setTraderPositions] = useState<TraderPositions[] | null>(() => readCachedTraderPositions())
  useEffect(() => {
    let cancelled = false
    void loadTraderPositions().then((next) => {
      if (!cancelled && next) {
        setTraderPositions(next)
      }
    })
    return () => {
      cancelled = true
    }
  }, [])
  // 마운트 때 원장을 이미 가지고 있었나(홈에서 넘어온 경우) — 그러면 카드는 첫 페인트부터 있으므로
  // 등장 안무 없이 그린다. 없었다가 도착한 카드만 펼침 안무로 들어온다.
  const [traderPositionsAtMount] = useState(traderPositions)
  const animateTraderHoldingCard = traderPositionsAtMount === null
  const traderHoldingSymbol = (target?.code ?? target?.ticker ?? '').trim().toUpperCase()
  const traderHoldingDetails = useMemo(
    () => (traderHoldingSymbol ? buildTraderHoldingDetailsBySymbol(traderPositions ?? []).get(traderHoldingSymbol) ?? [] : []),
    [traderHoldingSymbol, traderPositions],
  )

  const scrollContentToTop = () => {
    const container = document.querySelector<HTMLElement>("[data-slot='jaroo-shell-main']")
    container?.scrollTo({ top: 0, behavior: 'smooth' })
  }

  // 명시적 재분석 — 스냅샷 캐시를 무시하고 새 스캔(크레딧 사용)을 돈다
  const handleExplicitRefresh = useCallback(() => {
    if (requestStatus === 'loading') return
    if (haltVerdict === 'halted') return
    if (!window.confirm('다시 분석할까요? 딥스캔 크레딧이 사용돼요.')) return
    pendingRefreshRef.current = true
    setRefreshEpoch((epoch) => epoch + 1)
    startRequest()
  }, [haltVerdict, requestStatus, startRequest])

  const handleRetry = useCallback(() => {
    if (haltVerdict === 'halted') return
    setLoadingSequence(createDeepScanLoadingSequence(targetKey))
    setArrivedLoadingStages(createDeepScanLoadingStageArrival(targetKey))
    setDisplayedLoadingStages(createDeepScanLoadingStageArrival(targetKey))
    startRequest()
    scrollContentToTop()
  }, [haltVerdict, startRequest, targetKey])


  const missingTargetTitle = '분석할 종목이 없습니다'

  // 세션 복원 전(SSR·첫 클라이언트 렌더) — 중립 안내만. 빈 상태 판정은 하이드레이션 후.
  if (!requestSeed && !hydrationChecked) {
    return (
      <JarooShell
        title='DeepScan'
        subtitle='종목을 선택하면 세 팀이 바로 분석해요'
        backHref='/home'
        showBottomNav={false}
        frameClassName='w-full'
        mainClassName='space-y-3 bg-white px-3.5 pt-3.5 pb-6'
      >
        <section className='rounded-[12px] border-[0.5px] border-[#d7e8f7] bg-[linear-gradient(135deg,rgba(244,248,252,0.98),rgba(255,255,255,0.98))] p-3.5 shadow-[0_8px_20px_rgba(28,85,133,0.05)]'>
          <div className='flex items-start justify-between gap-3'>
            <div className='min-w-0'>
              <p className='flex items-center gap-1.5 text-[12px] font-extrabold text-[#185fa5]'>
                <span className='size-[5px] animate-pulse rounded-full bg-[#185fa5]' />
                준비 중
              </p>
              <h1 className='mt-1.5 text-[16px] font-extrabold leading-[1.3] tracking-[-0.01em] text-[#111]'>
                분석 대상을 확인하고 있어요
              </h1>
            </div>
            <div className='grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e6f1fb] text-[#185fa5]'>
              <LineChart className='size-[18px]' aria-hidden />
            </div>
          </div>
          <p className='mt-2 text-[13px] leading-[1.6] text-[#555]'>잠시만 기다려 주세요.</p>
        </section>
      </JarooShell>
    )
  }

  if (!requestSeed) {
    return (
      <JarooShell
        title='DeepScan'
        subtitle='종목을 선택하면 세 팀이 바로 분석해요'
        backHref='/home'
        showBottomNav={false}
        frameClassName='w-full'
        mainClassName='space-y-3 bg-white px-3.5 pt-3.5 pb-6'
      >
        {/* DeepScan 로딩/결과 화면(deepscan-loading-screen.module.css 의 --ds-* 토큰)과 같은 리포트 문법:
            12px 카드 + 0.5px 헤어라인 보더 + 15~16px/700~800 타이포 + 절제된 그림자. 영문 워드마크(START GUIDE·3 STEP) 제거. */}
        <section className='rounded-[12px] border-[0.5px] border-[#d7e8f7] bg-[linear-gradient(135deg,rgba(244,248,252,0.98),rgba(255,255,255,0.98))] p-3.5 shadow-[0_8px_20px_rgba(28,85,133,0.05)]'>
          <div className='flex items-start justify-between gap-3'>
            <div className='min-w-0'>
              <p className='flex items-center gap-1.5 text-[12px] font-extrabold text-[#185fa5]'>
                <span className='size-[5px] animate-pulse rounded-full bg-[#185fa5]' />
                대기 화면
              </p>
              <h1 className='mt-1.5 text-[16px] font-extrabold leading-[1.3] tracking-[-0.01em] text-[#111]'>
                {missingTargetTitle}
              </h1>
            </div>
            <div className='grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e6f1fb] text-[#185fa5]'>
              <LineChart className='size-[18px]' aria-hidden />
            </div>
          </div>

          <p className='mt-2 text-[13px] leading-[1.6] text-[#555]'>
            홈에서 분석할 대상을 선택하면 가격 위치, 핵심 근거, 세 팀 판단을 한 흐름으로 보여드려요.
          </p>

          <div className='mt-3 grid grid-cols-3 gap-2'>
            {[
              ['52주', '위치'],
              ['핵심', '근거'],
              ['세 팀', '판단'],
            ].map(([top, bottom]) => (
              <div key={top} className='rounded-[8px] border-[0.5px] border-[#eee] bg-white px-2 py-2'>
                <p className='text-[13px] font-bold leading-none text-[#111]'>{top}</p>
                <p className='mt-1 text-[10px] font-semibold text-[#aaa]'>{bottom}</p>
              </div>
            ))}
          </div>
        </section>

        <section className='rounded-[12px] border-[0.5px] border-[#eee] bg-white p-3.5'>
          <h2 className='text-[15px] font-bold tracking-[-0.01em] text-[#111]'>이렇게 시작하면 됩니다</h2>
          <div className='mt-1 divide-y divide-[#eee]'>
            {emptyDeepScanSteps.map((step, index) => {
              const Icon = step.icon

              return (
                <div key={step.label} className='flex items-start gap-2.5 py-2.5 first:pt-2 last:pb-0'>
                  <span className='grid size-7 shrink-0 place-items-center rounded-[8px] bg-[#e6f1fb] text-[#185fa5]'>
                    <Icon className='size-3.5' aria-hidden />
                  </span>
                  <div className='min-w-0'>
                    <p className='text-[13px] font-bold text-[#111]'>{step.label}</p>
                    <p className='mt-0.5 text-[11px] leading-[1.5] text-[#aaa]'>{step.body}</p>
                  </div>
                  <span className='ml-auto shrink-0 pt-0.5 text-[11px] font-bold text-[#aaa]'>{index + 1}</span>
                </div>
              )
            })}
          </div>
        </section>

        <Link
          href='/home'
          className='flex h-[46px] w-full items-center justify-center rounded-[14px] bg-[#185fa5] text-[14px] font-extrabold text-white transition hover:bg-[#0c447c]'
        >
          홈에서 종목 선택하기
        </Link>
      </JarooShell>
    )
  }

  const isCommitteeHydrating = fetchState === 'success' && payload?.metadata.llmCommittee?.status === 'partial'
  const rawResultsReady = isDeepScanInlineResultsReady({
    fetchState,
    hasPayload: Boolean(payload),
    isCommitteeHydrating,
  })
  const resultsReady = rawResultsReady
  const visibleStageCount = resultsReady ? 3 : loadingSequence.targetKey === targetKey ? loadingSequence.visibleStageCount : 1
  const arrivedStageKeys = displayedLoadingStages.targetKey === targetKey ? displayedLoadingStages.stageKeys : []
  const loadingFindingProgress = buildLoadingFindingProgress(payload)
  const loadingPerformanceComment = buildLoadingPerformanceComment(payload)
  const activeLoadingQuickQuote = loadingQuickQuote?.targetKey === targetKey ? loadingQuickQuote : null
  const activeLoadingBaseBriefingSnapshot = loadingBriefingSnapshot?.targetKey === targetKey ? loadingBriefingSnapshot : null
  const activeLoadingMarketSnapshot = loadingMarketSnapshot?.targetKey === targetKey ? loadingMarketSnapshot : null
  const activeLoadingBriefingSnapshot: TargetLoadingBriefingSnapshot | null = (() => {
    if (!activeLoadingBaseBriefingSnapshot && !activeLoadingMarketSnapshot) {
      return null
    }

    return {
      ...(activeLoadingBaseBriefingSnapshot ?? {}),
      targetKey: targetKey ?? activeLoadingBaseBriefingSnapshot?.targetKey ?? activeLoadingMarketSnapshot?.targetKey ?? '',
      market: {
        ...(activeLoadingBaseBriefingSnapshot?.market ?? {}),
        ...(activeLoadingMarketSnapshot?.market ?? {}),
      },
    }
  })()
  const loadingTradingVolume = activeLoadingBriefingSnapshot?.quote?.volume ?? activeLoadingQuickQuote?.tradingVolume ?? buildLoadingTradingVolume(payload)
  const loadingPayloadCurrentPrice = parseOcrNumber(payload?.strategy.currentPriceText ?? '')
  const loadingCurrentPrice = resolveDeepScanLoadingCurrentPrice({
    payloadCurrentPrice: loadingPayloadCurrentPrice,
    quickQuoteCurrentPrice: activeLoadingQuickQuote?.currentPrice,
    targetCurrentPrice: target?.currentPrice,
    briefingCurrentPrice: activeLoadingBriefingSnapshot?.quote?.currentPrice,
  })

  // 스냅샷 캐시 표식 + 가격 드리프트 프로브 — 무료 시세로 '재분석이 필요한 정도'를 감지한다
  const snapshotCacheInfo = payload?.metadata.deepScanCache ?? null
  const snapshotPriceBasis = extractSnapshotPriceBasis(payload)
  const snapshotPriceDriftPct =
    snapshotCacheInfo?.hit && snapshotPriceBasis != null && loadingCurrentPrice != null
      ? computePriceDriftPct(snapshotPriceBasis, loadingCurrentPrice)
      : null
  const loadingCurrentPriceCurrency = target?.currentPriceCurrency
    ?? normalizeQuoteCurrency(activeLoadingBriefingSnapshot?.quote?.currency ?? undefined)
    ?? activeLoadingQuickQuote?.currentPriceCurrency
    ?? (requestSeed.holding.market === 'US' ? 'USD' : undefined)
  // AI 트레이더 보유 수익률은 원화 평단과 같은 단위의 현재가로만 계산한다 — 미국 종목처럼 통화가 다르면 비교하지 않는다.
  const traderHoldingPriceKrw = loadingCurrentPriceCurrency === 'KRW' || loadingCurrentPriceCurrency === undefined
    ? loadingCurrentPrice ?? null
    : null
  const loadingQuickFacts = buildLoadingQuickFacts(payload, activeLoadingQuickQuote, activeLoadingBriefingSnapshot, requestSeed.holding.name, requestSeed.holding.market, requestSeed.holding.kind)
  // 크레딧 부족(402)은 오류가 아닌 별도 예외 화면으로 전체 교체한다(아래 early return).
  const isCreditShortage = fetchState === 'error' && errorCode === 'insufficient-credits'
  // 스냅샷 미스(cacheOnly 재열람) — 저장된 결과가 없다는 안내 화면으로 교체한다.
  const isSavedResultMissing = fetchState === 'error' && errorCode === 'snapshot-miss'
  const requestErrorNotice = {
    badge: '오류',
    title: 'DeepScan 데이터를 표시할 수 없어요',
    body: errorMessage ?? '분석 데이터 요청에 실패했습니다. 잠시 후 다시 시도해주세요.',
  }

  const identifier = [requestSeed.holding.ticker, requestSeed.holding.code]
    .filter((value, index, values): value is string => Boolean(value) && values.indexOf(value) === index)
    .join(' · ')

  // 스냅샷 출처 바 — 캐시 열람일 때 결과가 확정된 뒤 머리에 보인다(기존 그대로).
  const snapshotProvenanceBar = resultsReady && payload && snapshotCacheInfo?.hit ? (
    <SnapshotProvenanceBar
      scannedAt={snapshotCacheInfo.scannedAt}
      savedCredits={snapshotCacheInfo.savedCredits}
      driftPct={snapshotPriceDriftPct ?? null}
      onRefresh={handleExplicitRefresh}
    />
  ) : null
  // AI 트레이더 보유 현황 카드 — 위원 카드(세 팀) 바로 앞. 분석 결과와 무관한 원장 데이터라 로딩 중부터
  // 보이며, 보유한 트레이더가 있을 때만 렌더한다(없으면 자리도 차지하지 않는다).
  const traderHoldingCard = traderHoldingDetails.length > 0 ? (
    <DeepScanTraderHoldingCard holders={traderHoldingDetails} currentPriceKrw={traderHoldingPriceKrw} animateIn={animateTraderHoldingCard} />
  ) : null

  // 거래정지 종목 — 일반 딥스캔(세 팀 분석) 대신 공시 중심 거래정지 화면으로 대체한다.
  // 스캔 시작은 이미 위 게이트(haltVerdict !== 'active')에서 차단돼 크레딧이 쓰이지 않는다.
  if (haltVerdict === 'halted') {
    return (
      <div className='flex h-full w-full justify-center bg-white'>
        <DeepScanHaltScreen
          className='w-full overflow-hidden'
          name={requestSeed.holding.name}
          code={target?.code}
          identifier={identifier}
          market={requestSeed.holding.market}
          lastTradedPrice={loadingCurrentPrice ?? null}
          currency={loadingCurrentPriceCurrency}
          quantity={target?.quantity}
          averagePrice={target?.averagePrice}
          averagePriceCurrency={target?.averagePriceCurrency}
          fallbackProfitRatePct={target?.currentProfitRate ?? undefined}
          backHref='/home'
        />
      </div>
    )
  }

  // 크레딧 부족(402) — 로딩 스크린의 빨간 오류 카드 대신 친절한 안내 화면으로 교체한다.
  // 필요/잔여 수치는 서버 402 상세를 그대로 쓰고, 없으면 정책 기본값으로 설명한다.
  if (isCreditShortage) {
    return (
      <div className='flex h-full w-full justify-center bg-white'>
        <DeepScanCreditShortageScreen
          className='w-full overflow-hidden'
          name={requestSeed.holding.name}
          identifier={identifier}
          market={requestSeed.holding.market}
          cost={errorCredit?.cost ?? null}
          balance={errorCredit?.balance ?? null}
          backHref='/home'
        />
      </div>
    )
  }

  // 저장된 결과 없음(snapshot-miss) — 명시적 의도 없는 방문(재방문·기록 열람)에서
  // 스냅샷이 없을 때 과금 없이 종결한다(유료 실행 계약 §5-A/B). 재실행은 크레딧
  // 사용을 명시한 버튼 → 확인 절차(handleExplicitRefresh의 confirm) 뒤에만 일어난다.
  if (isSavedResultMissing) {
    return (
      <div className='flex h-full w-full justify-center bg-white'>
        <JarooShell
          title='DeepScan'
          subtitle='종목을 선택하면 세 팀이 바로 분석해요'
          backHref='/home'
          showBottomNav={false}
          frameClassName='w-full'
          mainClassName='space-y-3 bg-white px-3.5 pt-3.5 pb-6'
        >
          <section className='rounded-[12px] border-[0.5px] border-[#d7e8f7] bg-[linear-gradient(135deg,rgba(244,248,252,0.98),rgba(255,255,255,0.98))] p-3.5 shadow-[0_8px_20px_rgba(28,85,133,0.05)]'>
            <div className='flex items-start justify-between gap-3'>
              <div className='min-w-0'>
                <p className='flex items-center gap-1.5 text-[12px] font-extrabold text-[#185fa5]'>
                  <span className='size-[5px] rounded-full bg-[#185fa5]' aria-hidden />
                  저장된 결과 없음
                </p>
                <h1 className='mt-1.5 text-[16px] font-extrabold leading-[1.3] tracking-[-0.01em] text-[#111]'>
                  {requestSeed.holding.name}의 최신 분석 결과가 아직 없어요
                </h1>
              </div>
              <div className='grid size-9 shrink-0 place-items-center rounded-[10px] bg-[#e6f1fb] text-[#185fa5]'>
                <LineChart className='size-[18px]' aria-hidden />
              </div>
            </div>
            <p className='mt-2 text-[13px] leading-[1.6] text-[#555]'>
              페이지를 열기만 해서는 크레딧이 쓰이지 않아요. 새로 분석하면 딥스캔 크레딧 {DEEPSCAN_CREDIT_COST}이 사용돼요.
            </p>
          </section>

          <section className='rounded-[12px] border-[0.5px] border-[#eee] bg-white p-3.5'>
            <h2 className='text-[15px] font-bold tracking-[-0.01em] text-[#111]'>두 가지 방법이 있어요</h2>
            <div className='mt-1 divide-y divide-[#eee]'>
              <div className='flex items-start gap-2.5 py-2.5 first:pt-2'>
                <span className='grid size-7 shrink-0 place-items-center rounded-[8px] bg-[#e6f1fb] text-[12px] font-bold text-[#185fa5]'>1</span>
                <div className='min-w-0'>
                  <p className='text-[13px] font-bold text-[#111]'>새로 분석하기 · {DEEPSCAN_CREDIT_COST}크레딧 사용</p>
                  <p className='mt-0.5 text-[11px] leading-[1.5] text-[#aaa]'>세 팀 위원이 지금 시세 기준으로 다시 분석해요. 버튼을 누르면 한 번 더 확인해요.</p>
                </div>
              </div>
              <div className='flex items-start gap-2.5 py-2.5 last:pb-0'>
                <span className='grid size-7 shrink-0 place-items-center rounded-[8px] bg-[#f2f3f5] text-[12px] font-bold text-[#5A6473]'>2</span>
                <div className='min-w-0'>
                  <p className='text-[13px] font-bold text-[#111]'>홈에서 다른 종목 보기 · 무료</p>
                  <p className='mt-0.5 text-[11px] leading-[1.5] text-[#aaa]'>홈 종목카드에서 &#39;딥스캔 분석&#39;을 누르면 그 종목의 최신 결과를 바로 볼 수 있어요.</p>
                </div>
              </div>
            </div>
          </section>

          <button
            type='button'
            onClick={handleExplicitRefresh}
            className='flex h-[46px] w-full items-center justify-center rounded-[14px] bg-[#185fa5] text-[14px] font-extrabold text-white transition hover:bg-[#0c447c]'
          >
            다시 분석하기 ({DEEPSCAN_CREDIT_COST}크레딧 사용)
          </button>
          <Link
            href='/home'
            className='flex h-[46px] w-full items-center justify-center rounded-[14px] border border-[#D5D8DD] bg-white text-[14px] font-bold text-[#0F1419] transition hover:bg-[#F0F1F3]'
          >
            홈으로 돌아가기
          </Link>
        </JarooShell>
      </div>
    )
  }

  return (
    <div className='flex h-full w-full justify-center bg-white'>
      <DeepScanLoadingScreen
        className='w-full overflow-hidden'
        headerNotice={snapshotProvenanceBar}
        traderHolding={traderHoldingCard}
        name={requestSeed.holding.name}
        introMention={introMention}
        identifier={identifier}
        market={requestSeed.holding.market}
        instrumentKind={target?.kind}
        shares={target?.quantity}
        averagePrice={target?.averagePrice}
        averagePriceCurrency={target?.averagePriceCurrency}
        currentPrice={loadingCurrentPrice}
        currentPriceCurrency={loadingCurrentPriceCurrency}
        usdKrwRate={target?.usdKrwRate}
        tradingVolume={loadingTradingVolume}
        currentProfitRate={target?.currentProfitRate}
        snapshotProfitRate={target?.snapshotProfitRate}
        briefingSnapshot={activeLoadingBriefingSnapshot}
        payloadRecoveryForecast={payload?.recoveryForecast ?? null}
        findingProgress={loadingFindingProgress}
        committeeAxes={payload?.committee.axes}
        quickFacts={loadingQuickFacts}
        performanceComment={loadingPerformanceComment}
        visibleStageCount={visibleStageCount}
        arrivedStageKeys={arrivedStageKeys}
        resultsReady={resultsReady}
        snapshotCacheHit={snapshotCacheInfo?.hit === true}
        snapshotScannedAt={snapshotCacheInfo?.scannedAt}
        storedTeamSummaries={payload?.teamSummaries ?? null}
        persistTarget={payload?.input.instrument
          ? { code: payload.input.instrument.code ?? null, ticker: payload.input.instrument.ticker ?? null }
          : null}
        inlineResults={resultsReady && payload ? <DeepScanInlineResults
            payload={payload}
            requestSeed={requestSeed}
            target={target}
          /> : null}
        errorNotice={fetchState === 'error' ? requestErrorNotice : null}
        onRetry={handleRetry}
        backHref='/home'
      />
    </div>
  )
}
