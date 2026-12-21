// 누적 실현손익 꺾은선(인라인 SVG) — 가로 100% · 높이 120. 0 기준선(점선) + 끝점 + 끝점 라벨.
// viewBox 는 폰 프레임 안 폭(≈324px)에 맞추고 preserveAspectRatio='none' 으로 가로만 늘린다.
// 선은 non-scaling-stroke 로 굵기를 유지하고, 끝점·라벨은 왜곡 없는 HTML 로 겹친다.
import { cn } from '@/lib/utils'
import { toneText, toneVar, type CurvePoint, type Tone } from './card-utils'

const W = 324
const H = 120
const PAD_X = 6
const PAD_TOP = 22
const PAD_BOTTOM = 8

export function ReturnCurve({ id, points, tone, endLabel, ariaLabel }: {
  id: string
  points: CurvePoint[]
  tone: Tone
  endLabel: string
  ariaLabel: string
}) {
  if (points.length === 0) {
    return (
      <div className="flex h-[120px] items-center justify-center rounded-[12px] border border-dashed border-[#D5D8DD] bg-[#F7F9FC]">
        <p className="text-[13px] text-[#6E7D91]">아직 체결이 없어요</p>
      </div>
    )
  }

  // 시작점(첫 매도일, 0)을 얹어 2 점 이상을 보장한다
  const series: CurvePoint[] = [{ date: points[0].date, cumKrw: 0 }, ...points]
  const values = series.map((p) => p.cumKrw)
  const lo = Math.min(0, ...values)
  const hi = Math.max(0, ...values)
  const pad = hi - lo > 0 ? (hi - lo) * 0.15 : 1
  const top = hi + pad
  const bottom = lo - pad
  const innerH = H - PAD_TOP - PAD_BOTTOM
  const yOf = (v: number): number => PAD_TOP + ((top - v) / (top - bottom)) * innerH
  const xOf = (i: number): number => PAD_X + (i / (series.length - 1)) * (W - PAD_X * 2)
  const coords = series.map((p, i) => ({ x: xOf(i), y: yOf(p.cumKrw) }))
  const lineD = coords.map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ')
  const y0 = yOf(0)
  const first = coords[0]
  const last = coords[coords.length - 1]
  const areaD = `${lineD} L${last.x.toFixed(1)} ${y0.toFixed(1)} L${first.x.toFixed(1)} ${y0.toFixed(1)} Z`
  const endLeft = `${(last.x / W) * 100}%`
  const endTop = `${(last.y / H) * 100}%`
  // 끝점이 위쪽이면 라벨을 아래로 둔다(가려지지 않게)
  const labelBelow = last.y < PAD_TOP + 14
  const color = toneVar[tone]
  const gid = `curve-fill-${id}`

  return (
    <div className="relative">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        width="100%"
        height={H}
        preserveAspectRatio="none"
        role="img"
        aria-label={ariaLabel}
        className="block overflow-visible"
      >
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" style={{ stopColor: color, stopOpacity: 0.16 }} />
            <stop offset="1" style={{ stopColor: color, stopOpacity: 0.01 }} />
          </linearGradient>
        </defs>
        {/* 0 기준선 */}
        <line x1={PAD_X} x2={W - PAD_X} y1={y0} y2={y0} stroke="#C9D2DD" strokeDasharray="3 4" vectorEffect="non-scaling-stroke" />
        <path d={areaD} fill={`url(#${gid})`} />
        <path d={lineD} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      </svg>
      {/* 끝점 + 라벨 — SVG 는 가로로 늘어나므로 HTML 로 겹친다 */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow-sm"
        style={{ left: endLeft, top: endTop, backgroundColor: color }}
      />
      <span
        className={cn(
          'pointer-events-none absolute right-0 text-[12px] font-bold tabular-nums',
          toneText[tone],
          labelBelow ? '' : '-translate-y-full',
        )}
        style={{ top: endTop, marginTop: labelBelow ? 8 : -6 }}
      >
        {endLabel}
      </span>
    </div>
  )
}
