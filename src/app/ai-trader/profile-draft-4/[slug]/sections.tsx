// 시안 4 "11인 사전"의 서버 프레젠테이션 조각 — 상태·이벤트 없음. 펼침은 ./expandable 참고.

import Link from 'next/link'
import type { ReactNode } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { PERSONA_AGENTS_INFO, type PersonaAgentInfo } from '@/lib/ai-trader/persona-agents.generated'
import type { HoldingView, NewsReaction, RivalView, RuleStat } from '@/lib/ai-trader/profile-types'
import { draftPath } from '@/lib/ai-trader/profile-draft-data'
import { formatTraderSignedPercent, getTraderHoldingTone } from '@/lib/ai-trader/trader-holdings'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

const INK = 'text-[#0F1419]'
const MUTED = 'text-[#6E7D91]'

/** 섹션 라벨 — ledger 페이지 소제목 톤(12px 볼드·트래킹). */
export function SectionTitle({ children }: { children: ReactNode }) {
  return <h3 className={cn('text-[12px] font-bold tracking-wide', MUTED)}>{children}</h3>
}

/** 부호 있는 수익률 — 플러스는 profit, 마이너스는 loss 색. null 은 '—'. */
export function SignedPct({ value, className }: { value: number | null; className?: string }) {
  if (value === null) return <span className={cn(MUTED, className)}>—</span>
  const tone = getTraderHoldingTone(value)
  return (
    <span
      className={cn(
        'tabular-nums',
        tone === 'gain' && 'text-[color:var(--jaroo-profit)]',
        tone === 'loss' && 'text-[color:var(--jaroo-loss)]',
        tone === 'neutral' && INK,
        className,
      )}
    >
      {formatTraderSignedPercent(value)}
    </span>
  )
}

/** 1. 캐릭터 헤더 — 이모지 96px(연회색 원형 바탕) · 별명 24px · 유형 Badge · 대사 큰 타이포 · tagline */
export function CharacterHeader({ agent }: { agent: PersonaAgentInfo }) {
  const quote = agent.quotes[0]
  return (
    <header className='flex flex-col gap-3'>
      <div className='flex items-center gap-4'>
        <div className='flex size-32 shrink-0 items-center justify-center rounded-full bg-[#F0F2F5]' aria-hidden='true'>
          <span className='text-[96px] leading-none'>{agent.emoji}</span>
        </div>
        <div className='min-w-0'>
          <h2 className={cn('text-[24px] font-bold leading-tight', INK)}>{agent.name}</h2>
          <Badge variant='secondary' className='mt-1.5'>
            {agent.type}
          </Badge>
        </div>
      </div>
      {quote ? (
        <p className={cn('text-[22px] font-semibold leading-[1.35]', INK)}>
          <span className='text-[#185FA5]'>“</span>
          {quote}
          <span className='text-[#185FA5]'>”</span>
        </p>
      ) : null}
      <p className={cn('line-clamp-2 text-[13px] leading-5', MUTED)}>{agent.tagline}</p>
    </header>
  )
}

/** 4. 같은 뉴스, 이 트레이더의 반응 — 가로 스냅 스크롤 카드(폭 80%) */
export type NewsCard = { news: NewsReaction; mine: NewsReaction['reactions'][number] }

export function NewsReactionCards({ items }: { items: NewsCard[] }) {
  if (items.length === 0) {
    return <p className={cn('text-[13px] leading-5', MUTED)}>아직 이 트레이더가 반응한 뉴스가 없어요</p>
  }
  return (
    <div
      role='region'
      aria-label='뉴스 반응'
      tabIndex={0}
      className='-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto scroll-px-4 px-4 [scrollbar-width:none]'
    >
      {items.map(({ news, mine }) => (
        <article
          key={news.id}
          className='w-[80%] shrink-0 snap-start rounded-[16px] border border-[#E8EAEE] bg-white p-4'
        >
          <h4 className={cn('line-clamp-2 text-[14px] font-semibold leading-[1.45]', INK)}>{news.headline}</h4>
          <p className={cn('mt-1.5 text-[11px] font-medium', MUTED)}>{news.source}</p>
          <div className='my-3 h-px bg-[#EFF1F4]' aria-hidden='true' />
          <p className={cn('flex items-start gap-2 text-[16px] leading-[1.5]', INK)}>
            <span className='shrink-0 text-[20px] leading-none' aria-hidden='true'>
              {mine.emoji}
            </span>
            <span>{mine.text}</span>
          </p>
        </article>
      ))}
    </div>
  )
}

/** 5. 라이벌 구도 카드 — 두 이모지·이름, 가운데 VS, 설명, 양쪽 수익률. 상대 쪽이 링크. */
export function RivalCard({
  me,
  meReturn,
  rival,
  description,
}: {
  me: PersonaAgentInfo
  meReturn: number | null
  rival: RivalView
  description: string
}) {
  const [left, right] = description.split(' vs ')
  return (
    <div className='rounded-[16px] border border-[#E8EAEE] bg-white p-4'>
      <div className='grid grid-cols-[1fr_auto_1fr] items-center gap-2'>
        <div className='flex flex-col items-center gap-1'>
          <span className='text-[40px] leading-none' aria-hidden='true'>
            {me.emoji}
          </span>
          <span className={cn('text-[14px] font-bold', INK)}>{me.name}</span>
          <SignedPct value={meReturn} className='text-[15px] font-bold' />
        </div>
        <span className='text-[11px] font-black tracking-wider text-[#185FA5]'>
          VS
        </span>
        <Link
          href={draftPath(4, rival.slug)}
          aria-label={`${rival.name} 프로필 보기`}
          className='flex flex-col items-center gap-1 rounded-[12px] px-2 py-1 transition hover:bg-[#F7F9FC] active:bg-[#EFF1F4]'
        >
          <span className='text-[40px] leading-none' aria-hidden='true'>
            {rival.emoji}
          </span>
          <span className={cn('inline-flex items-center gap-0.5 text-[14px] font-bold', INK)}>
            {rival.name}
            <ChevronRight className='size-3.5 text-[#185FA5]' aria-hidden='true' />
          </span>
          <SignedPct value={rival.totalReturnPct} className='text-[15px] font-bold' />
        </Link>
      </div>
      <p className={cn('mt-3 text-center text-[12px] leading-5', MUTED)}>
        {right ? (
          <>
            {left}
            <span className='mx-1 font-semibold text-[#185FA5]'>vs</span>
            {right}
          </>
        ) : (
          description
        )}
      </p>
    </div>
  )
}

function formatDays(days: number): string {
  return `${Number.isInteger(days) ? days : days.toFixed(1)}일`
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className='rounded-[12px] bg-[#F7F9FC] px-2 py-3 text-center'>
      <div className={cn('text-[11px] font-medium', MUTED)}>{label}</div>
      <div className='mt-1'>{children}</div>
    </div>
  )
}

/** 6-1. 성적 3타일 — 수익률 · 승/패 · 평균 보유일 */
export function SummaryTiles({
  totalReturnPct,
  wins,
  losses,
  avgHoldTradingDays,
}: {
  totalReturnPct: number | null
  wins: number
  losses: number
  avgHoldTradingDays: number | null
}) {
  return (
    <div className='grid grid-cols-3 gap-2'>
      <Tile label='수익률'>
        <SignedPct value={totalReturnPct} className='text-[18px] font-bold' />
      </Tile>
      <Tile label='승/패'>
        <span className={cn('text-[18px] font-bold tabular-nums', INK)}>
          {wins}승 {losses}패
        </span>
      </Tile>
      <Tile label='평균 보유일'>
        {avgHoldTradingDays === null ? (
          <span className={cn('text-[18px] font-bold', MUTED)}>—</span>
        ) : (
          <span className={cn('text-[18px] font-bold tabular-nums', INK)}>{formatDays(avgHoldTradingDays)}</span>
        )}
      </Tile>
    </div>
  )
}

/** 6-2. reportCard.rules 요약 행 — 라벨 · "N/M 지킴" */
export function RuleKeepRows({ rules }: { rules: RuleStat[] }) {
  if (rules.length === 0) {
    return <p className={cn('mt-3 text-[13px] leading-5', MUTED)}>아직 규칙이 발동한 매매가 없어요</p>
  }
  return (
    <div className='mt-3'>
      <p className={cn('text-[11px] font-semibold', MUTED)}>규칙 지킴</p>
      <ul>
        {rules.map((rule) => (
          <li
            key={rule.id}
            className='flex items-center justify-between gap-3 border-b border-[#EFF1F4] py-2 last:border-b-0'
          >
            <span className='min-w-0 truncate text-[13px] text-[#374151]'>{rule.label}</span>
            {rule.fired > 0 ? (
              <span className={cn('shrink-0 text-[13px] font-semibold tabular-nums', INK)}>
                {rule.kept}/{rule.fired} 지킴
              </span>
            ) : (
              <span className={cn('shrink-0 text-[13px] font-semibold', MUTED)}>—</span>
            )}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** 7. 지금 들고 있는 종목 — 가로 스크롤 칩(종목명 · 손익%), 최대 8개 */
export function HoldingsStrip({ holdings }: { holdings: HoldingView[] }) {
  if (holdings.length === 0) {
    return <p className={cn('text-[13px] leading-5', MUTED)}>지금은 현금만 들고 있어요</p>
  }
  return (
    <div
      role='region'
      aria-label='보유 종목'
      tabIndex={0}
      className='-mx-4 flex gap-2 overflow-x-auto scroll-px-4 px-4 [scrollbar-width:none]'
    >
      {holdings.slice(0, 8).map((holding) => (
        <span
          key={holding.symbol}
          className='flex shrink-0 items-center gap-1.5 rounded-full border border-[#E8EAEE] bg-white px-3 py-1.5'
        >
          <span className={cn('text-[13px] font-semibold', INK)}>{holding.name}</span>
          <SignedPct value={holding.pnlPct} className='text-[13px] font-semibold' />
        </span>
      ))}
    </div>
  )
}

/** 8. 이전 / 다음 캐릭터 — PERSONA_AGENTS_INFO 순서로 순환하는 큰 버튼 2개 */
export function PrevNextCharacters({ slug }: { slug: string }) {
  const agents = PERSONA_AGENTS_INFO
  const index = agents.findIndex((a) => a.slug === slug)
  if (index < 0 || agents.length < 2) return null
  const prev = agents[(index - 1 + agents.length) % agents.length]
  const next = agents[(index + 1) % agents.length]
  return (
    <nav aria-label='이전/다음 캐릭터' className='grid grid-cols-2 gap-2'>
      <CharacterLink agent={prev} label='이전' icon='left' />
      <CharacterLink agent={next} label='다음' icon='right' />
    </nav>
  )
}

function CharacterLink({ agent, label, icon }: { agent: PersonaAgentInfo; label: string; icon: 'left' | 'right' }) {
  const chevron =
    icon === 'left' ? (
      <ChevronLeft className='size-4 shrink-0 text-[#6E7D91]' aria-hidden='true' />
    ) : (
      <ChevronRight className='size-4 shrink-0 text-[#6E7D91]' aria-hidden='true' />
    )
  return (
    <Link
      href={draftPath(4, agent.slug)}
      aria-label={`${label} 캐릭터: ${agent.name}`}
      className='flex flex-col items-center gap-1 rounded-[14px] border border-[#E8EAEE] bg-white px-3 py-3 transition hover:bg-[#F7F9FC] active:bg-[#EFF1F4]'
    >
      <span className={cn('text-[11px] font-semibold', MUTED)}>{label}</span>
      <span className={cn('flex items-center gap-1 text-[15px] font-bold', INK)}>
        {icon === 'left' ? chevron : null}
        <span className='text-[20px] leading-none' aria-hidden='true'>
          {agent.emoji}
        </span>
        {agent.name}
        {icon === 'right' ? chevron : null}
      </span>
    </Link>
  )
}
