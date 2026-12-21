// 시안 1 "트레이더 인스타"의 서버 프레젠테이션 조각 — 상태·이벤트 없음.
// 탭·펼침이 필요한 부분만 ./tabs · ./feed · ./highlights (클라이언트)로 분리했다.

import Link from 'next/link'
import { ChevronRight, Pin } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import type { RivalView } from '@/lib/ai-trader/profile-types'
import { EmptyNote, INK, JudgmentRow, MUTED, SectionTitle, SignedPct, SUBTLE, toneOf } from './tags'
import type { LogDay } from './types'

// ───────────────────────────── 1. 아이덴티티 헤더

/** 이모지 아바타 56px(연회색 원) · 별명 20px · 유형 Badge · 대표 말투 인용 · "11/24 시작 · 판단 N건" */
export function IdentityHeader({
  name,
  emoji,
  type,
  quote,
  meta,
}: {
  name: string
  emoji: string
  type: string
  quote: string | null
  meta: string
}) {
  return (
    <header className="flex flex-col gap-2.5">
      <div className="flex items-center gap-3.5">
        <div
          aria-hidden="true"
          className="flex size-14 shrink-0 items-center justify-center rounded-full bg-[#F0F2F5]"
        >
          <span className="text-[30px] leading-none">{emoji}</span>
        </div>
        <div className="flex min-w-0 flex-col items-start gap-1">
          {/* 페이지의 유일한 h1 — 프로필(merged)·시안 1 모두 이 헤더 하나만 쓴다 */}
          <h1 className={cn('truncate text-[20px] font-bold leading-tight', INK)}>{name}</h1>
          <Badge variant="secondary" className="text-[11px] font-semibold">
            {type}
          </Badge>
        </div>
      </div>
      {quote ? (
        <p className={cn('text-[17px] font-semibold leading-[1.45]', INK)}>
          <span className="text-[#185FA5]">“</span>
          {quote}
          <span className="text-[#185FA5]">”</span>
        </p>
      ) : null}
      <p className={cn('text-[12px] leading-4', MUTED)}>{meta}</p>
    </header>
  )
}

// ───────────────────────────── 2. 고정 "오늘의 한마디"

export function PinnedTodayWord({ label, text }: { label: string; text: string }) {
  return (
    <section className="rounded-[16px] border border-[#EFF1F4] bg-[#F7F9FC] px-4 py-3.5">
      <h3 className="flex items-center gap-1.5 text-[12px] font-bold tracking-wide text-[#185FA5]">
        <Pin aria-hidden="true" className="size-3.5" />
        {label}
      </h3>
      <p className={cn('mt-1.5 text-[15px] font-medium leading-[1.6]', INK)}>{text}</p>
    </section>
  )
}

// ───────────────────────────── 3. 수치 3타일

/** 총자산 · 누적 수익률(가장 크게, 색) · 매도 승/패 — 인스타 프로필의 게시물/팔로워 줄 */
export function StatTiles({
  equity,
  returnPct,
  wins,
  losses,
}: {
  equity: string
  returnPct: number | null
  wins: number
  losses: number
}) {
  return (
    <section className="grid grid-cols-[1.3fr_1fr_0.95fr] divide-x divide-[#EFF1F4] rounded-[16px] border border-[#E8EAEE] bg-white">
      <div className="flex flex-col gap-1 px-3.5 py-3">
        <span className={cn('text-[16px] font-bold leading-tight tracking-tight tabular-nums', INK)}>{equity}</span>
        <span className="text-[11px] font-medium text-[#6E7D91]">총자산</span>
      </div>
      <div className="flex flex-col gap-1 px-3 py-3">
        <SignedPct value={returnPct} className="text-[26px] font-bold leading-none tracking-tight" />
        <span className="text-[11px] font-medium text-[#6E7D91]">누적 수익률</span>
      </div>
      <div className="flex flex-col gap-1 px-3 py-3">
        <span className={cn('text-[16px] font-bold leading-tight tracking-tight tabular-nums', INK)}>
          {wins}승 {losses}패
        </span>
        <span className="text-[11px] font-medium text-[#6E7D91]">매도 승/패</span>
      </div>
    </section>
  )
}

// ───────────────────────────── 5-성적표 패널

export type RuleRow = {
  id: string
  label: string
  keepPct: number | null
  declaredKeepPct: number | null
  stat: string
}
export type RecordLine = { label: string; value: string; note: string | null }

export function ReportCardPanel({ rules, lines }: { rules: RuleRow[]; lines: RecordLine[] }) {
  return (
    <div className="space-y-3">
      {rules.length === 0 ? (
        <EmptyNote>아직 기록이 없어요</EmptyNote>
      ) : (
        <section className="space-y-4 rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3.5">
          {rules.map((rule) => (
            <div key={rule.id} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className={cn('text-[13px] font-semibold', INK)}>{rule.label}</span>
                <SignedPct value={rule.keepPct} className="text-[15px] font-bold" />
              </div>
              <RuleBar keepPct={rule.keepPct} declaredPct={rule.declaredKeepPct} />
              <p className="text-[11px] leading-4 text-[#6E7D91]">{rule.stat}</p>
            </div>
          ))}
        </section>
      )}

      {lines.length > 0 ? (
        <section className="divide-y divide-[#EFF1F4] rounded-[16px] border border-[#E8EAEE] bg-white">
          {lines.map((line) => (
            <div key={line.label} className="flex items-baseline justify-between gap-3 px-4 py-3">
              <span className={cn('shrink-0 text-[13px] font-semibold', INK)}>{line.label}</span>
              <span className="text-right text-[13px] tabular-nums text-[#0F1419]">
                {line.value}
                {line.note ? <span className="ml-1 text-[12px] text-[#6E7D91]">{line.note}</span> : null}
              </span>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  )
}

/** 지킴률 가로 바 — 채움은 실제 keepPct, 세눈금은 선언값 */
function RuleBar({ keepPct, declaredPct }: { keepPct: number | null; declaredPct: number | null }) {
  const width = keepPct === null ? 0 : Math.min(100, Math.max(0, keepPct))
  return (
    <div className="relative h-1.5 rounded-full bg-[#EFF1F4]" aria-hidden="true">
      <div className="h-full rounded-full bg-[#185FA5]" style={{ width: `${width}%` }} />
      {declaredPct !== null ? (
        <span
          className="absolute top-1/2 h-3 w-0.5 -translate-y-1/2 rounded-full bg-[#5A6473]"
          style={{ left: `${Math.min(100, Math.max(0, declaredPct))}%` }}
        />
      ) : null}
    </div>
  )
}

// ───────────────────────────── 5-일지 패널

/** 판단 아이템 전체를 날짜 역순으로 — 날짜 라벨 아래 그날 판단을 모두 늘어놓는다 */
export function LogPanel({ days }: { days: LogDay[] }) {
  const count = days.reduce((n, day) => n + day.items.length, 0)
  if (count === 0) return <EmptyNote>아직 기록이 없어요</EmptyNote>
  return (
    <div className="space-y-3">
      {days.map((day) =>
        day.items.length === 0 ? null : (
          <section key={day.label} className="rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3">
            <h4 className={cn('mb-2 text-[12px] font-bold tracking-wide', SUBTLE)}>{day.label}</h4>
            <ul className="space-y-2.5">
              {day.items.map((item) => (
                <li key={item.id}>
                  <JudgmentRow item={item} clamp={3} />
                </li>
              ))}
            </ul>
          </section>
        ),
      )}
    </div>
  )
}

// ───────────────────────────── 6. 라이벌 카드

export type RivalSide = { name: string; emoji: string; returnPct: number | null; note?: string | null }

/** 양쪽 이름·수익률을 가로 바 2줄로 견주고, 상대 시안 페이지로 연결한다 */
export function RivalCard({ me, rival, href }: { me: RivalSide; rival: RivalView | null; href: string | null }) {
  if (!rival) {
    return (
      <section className="space-y-2">
        <SectionTitle>라이벌</SectionTitle>
        <EmptyNote>아직 짝이 정해지지 않았어요</EmptyNote>
      </section>
    )
  }
  const other: RivalSide = { name: rival.name, emoji: rival.emoji, returnPct: rival.totalReturnPct, note: rival.type }
  const max = Math.max(Math.abs(me.returnPct ?? 0), Math.abs(other.returnPct ?? 0), 1)
  return (
    <section className="space-y-2">
      <SectionTitle>라이벌</SectionTitle>
      <div className="space-y-3.5 rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3.5">
        <SideRow side={me} widthPct={((me.returnPct ?? 0) / max) * 100} />
        <SideRow side={other} widthPct={((other.returnPct ?? 0) / max) * 100} />
      </div>
      {href ? (
        <Link
          href={href}
          className="inline-flex items-center gap-0.5 py-1 text-[13px] font-semibold text-[#185FA5]"
        >
          {rival.name} 프로필 보기
          <ChevronRight aria-hidden="true" className="size-3.5" />
        </Link>
      ) : null}
    </section>
  )
}

function SideRow({ side, widthPct }: { side: RivalSide; widthPct: number }) {
  const tone = toneOf(side.returnPct)
  const barTone = tone === 'gain' ? 'bg-[color:var(--jaroo-profit)]' : tone === 'loss' ? 'bg-[color:var(--jaroo-loss)]' : 'bg-[#185FA5]'
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <span aria-hidden="true" className="text-[20px] leading-none">
          {side.emoji}
        </span>
        <span className={cn('min-w-0 truncate text-[13px] font-semibold', INK)}>
          {side.name}
          {side.note ? <span className="ml-1 text-[11px] font-medium text-[#6E7D91]">{side.note}</span> : null}
        </span>
        <SignedPct value={side.returnPct} className="ml-auto shrink-0 text-[13px] font-bold" />
      </div>
      <div className="h-2 rounded-full bg-[#EFF1F4]" aria-hidden="true">
        <div className={cn('h-full rounded-full transition-[width]', barTone)} style={{ width: `${Math.min(100, Math.abs(widthPct))}%` }} />
      </div>
    </div>
  )
}

// ───────────────────────────── 7. 같은 뉴스, 이 트레이더의 반응

export type NewsCardItem = { id: string; meta: string | null; headline: string; reaction: string }

export function NewsReactionCards({ items }: { items: NewsCardItem[] }) {
  return (
    <section className="space-y-2.5">
      <SectionTitle>같은 뉴스, 이 트레이더의 반응</SectionTitle>
      {items.length === 0 ? (
        <EmptyNote>아직 이 트레이더가 반응한 뉴스가 없어요</EmptyNote>
      ) : (
        items.map((item) => (
          <article key={item.id} className="rounded-[16px] border border-[#E8EAEE] bg-white px-4 py-3.5">
            {item.meta ? <p className="text-[11px] font-medium text-[#6E7D91]">{item.meta}</p> : null}
            <h4 className="mt-1 line-clamp-2 text-[13px] font-medium leading-5 text-[#5A6473]">{item.headline}</h4>
            <p className={cn('mt-2 text-[15px] font-semibold leading-[1.5]', INK)}>
              <span className="text-[#185FA5]">“</span>
              {item.reaction}
              <span className="text-[#185FA5]">”</span>
            </p>
          </article>
        ))
      )}
    </section>
  )
}

// ───────────────────────────── 8. 고지

export function Disclaimer() {
  return (
    <p className="text-center text-[11px] leading-4 text-[#6E7D91]">
      모의투자 기록이며 실제 투자 권유가 아닙니다.
    </p>
  )
}
