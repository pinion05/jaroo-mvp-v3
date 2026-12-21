// 8. 성적표 요약 — 기본 접힌 아코디언(<details>, JS 불필요). 규칙 지킴 바 + 본전·물타기·딥스크린.
import { ChevronDown } from 'lucide-react'
import type { RuleStat, TraderProfile } from '@/lib/ai-trader/profile-types'

type ReportCardData = TraderProfile['reportCard']

const TIER_LABEL: Record<ReportCardData['deepscan']['tier'], string> = { often: '자주', sometimes: '가끔', rare: '드물게' }
const pctText = (v: number | null) => (v == null ? '—' : `${v}%`)
const clampPct = (v: number) => Math.min(100, Math.max(0, v))

export function ReportCard({ reportCard }: { reportCard: ReportCardData }) {
  const { rules, breakeven, avgDown, deepscan } = reportCard
  return (
    <details className='group rounded-[14px] border border-[#E8EAEE] bg-white'>
      <summary className='flex cursor-pointer list-none items-center gap-2 px-3.5 py-3 [&::-webkit-details-marker]:hidden'>
        <span className='text-[13px] font-bold text-[#0F1419]'>성적표 요약</span>
        <span className='min-w-0 flex-1 truncate text-[12px] text-[#6E7D91]'>규칙 {rules.length}개 · 본전 · 물타기 · 딥스크린</span>
        <ChevronDown className='size-4 shrink-0 text-[#6E7D91] transition-transform group-open:rotate-180' aria-hidden='true' />
      </summary>
      <div className='space-y-4 border-t border-[#EFF1F4] px-3.5 py-3'>
        <div>
          <h3 className='text-[12px] font-semibold text-[#5A6473]'>규칙 지킴</h3>
          <p className='mt-0.5 text-[11.5px] text-[#6E7D91]'>막대는 실제 지킴률, 검은 눈금은 본인이 선언한 확률이에요.</p>
          <ul className='mt-2 space-y-2.5'>
            {rules.map((rule) => (
              <RuleRow key={rule.id} rule={rule} />
            ))}
          </ul>
        </div>
        <dl className='space-y-2'>
          <SummaryRow
            term='본전'
            value={`${breakeven.arrivals}회 도달 · ${breakeven.exited}회 탈출 · ${breakeven.stayed}회 잔류`}
            meta={`실제 ${pctText(breakeven.exitPct)} · 선언 ${pctText(breakeven.declaredExitPct)}`}
          />
          <SummaryRow term='물타기' value={`${avgDown.count}회`} meta={`한도 ${avgDown.declaredMax ?? '—'}회 · 한도 초과 ${avgDown.overshoots}회`} />
          <SummaryRow term='딥스크린' value={`${TIER_LABEL[deepscan.tier]} · ${deepscan.uses}회`} meta={`30일 ${deepscan.uses30d}회`} />
        </dl>
      </div>
    </details>
  )
}

function RuleRow({ rule }: { rule: RuleStat }) {
  const head = rule.fired > 0 ? `${rule.kept}/${rule.fired} 지킴` : '발화 없음'
  return (
    <li>
      <div className='flex items-baseline justify-between gap-2'>
        <span className='min-w-0 truncate text-[13px] font-semibold text-[#0F1419]'>{rule.label}</span>
        <span className='shrink-0 text-[12px] tabular-nums text-[#5A6473]'>
          {head}
          {rule.declaredKeepPct != null ? ` · 선언 ${rule.declaredKeepPct}%` : ''}
        </span>
      </div>
      <div className='relative mt-1.5 h-1.5 rounded-full bg-[#EFF1F4]'>
        {rule.keepPct != null ? (
          <span className='absolute inset-y-0 left-0 rounded-full bg-[#185FA5]' style={{ width: `${clampPct(rule.keepPct)}%` }} />
        ) : null}
        {rule.declaredKeepPct != null ? (
          <span
            aria-hidden='true'
            className='absolute -inset-y-0.5 w-0.5 rounded-sm bg-[#0F1419]'
            style={{ left: `calc(${clampPct(rule.declaredKeepPct)}% - 1px)` }}
          />
        ) : null}
      </div>
    </li>
  )
}

function SummaryRow({ term, value, meta }: { term: string; value: string; meta: string }) {
  return (
    <div className='flex items-baseline gap-3 text-[13px]'>
      <dt className='shrink-0 font-semibold text-[#0F1419]'>{term}</dt>
      <dd className='min-w-0 flex-1 truncate text-[#374151]'>{value}</dd>
      <dd className='shrink-0 text-[12px] tabular-nums text-[#6E7D91]'>{meta}</dd>
    </div>
  )
}
