// 시안 3 · 선수 기록카드 — 서버 섹션 모음(히어로~라이벌). 토글이 필요한 일지만 timeline-log.tsx(클라이언트)로 뗐다.
// 모든 숫자·문구는 profile 에서만 가져온다. null 가능 수치는 '—', 빈 배열은 짧은 빈 상태 문구.
import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronRight, Clock, Gauge, HeartCrack, Radar, ShieldCheck, Trophy, type LucideIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { DRAFT_RIVAL_PAIRS, draftPath } from '@/lib/ai-trader/profile-draft-data'
import type { DeepscanMoment, RuleStat, Trade, TraderProfile } from '@/lib/ai-trader/profile-types'
import { formatTraderSignedKrw } from '@/lib/ai-trader/trader-holdings'
import { clampPct, days, pct, shortDate, signedPct, toneClass } from './format'

// ---------------------------------------------------------------- 공통

function Card({ title, caption, children, className }: { title: string; caption?: string | null; children: ReactNode; className?: string }) {
  return (
    <section className={cn('overflow-hidden rounded-2xl border border-[#E8EAEE] bg-white', className)}>
      <div className="flex items-baseline justify-between gap-3 px-4 pt-3">
        <h2 className="text-[13px] font-bold tracking-tight text-[#0F1419]">{title}</h2>
        {caption ? <span className="shrink-0 text-[11px] font-medium text-[#6E7D91]">{caption}</span> : null}
      </div>
      {children}
    </section>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-4 pb-3.5 pt-2 text-[12px] leading-5 text-[#6E7D91]">{children}</p>
}

// ---------------------------------------------------------------- 1. 히어로

export function Hero({ profile, rank, of }: { profile: TraderProfile; rank: number | null; of: number }) {
  const { agent } = profile
  const quote = agent.quotes[0] ?? agent.tagline
  return (
    <section className="rounded-2xl border border-[#E8EAEE] bg-white px-4 pb-2.5 pt-3">
      <div className="flex items-center gap-3.5">
        <div aria-hidden className="flex size-[76px] shrink-0 items-center justify-center rounded-2xl bg-[#F7F9FC] text-[72px] leading-none">
          {agent.emoji}
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="text-[24px] font-bold leading-[1.15] tracking-tight text-[#0F1419]">{agent.name}</h1>
            <Badge variant="outline" className="h-[22px] border-[#D5D8DD] px-2 text-[11px] font-semibold text-[#185FA5]">
              {agent.type}
            </Badge>
          </div>
          <p className="mt-1 text-[12px] font-semibold text-[#185FA5]">
            시즌 1 · {of}명 중 {rank === null ? '—' : `${rank}위`}
          </p>
        </div>
      </div>
      <p className="mt-2.5 border-t border-[#EFF1F4] pt-2.5 text-[13px] leading-5 text-[#5A6473]">
        <span className="font-bold text-[#185FA5]">“</span>
        {quote}
        <span className="font-bold text-[#185FA5]">”</span>
      </p>
    </section>
  )
}

// ---------------------------------------------------------------- 2. 핵심 3타일

export function StatTiles({ profile }: { profile: TraderProfile }) {
  const { performance, record } = profile
  const ret = performance.totalReturnPct
  return (
    <div className="grid grid-cols-3 gap-2">
      <Tile
        label="수익률"
        value={ret === null ? '—' : signedPct(ret)}
        valueClass={toneClass(ret)}
        sub={ret === null ? '기록 없음' : `실현 ${formatTraderSignedKrw(performance.realizedPnlKrw)}`}
      />
      <Tile
        label="매도 승/패"
        value={`${record.wins}승 ${record.losses}패`}
        sub={record.winRate === null ? '기록 없음' : `승률 ${Math.round(record.winRate)}%`}
      />
      <Tile label="평균 보유일" value={days(record.avgHoldTradingDays)} sub={`매도 ${record.sells}건`} />
    </div>
  )
}

function Tile({ label, value, valueClass, sub }: { label: string; value: string; valueClass?: string; sub: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-[#E8EAEE] bg-white px-3 pb-2.5 pt-2.5">
      <div className="text-[11px] font-medium text-[#6E7D91]">{label}</div>
      <div className={cn('mt-1 truncate text-[18px] font-bold leading-6 tracking-tight tabular-nums text-[#0F1419]', valueClass)}>{value}</div>
      <div className="mt-0.5 truncate text-[11px] text-[#6E7D91]">{sub}</div>
    </div>
  )
}

// ---------------------------------------------------------------- 3. 성격 성적표(주인공)

export function ReportCard({ profile }: { profile: TraderProfile }) {
  const { rules } = profile.reportCard
  return (
    <Card title="성격 성적표" caption="선언 대비 지킨 비율">
      {rules.length === 0 ? (
        <Empty>아직 채점할 순간이 없었어요</Empty>
      ) : (
        <ul className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-3.5 pt-3 [scrollbar-width:none]">
          {rules.map((rule) => (
            <RuleCell key={rule.id} rule={rule} />
          ))}
        </ul>
      )}
    </Card>
  )
}

/** 규칙 한 칸 — 라벨 / 세로 바(8×72, 채움=keepPct, 점선=선언) / 지킴 수 / 선언 */
function RuleCell({ rule }: { rule: RuleStat }) {
  const { label, fired, kept, keepPct, declaredKeepPct } = rule
  const fill = keepPct === null ? 0 : clampPct(keepPct)
  const noMoment = fired === 0
  return (
    <li
      className="flex min-w-[80px] flex-1 basis-0 flex-col items-center text-center"
      title={`${label} — ${kept}/${fired} 지킴 · 선언 ${pct(declaredKeepPct)}`}
    >
      <div className="line-clamp-2 min-h-[32px] text-[12px] font-semibold leading-4 text-[#0F1419]">{label}</div>

      <div
        className="relative mt-1.5 flex h-[72px] w-8 items-end justify-center"
        role="img"
        aria-label={`${label}: ${noMoment ? '아직 그 순간이 없었어요' : `${fired}번 중 ${kept}번 지킴`}, 선언 ${pct(declaredKeepPct)}`}
      >
        <div className="relative h-full w-2 overflow-hidden rounded-full bg-[#EFF1F4]">
          <div className="absolute inset-x-0 bottom-0 rounded-full bg-[#185FA5]" style={{ height: fill > 0 ? `${Math.max(fill, 4)}%` : 0 }} />
        </div>
        {declaredKeepPct !== null ? (
          <div
            className="absolute left-1/2 w-5 -translate-x-1/2 border-t-2 border-dashed border-[#0F1419]"
            style={{ bottom: `calc(${clampPct(declaredKeepPct)}% - 1px)` }}
          />
        ) : null}
      </div>

      <div className="mt-1.5 flex min-h-[40px] items-center justify-center px-0.5 text-[14px] font-bold leading-5 tabular-nums text-[#0F1419]">
        {noMoment ? <span className="text-[11px] font-medium leading-4 text-[#6E7D91]">아직 그 순간이 없었어요</span> : (
          <>
            {kept}/{fired}
            <span className="text-[11px] font-medium text-[#6E7D91]"> 지킴</span>
          </>
        )}
      </div>
      <div className="text-[11px] font-medium leading-4 text-[#6E7D91]">선언 {pct(declaredKeepPct)}</div>
    </li>
  )
}

// ---------------------------------------------------------------- 4. 본전 근처 분할 바

export function BreakevenBar({ profile }: { profile: TraderProfile }) {
  const { arrivals, exited, stayed, declaredExitPct } = profile.reportCard.breakeven
  const total = exited + stayed
  const exitedPct = total > 0 ? (exited / total) * 100 : 0
  return (
    <Card title="본전 근처" caption={arrivals > 0 ? `도달 ${arrivals}회` : null}>
      {total === 0 ? (
        <Empty>{arrivals === 0 ? '본전 근처에 온 적이 없어요' : '팔려고 했지만 체결이 안 됐어요'}</Empty>
      ) : (
        <div className="px-4 pb-3.5 pt-3">
          <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-[#D5D8DD]" role="img" aria-label={`팔았어요 ${exited}, 들고 갔어요 ${stayed}`}>
            <div className="h-full bg-[#185FA5]" style={{ width: `${exitedPct}%` }} />
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] font-medium text-[#5A6473]">
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-[#185FA5]" />
              팔았어요 <b className="font-bold tabular-nums text-[#0F1419]">{exited}</b>
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden className="size-2 rounded-full bg-[#D5D8DD]" />
              들고 갔어요 <b className="font-bold tabular-nums text-[#0F1419]">{stayed}</b>
            </span>
            <span>
              선언 <b className="font-bold tabular-nums text-[#0F1419]">{pct(declaredExitPct)}</b>
            </span>
          </div>
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- 5. 물타기 행

export function AvgDownRow({ profile }: { profile: TraderProfile }) {
  const { count, declaredMax, overshoots } = profile.reportCard.avgDown
  const trigger = profile.agent.ruleParams.avgDownTriggerPct
  const declared = declaredMax !== null
  const ratio = declared ? Math.min(count / Math.max(declaredMax, 1), 1) * 100 : 0
  return (
    <Card title="물타기" caption={trigger !== null ? `${trigger}%에 발동` : null}>
      {trigger === null && count === 0 ? (
        <Empty>물타기는 안 하기로 했어요</Empty>
      ) : (
        <div className="px-4 pb-3.5 pt-3">
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#EFF1F4]" role="img" aria-label={`물타기 ${count}회${declared ? `, 한도 ${declaredMax}회` : ''}`}>
            {/* count 는 포지션 전체 합계라 한도와 1:1 이 아니다 — 색으로 판단하지 않고 '한도 초과 N회' 텍스트에만 색을 준다. */}
            <div className="h-full bg-[#185FA5]" style={{ width: `${ratio}%` }} />
          </div>
          <div className="mt-2 flex items-center justify-between text-[12px] font-medium text-[#5A6473]">
            <span>
              <b className="font-bold tabular-nums text-[#0F1419]">{count}회</b>
              {declared ? ` / 한도 ${declaredMax}회` : ' · 한도 없음'}
            </span>
            <span className={overshoots > 0 ? 'text-[color:var(--jaroo-loss)]' : 'text-[#6E7D91]'}>
              한도 초과 <b className="font-bold tabular-nums">{overshoots}회</b>
            </span>
          </div>
        </div>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- 6. 딥스크린 행

const TIER_LABEL: Record<NonNullable<DeepscanMoment['tier']>, string> = { often: '자주', sometimes: '가때로', rare: '거의 안 씀' }

export function DeepscanRow({ profile }: { profile: TraderProfile }) {
  const { deepscan } = profile.reportCard
  const { tier, uses, uses30d, moments } = deepscan
  const recent = moments.slice(0, 3)
  return (
    <Card title="딥스크린" caption={TIER_LABEL[tier]}>
      <div className="px-4 pb-3.5 pt-2">
        <p className="text-[11px] leading-4 text-[#6E7D91]">{profile.agent.deepscanMoment}</p>
        <p className="mt-1.5 text-[12px] font-medium text-[#5A6473]">
          사용 <b className="font-bold tabular-nums text-[#0F1419]">{uses}회</b> · 30일 <b className="font-bold tabular-nums text-[#0F1419]">{uses30d}회</b>
        </p>
        {recent.length === 0 ? (
          <p className="mt-1.5 text-[12px] text-[#6E7D91]">아직 한 번도 안 켰어요</p>
        ) : (
          <ul className="mt-1.5 space-y-1">
            {recent.map((m) => (
              <li key={`${m.at}-${m.symbol}`} className="flex items-center gap-2 text-[12px] leading-5">
                <span className="shrink-0 tabular-nums text-[#6E7D91]">{shortDate(m.date)}</span>
                <span className="min-w-0 flex-1 truncate font-medium text-[#0F1419]">{m.name}</span>
                <span className="shrink-0 tabular-nums text-[#5A6473]">
                  {m.jongsu ? `존버 D-day ${shortDate(m.jongsu.deadlineDate)}` : `히어로 ${m.heroScore === null ? '—' : m.heroScore}`}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- 7. 어워즈 — 데이터에서 유도, 조건 미충족은 숨김

type AwardSpec = { key: string; icon: LucideIcon; title: string; detail: string; detailClass?: string }

function buildAwards(profile: TraderProfile): AwardSpec[] {
  const { record, trades, reportCard } = profile
  const out: AwardSpec[] = []
  if (record.biggestWin) {
    out.push({
      key: 'best-win',
      icon: Trophy,
      title: '최고의 매도',
      detail: `${record.biggestWin.name} ${signedPct(record.biggestWin.realizedPnlPct)}`,
      detailClass: 'text-[color:var(--jaroo-profit)]',
    })
  }
  if (record.biggestLoss) {
    out.push({
      key: 'worst-loss',
      icon: HeartCrack,
      title: '가장 아팠던 매도',
      detail: `${record.biggestLoss.name} ${signedPct(record.biggestLoss.realizedPnlPct)}`,
      detailClass: 'text-[color:var(--jaroo-loss)]',
    })
  }
  const longest = trades.reduce<Trade | null>(
    (best, t) => (t.holdTradingDays !== null && (best === null || (best.holdTradingDays ?? -1) < t.holdTradingDays) ? t : best),
    null,
  )
  if (longest) {
    out.push({ key: 'longest-hold', icon: Clock, title: '가장 오래 버틴 종목', detail: `${longest.name} ${days(longest.holdTradingDays)}` })
  }
  if (reportCard.deepscan.uses >= 6) {
    out.push({ key: 'deepscan-king', icon: Radar, title: '딥스크린 사용왕', detail: `${reportCard.deepscan.uses}회 열어봤어요` })
  }
  const { avgDown } = reportCard
  if (avgDown.declaredMax !== null && avgDown.count > 0 && avgDown.overshoots === 0) {
    out.push({ key: 'avgdown-limit', icon: Gauge, title: '물타기 한도 준수', detail: `${avgDown.count}회, 한도 안에서` })
  }
  if (record.sells > 0 && record.forcedLiquidations === 0) {
    out.push({ key: 'no-meltdown', icon: ShieldCheck, title: '멘탈 붕괴 0회', detail: '강제 전량 정리 없음' })
  }
  return out
}

export function Awards({ profile }: { profile: TraderProfile }) {
  const awards = buildAwards(profile)
  if (awards.length === 0) return null
  return (
    <Card title="어워즈" caption={`${awards.length}개`}>
      <ul className="grid grid-cols-2 gap-2 px-4 pb-4 pt-3">
        {awards.map((a) => {
          const Icon = a.icon
          return (
            <li key={a.key} className="flex items-start gap-2 rounded-xl bg-[#F7F9FC] px-3 py-2.5">
              <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0 text-[#185FA5]', a.detailClass)} />
              <div className="min-w-0">
                <div className="text-[11px] font-medium text-[#6E7D91]">{a.title}</div>
                <div className={cn('mt-0.5 text-[12px] font-bold leading-4 text-[#0F1419]', a.detailClass)}>{a.detail}</div>
              </div>
            </li>
          )
        })}
      </ul>
    </Card>
  )
}

// ---------------------------------------------------------------- 8. LAST 5 TRADES

/** fact.rule 태그('stop:kept') 앞부분 → 짧은 사유. 모르는 태그면 숨긴다. */
const FORCED_LABEL: Record<string, string> = {
  stop: '손절',
  forcedLiquidation: '멘탈 붕괴',
  timeStop: '기한',
  takeProfit: '익절',
  thesisBroken: '이유 소멸',
  breakeven: '본전',
  jongsuDeadline: '존버 D-day',
  dividendCut: '배당 삭감',
  badDisclosure: '악재 공시',
}

export function LastTrades({ profile }: { profile: TraderProfile }) {
  const sells = [...profile.trades]
    .filter((t) => t.side === 'sell')
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 5)
  return (
    <Card title="LAST 5 TRADES" caption="최근 매도">
      {sells.length === 0 ? (
        <Empty>아직 매도가 없어요</Empty>
      ) : (
        <ul className="grid grid-cols-2 gap-2 px-4 pb-4 pt-3">
          {sells.map((t) => (
            <TradeCard key={t.logId} trade={t} />
          ))}
        </ul>
      )}
    </Card>
  )
}

function TradeCard({ trade }: { trade: Trade }) {
  const tone = toneClass(trade.realizedPnlKrw)
  const tag = trade.forcedBy ? FORCED_LABEL[trade.forcedBy.split(':')[0]] : undefined
  return (
    <li className="min-w-0 rounded-xl border border-[#EFF1F4] px-3 py-2.5">
      <div className="flex items-center justify-between gap-2 text-[11px] text-[#6E7D91]">
        <span className="tabular-nums">{shortDate(trade.date)}</span>
        {tag ? <span className="rounded-md bg-[#F1F3F5] px-1.5 py-px text-[10px] font-semibold text-[#5A6473]">{tag}</span> : null}
      </div>
      <div className="mt-1 truncate text-[13px] font-semibold text-[#0F1419]">{trade.name}</div>
      <div className={cn('mt-1 text-[14px] font-bold tabular-nums', tone)}>
        {trade.realizedPnlKrw === null ? '—' : formatTraderSignedKrw(trade.realizedPnlKrw)}
      </div>
      <div className={cn('text-[11px] font-medium tabular-nums', tone)}>
        {signedPct(trade.realizedPnlPct)} · {days(trade.holdTradingDays)}
      </div>
    </li>
  )
}

// ---------------------------------------------------------------- 10. 라이벌

export function Rivals({ profile }: { profile: TraderProfile }) {
  const { rivals, agent, performance } = profile
  const mine = performance.totalReturnPct
  return (
    <Card title="라이벌" caption="같은 시즌, 다른 방식">
      {rivals.length === 0 ? (
        <Empty>아직 상대가 없어요</Empty>
      ) : (
        <ul className="divide-y divide-[#EFF1F4]">
          {rivals.map((r) => {
            const pair = DRAFT_RIVAL_PAIRS.find(([a, b]) => (a === agent.slug && b === r.slug) || (a === r.slug && b === agent.slug))?.[2]
            return (
              <li key={r.slug}>
                <Link href={draftPath(3, r.slug)} className="flex items-center gap-3 px-4 py-3 transition-colors active:bg-[#F7F9FC]">
                  <span aria-hidden className="text-[28px] leading-none">{r.emoji}</span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-semibold text-[#0F1419]">
                      {r.name}
                      <span className="ml-1.5 text-[11px] font-medium text-[#6E7D91]">{r.type}</span>
                    </div>
                    <div className="line-clamp-2 text-[11px] leading-4 text-[#6E7D91]">{pair ?? r.tagline}</div>
                  </div>
                  <div className="shrink-0 text-right text-[12px] font-semibold leading-4 tabular-nums">
                    <div>
                      <span className="font-medium text-[#6E7D91]">나 </span>
                      <span className={toneClass(mine)}>{signedPct(mine)}</span>
                    </div>
                    <div>
                      <span className="font-medium text-[#6E7D91]">{r.name} </span>
                      <span className={toneClass(r.totalReturnPct)}>{signedPct(r.totalReturnPct)}</span>
                    </div>
                  </div>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-[#6E7D91]" />
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

// ---------------------------------------------------------------- 11. 하단 한 줄

export function Disclaimer() {
  return <p className="px-4 pb-1 text-center text-[11px] leading-4 text-[#6E7D91]">모의투자 기록이며 실제 투자 권유가 아닙니다.</p>
}
