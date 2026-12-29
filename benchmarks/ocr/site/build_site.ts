// adversarial-v1 벤치마크 연구 뷰어 사이트 생성기 (정적 HTML).
//   npx tsx --tsconfig tsconfig.json benchmarks/ocr/site/build_site.ts [--results P] [--dataset P] [--out P]
import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { aggregate } from '../src/score'
import { summarize } from '../src/report'
import type { Aggregate, RunResult, SampleScore } from '../src/types'

const REPO = path.resolve(__dirname, '..', '..', '..')
const args = Object.fromEntries(process.argv.slice(2).flatMap((a, i, arr) => a.startsWith('--') ? [[a.slice(2), arr[i + 1]]] : []).filter(Boolean) as [string, string][])
const RESULTS_PATH = path.resolve(REPO, args.results ?? 'artifacts/ocr-bench/adversarial-v1-full/results.json')
const DATASET_DIR = path.resolve(REPO, args.dataset ?? 'benchmarks/ocr/dataset/adversarial-v1')
const OUT = path.resolve(REPO, args.out ?? 'artifacts/ocr-bench/site')
const REAL_RESULTS_PATH = path.join(REPO, 'artifacts/ocr-bench/real-captures-2026-12-23/results.json')
const REAL_DATASET_DIR = path.join(REPO, 'benchmarks/ocr/dataset/real')
const REAL_PIPE_DIR = path.join(REPO, 'artifacts/ocr-bench/real-pipeline-2026-12-23')
const BROKERS = JSON.parse(fs.readFileSync(path.join(REPO, 'benchmarks/ocr/brokers.json'), 'utf8')).brokers as Array<{ id: string; name: string; app?: string; notes?: string }>
const brokerName = new Map(BROKERS.map((b) => [b.id, b.name]))
const brokerInfo = new Map(BROKERS.map((b) => [b.id, b]))

const AA_INDEX: Record<string, string> = {
  'deepseek/deepseek-v4.1-flash-1214': '37.7 (오픈, 552B/16B)',
  'meta/muse-ember-1.1': '37.1',
  'mistralai/mistral-5-flash': '36.7 (오픈, 422B/24B)',
  'meta/muse-glimmer-1.5': '31.0 (오픈, 30B)',
  'thinkingmachines/inkling-2-small': '27.8 (오픈, 594B/17B)',
  'openai/gpt-6-luna': '24.4',
  'qwen/qwen4-35b-a3b': '23.9 (오픈, 35B/3B)',
  'google/gemini-3.5-flash-lite': '—',
}
const THEMES = [
  { key: 'a', name: '숫자 함정', color: '#dc2626', desc: '거래량(파랑 대형·"주" 단위) vs 보유수량(작게). 거래대금·현재가·평가금액·매입금액 미끼, 괄호형 손익(-13,263 (6.8%)), 색상-only/▲▼ 수익률, 총평가금액 요약 숫자.' },
  { key: 'b', name: '밀집·저가독성', color: '#0284c7', desc: '15~30행, 16~24px 폰트, 행높이 60~88px, 저대비 회색·다크 모드, 중간 헤더 반복/헤더 스크롤아웃, 국내/해외/ETF 섹션+합계, 2줄 행, 720px 저해상도.' },
  { key: 'c', name: '레이아웃 파괴', color: '#7c3aed', desc: '2열 카드 그리드, 배지(급등·신고가), "최대 500만원" 배너, 워터마크·글레어, JPEG q40~55+블러, 2~4° 회전, 다크 테마, 픽셀/세리프 폰트 섞기.' },
  { key: 'd', name: '라벨·형식', color: '#b45309', desc: '평단/평균단가/매입가/매입평균가격/Avg Price…, 미국주식($·소수 수량 0.25 등) 9장, 한미 혼합, ETF/ETN 긴 이름, 인라인 라벨(헤더 없음), 7가지 수익률 표기.' },
  { key: 'e', name: '실제 앱 12증권사 + 극단', color: '#047857', desc: '키움(거래량 강조)·신한(2단 16행)·삼성(괄호형)·토스(볼드) 등 12앱 모형 + 1~2종목+거대 배너·29행·0.00%·123,456 큰 숫자·우선주/스팩/ETN·스크롤 경계·풀블리드.' },
]
const TAG_DESC: Record<string, string> = {
  MISSED_ROW: '정답 행을 못 읽음(누락)', HALLUCINATED_ROW: '화면에 없는 허위 행', NAME_WRONG: '종목명 오독', QTY_WRONG: '수량 오독',
  QTY_FROM_DISTRACTOR: '거래량·금액 등 미끼 숫자를 수량으로 오인', RATE_WRONG: '수익률 오독', SIGN_FLIPPED: '수익률 부호 반전(색상-only 앱)',
  AVG_PRICE_WRONG: '평단 오독', CODE_WRONG: '종목코드 오독', UNRESOLVED: '종목 해석 실패', WRONG_RESOLUTION: '다른 종목으로 잘못 해석',
}

type Args = { results: string }
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
const pct = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(1)}%`)
const pct0 = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(0)}%`)
const shortModel = (id: string) => id.split('/').slice(1).join('/') || id
const vendor = (id: string) => id.split('/')[0]
const slug = (id: string) => id.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').toLowerCase()
const money = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `$${v.toFixed(4)}`)
function heat(v: number | null) {
  if (v === null) return 'background:#f1f5f9;color:#94a3b8'
  const t = Math.max(0, Math.min(1, (v - 0.5) / 0.5)) // 50%→0, 100%→1
  const hue = Math.round(4 + t * 132) // red→green
  return `background:hsl(${hue} 75% 90%);color:#0f172a`
}

async function main() {
  const results = JSON.parse(fs.readFileSync(RESULTS_PATH, 'utf8')) as RunResult
  const items = results.items
  const summaries = await summarize(results)
  const byModel = summaries.byModel
  const PIPE_DIR = path.join(REPO, 'artifacts/ocr-bench/adversarial-v1-pipeline')
  type PipeRow = { model: string; truth: number; matched: number; extra: number; rowCorrect: number; identity: number; qty: number; rate: number; avg: number; perfect: number; valFail: number; ocrMatched: number; tags: Record<string, number> }
  let pipeSummary: PipeRow[] = []
  const pipeBySampleModel = new Map<string, { rowCorrect: number; matched: number; truthRows: number; finalRows: number; validationError: string; failureTags: Record<string, number> }>()
  if (fs.existsSync(path.join(PIPE_DIR, 'pipeline-summary.json')) && fs.existsSync(path.join(PIPE_DIR, 'pipeline-results.json'))) {
    pipeSummary = JSON.parse(fs.readFileSync(path.join(PIPE_DIR, 'pipeline-summary.json'), 'utf8')) as PipeRow[]
    const pr = JSON.parse(fs.readFileSync(path.join(PIPE_DIR, 'pipeline-results.json'), 'utf8')) as { samples: Array<{ sampleId: string; model: string; rowCorrect: number; matched: number; truthRows: number; failureTags?: Record<string, number>; stages?: { finalRows?: number; validationError?: string } }> }
    for (const r of pr.samples) pipeBySampleModel.set(`${r.sampleId}|${r.model}`, { rowCorrect: r.rowCorrect, matched: r.matched, truthRows: r.truthRows, finalRows: r.stages?.finalRows ?? 0, validationError: r.stages?.validationError ?? '', failureTags: r.failureTags ?? {} })
  }

  // ── 실제 캡처 real/ 데이터 ───────────────────────────────────────────────
  type RealTruth = { id: string; broker: string; app?: string; screen?: string; notes?: string; tags?: string[]; image: string; rows: Array<Record<string, unknown>> }
  const realTruth = new Map<string, RealTruth>()
  if (fs.existsSync(REAL_DATASET_DIR)) {
    const walkReal = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walkReal(path.join(d, e.name)) : e.name.endsWith('.json') && e.name !== 'manifest.json' ? [path.join(d, e.name)] : [])
    for (const f of walkReal(REAL_DATASET_DIR)) { const t = JSON.parse(fs.readFileSync(f, 'utf8')) as RealTruth; realTruth.set(t.id, t) }
  }
  let realItems: SampleScore[] = []
  let realModels: string[] = []
  if (fs.existsSync(REAL_RESULTS_PATH)) {
    const rr = JSON.parse(fs.readFileSync(REAL_RESULTS_PATH, 'utf8')) as RunResult
    realModels = rr.models; realItems = rr.items
  }
  let realPipeSummary: Array<Record<string, any>> = []
  const realPipeBySampleModel = new Map<string, Record<string, any>>()
  if (fs.existsSync(path.join(REAL_PIPE_DIR, 'pipeline-summary.json')) && fs.existsSync(path.join(REAL_PIPE_DIR, 'pipeline-results.json'))) {
    realPipeSummary = JSON.parse(fs.readFileSync(path.join(REAL_PIPE_DIR, 'pipeline-summary.json'), 'utf8'))
    const pr = JSON.parse(fs.readFileSync(path.join(REAL_PIPE_DIR, 'pipeline-results.json'), 'utf8')) as { samples: Array<Record<string, any>> }
    for (const r of pr.samples) realPipeBySampleModel.set(`${r.sampleId}|${r.model}`, r)
  }
  const realPipeCodePath = path.join(REPO, 'artifacts/ocr-bench/resolver-modes/real-universe/pipeline-summary.json')
  const realPipeCode: Array<Record<string, any>> = fs.existsSync(realPipeCodePath) ? JSON.parse(fs.readFileSync(realPipeCodePath, 'utf8')) : []
  // 캡처별 최종(리졸버 PR #425 + 유니버스 PR #426·#427) 파이프라인 종단 결과 — 카드의 '모델별 정답률' 표에 사용
  const realFinalPipeBySampleModel = new Map<string, Record<string, any>>()
  const realFinalPipeResultsPath = path.join(REPO, 'artifacts/ocr-bench/resolver-modes/real-universe/pipeline-results.json')
  if (fs.existsSync(realFinalPipeResultsPath)) {
    const pr = JSON.parse(fs.readFileSync(realFinalPipeResultsPath, 'utf8')) as { samples: Array<Record<string, any>> }
    for (const r of pr.samples) realFinalPipeBySampleModel.set(`${r.sampleId}|${r.model}`, r)
  }

  // ── 정답 메타 (데이터셋 JSON) ───────────────────────────────────────────
  type TruthMeta = { id: string; broker: string; app?: string; screen?: string; notes?: string; tags?: string[]; source?: string; image: string; rows: unknown[] }
  const truthById = new Map<string, TruthMeta>()
  for (const dir of fs.readdirSync(DATASET_DIR, { withFileTypes: true })) {
    if (!dir.isDirectory() || !dir.name.startsWith('agent-')) continue
    const full = path.join(DATASET_DIR, dir.name)
    for (const f of fs.readdirSync(full).filter((x) => x.endsWith('.json')).sort()) {
      const t = JSON.parse(fs.readFileSync(path.join(full, f), 'utf8')) as TruthMeta
      truthById.set(t.id, t)
    }
  }
  const sampleIds = [...truthById.keys()].sort()
  const themeOf = (id: string) => (THEMES.find((t) => id.startsWith(`adv-${t.key}-`)) ?? THEMES[0])
  const rowsOfTheme = Object.fromEntries(THEMES.map((t) => [t.key, sampleIds.filter((id) => id.startsWith(`adv-${t.key}-`)).reduce((s, id) => s + truthById.get(id)!.rows.length, 0)]))
  const samplesOfTheme = Object.fromEntries(THEMES.map((t) => [t.key, sampleIds.filter((id) => id.startsWith(`adv-${t.key}-`)).length]))
  const totalRows = sampleIds.reduce((s, id) => s + truthById.get(id)!.rows.length, 0)

  // ── 모델 순위/통계 ───────────────────────────────────────────────────────
  const ranked = [...results.models].sort((a, b) => (byModel.get(b)!.rowAccuracy ?? 0) - (byModel.get(a)!.rowAccuracy ?? 0))
  const rankOf = new Map(ranked.map((m, i) => [m, i + 1]))
  const modelStats = new Map<string, {
    providers: Array<[string, number]>
    errors: Array<{ sampleId: string; error?: string; finishReason?: string; provider?: string }>
    themes: Record<string, Aggregate>
    badSamples: Array<{ sampleId: string; rowAccuracy: number | null }>
  }>()
  for (const m of ranked) {
    const mitems = items.filter((i) => i.model === m)
    const providers = new Map<string, number>()
    const errors: Array<{ sampleId: string; error?: string; finishReason?: string; provider?: string }> = []
    for (const it of mitems) {
      if (it.request.status === 'ok') providers.set(it.request.provider ?? '?', (providers.get(it.request.provider ?? '?') ?? 0) + 1)
      else errors.push({ sampleId: it.sampleId, error: it.request.error, finishReason: it.request.finishReason, provider: it.request.provider })
    }
    const themes = Object.fromEntries(THEMES.map((t) => [t.key, aggregate(mitems.filter((i) => i.sampleId.startsWith(`adv-${t.key}-`)))]))
    const badSamples = mitems.filter((i) => (i.summary.rowAccuracy ?? 0) < 1).sort((a, b) => (a.summary.rowAccuracy ?? 0) - (b.summary.rowAccuracy ?? 0)).slice(0, 12).map((i) => ({ sampleId: i.sampleId, rowAccuracy: i.summary.rowAccuracy }))
    modelStats.set(m, { providers: [...providers.entries()].sort((a, b) => b[1] - a[1]), errors, themes, badSamples })
  }
  const totalCostSum = [...byModel.values()].reduce((s, a) => s + (a.totalCost ?? 0), 0)
  const overview = summaries.overall

  // ── 출력 디렉터리 + 이미지 자산 ──────────────────────────────────────────
  fs.rmSync(OUT, { recursive: true, force: true })
  for (const d of ['samples', 'models', 'data/samples', 'data/truth', 'assets', 'docs']) fs.mkdirSync(path.join(OUT, d), { recursive: true })
  execFileSync('python3', [path.join(__dirname, 'prep_assets.py'), DATASET_DIR, OUT], { stdio: 'inherit' })
  if (fs.existsSync(REAL_DATASET_DIR)) {
    execFileSync('python3', [path.join(__dirname, 'prep_assets.py'), REAL_DATASET_DIR, OUT], { stdio: 'inherit' })
    for (const [id, t] of realTruth) fs.writeFileSync(path.join(OUT, 'data', 'truth', `${id}.json`), JSON.stringify(t, null, 1))
  }
  for (const f of ['adversarial-v1-report-2026-12-23.md', 'adversarial-v1-report-detail-2026-12-23.md', 'adversarial-v1-pipeline-report-2026-12-23.md', 'real-captures-report-2026-12-23.md', 'patches/0001-code-aware-resolve.patch']) {
    const src = path.join(REPO, 'benchmarks/ocr/docs', f)
    if (fs.existsSync(src)) { fs.mkdirSync(path.dirname(path.join(OUT, 'docs', f)), { recursive: true }); fs.copyFileSync(src, path.join(OUT, 'docs', f)) }
  }
  fs.copyFileSync(path.join(DATASET_DIR, 'README.md'), path.join(OUT, 'docs', 'dataset-README.md'))

  // ── CSS ──────────────────────────────────────────────────────────────────
  const CSS = `
:root{--bg:#f5f6f8;--card:#fff;--ink:#0f172a;--mut:#64748b;--line:#e2e8f0;--acc:#4f46e5;--ok:#059669;--warn:#d97706;--bad:#dc2626}
*{box-sizing:border-box}html{scroll-behavior:smooth}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.6 -apple-system,BlinkMacSystemFont,'Pretendard','Noto Sans CJK KR','Apple SD Gothic Neo',system-ui,sans-serif;word-break:keep-all}
a{color:var(--acc);text-decoration:none}a:hover{text-decoration:underline}
header.top{position:sticky;top:0;z-index:30;background:rgba(255,255,255,.94);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.top .in{max-width:1240px;margin:0 auto;padding:10px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.brand{font-weight:800;letter-spacing:-.02em;font-size:16px;color:#0f172a}.brand b{color:var(--acc)}
nav{display:flex;gap:4px;flex-wrap:wrap}nav a{color:#334155;font-size:14px;padding:6px 11px;border-radius:9px}nav a.on{background:#eef2ff;color:var(--acc);font-weight:700}
main{max-width:1240px;margin:0 auto;padding:22px 20px 90px}
h1{font-size:28px;letter-spacing:-.02em;margin:6px 0 6px}h2{font-size:20px;letter-spacing:-.01em;margin:28px 0 10px}h3{font-size:16px;margin:18px 0 8px}
.hero{background:radial-gradient(1200px 400px at 90% -10%,#4338ca 0%,transparent 60%),linear-gradient(135deg,#0f172a,#1e1b4b 70%);color:#fff;border-radius:18px;padding:30px 32px 26px;margin-bottom:20px}
.hero .eyebrow{font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#a5b4fc;font-weight:700}
.hero h1{font-size:34px;margin:8px 0 10px;line-height:1.25}.hero p.lead{color:#c7d2fe;max-width:880px;margin:0 0 16px;font-size:15.5px}
.chips{display:flex;gap:8px;flex-wrap:wrap}.chip{background:rgba(255,255,255,.1);border:1px solid rgba(255,255,255,.18);color:#e0e7ff;padding:5px 12px;border-radius:999px;font-size:12.5px}
.chip b{color:#fff}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:18px 20px;margin:12px 0}
.card.tight{padding:14px 16px}
.grid{display:grid;gap:12px}.g2{grid-template-columns:repeat(2,minmax(0,1fr))}.g3{grid-template-columns:repeat(3,minmax(0,1fr))}.g4{grid-template-columns:repeat(4,minmax(0,1fr))}.g5{grid-template-columns:repeat(5,minmax(0,1fr))}.g6{grid-template-columns:repeat(6,minmax(0,1fr))}
@media(max-width:900px){.g3,.g4,.g5,.g6{grid-template-columns:repeat(2,minmax(0,1fr))}.g2{grid-template-columns:1fr}}
.stat{background:#fff;border:1px solid var(--line);border-radius:12px;padding:12px 14px}.stat .v{font-size:23px;font-weight:800;letter-spacing:-.02em}.stat .l{font-size:12px;color:var(--mut)}
.callout{border-left:4px solid var(--acc);background:#eef2ff;border-radius:10px;padding:12px 16px;margin:12px 0}
.callout.ok{border-color:var(--ok);background:#ecfdf5}.callout.warn{border-color:var(--warn);background:#fffbeb}
.mut{color:var(--mut)}.small{font-size:12.5px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px}
.pill{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:600;background:#eef2ff;color:var(--acc);margin:0 4px 4px 0;white-space:nowrap}
.pill.gray{background:#f1f5f9;color:#475569}.pill.ok{background:#ecfdf5;color:#047857}.pill.bad{background:#fef2f2;color:#b91c1c}.pill.warn{background:#fffbeb;color:#b45309}
table.tbl{width:100%;border-collapse:collapse;font-size:13.5px}
table.tbl th{text-align:left;font-size:12px;color:var(--mut);font-weight:700;padding:8px 8px;border-bottom:2px solid var(--line);white-space:nowrap;cursor:pointer;user-select:none}
table.tbl th.nosort{cursor:default}
table.tbl td{padding:7px 8px;border-bottom:1px solid #eef2f6;vertical-align:middle}
table.tbl tr:hover td{background:#f8fafc}
table.tbl tr.sel td{background:#eef2ff!important}
.num{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.bar{display:inline-block;width:58px;height:8px;background:#e2e8f0;border-radius:99px;overflow:hidden;vertical-align:middle;margin-right:6px}
.bar i{display:block;height:100%;background:var(--acc)}.bar.ok i{background:var(--ok)}.bar.warn i{background:var(--warn)}.bar.bad i{background:var(--bad)}
.w60{width:60px}.w90{width:90px}
.modelcell{white-space:nowrap}.rank{display:inline-block;min-width:24px;height:24px;line-height:24px;text-align:center;border-radius:8px;background:#f1f5f9;font-weight:800;font-size:12px;margin-right:6px}
.rank.r1{background:#fef3c7;color:#92400e}.rank.r2{background:#e2e8f0;color:#334155}.rank.r3{background:#ffedd5;color:#9a3412}
.gallery{display:grid;grid-template-columns:repeat(auto-fill,minmax(188px,1fr));gap:14px}
.gcard{background:#fff;border:1px solid var(--line);border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
.gcard .thumb{aspect-ratio:1080/2340;background:#e2e8f0;overflow:hidden}.gcard .thumb img{width:100%;height:100%;object-fit:cover;object-position:top;display:block}
.gcard .meta{padding:8px 10px 10px}.gcard .id{font-weight:800;font-size:13px}.gcard .sub{font-size:11.5px;color:var(--mut)}
.sample-grid{display:grid;grid-template-columns:minmax(280px,380px) minmax(0,1fr);gap:20px;align-items:start}
@media(max-width:900px){.sample-grid{grid-template-columns:1fr}}
.shot{position:sticky;top:64px}.shot img{width:100%;border-radius:12px;border:1px solid var(--line);display:block;background:#fff}
.tags span{display:inline-block}
.truth td,.truth th{font-size:12.5px}
.badcell{background:#fef2f2;color:#b91c1c;font-weight:700;border-radius:4px;padding:0 3px}
.okcell{color:#047857}
.detail{position:sticky;top:64px}
.result-grid{display:grid;grid-template-columns:minmax(230px,290px) minmax(0,1fr);gap:14px;align-items:start}
@media(max-width:900px){.result-grid{grid-template-columns:1fr}}
#detail{background:#fbfcfe;border:1px solid var(--line);border-radius:10px;padding:10px 12px;min-height:120px}
#mtbl td{font-size:12.5px}#mtbl th{font-size:11.5px}#mtbl td,#mtbl th{padding:6px 6px}
pre.json{background:#0f172a;color:#e2e8f0;border-radius:10px;padding:12px;overflow:auto;font-size:12px;max-height:420px}
.toolbar{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:10px 0}
.toolbar button{border:1px solid var(--line);background:#fff;border-radius:999px;padding:6px 12px;font:inherit;font-size:13px;cursor:pointer}
.toolbar button.on{background:var(--acc);color:#fff;border-color:var(--acc)}
.toolbar input{border:1px solid var(--line);border-radius:9px;padding:7px 10px;font:inherit;font-size:13px;min-width:180px}
.toc{font-size:13px;color:var(--mut)}.toc a{margin-right:10px}
footer{border-top:1px solid var(--line);background:#fff;color:var(--mut);font-size:12.5px;padding:18px 20px;text-align:center}
.thumbstrip{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:10px}
.thumbstrip a{display:block;border-radius:10px;overflow:hidden;border:1px solid var(--line);background:#fff}
.thumbstrip img{width:100%;aspect-ratio:1080/2340;object-fit:cover;object-position:top;display:block}
details summary{cursor:pointer;color:var(--acc);font-weight:600}
.kv{display:grid;grid-template-columns:110px 1fr;gap:4px 12px;font-size:13px}.kv dt{color:var(--mut)}
`
  fs.writeFileSync(path.join(OUT, 'assets', 'site.css'), CSS)

  const NAV = [
    ['index.html', '개요'], ['leaderboard.html', '리더보드'], ['themes.html', '테마·실패'], ['samples.html', '샘플 100'], ['real.html', '실제 캡처'], ['pipeline.html', '파이프라인'], ['method.html', '방법론'],
  ] as const
  const layout = (opts: { title: string; active: string; body: string; prefix?: string }) => {
    const p = opts.prefix ?? ''
    const nav = NAV.map(([href, label]) => `<a class="${opts.active === href ? 'on' : ''}" href="${p}${href}">${label}</a>`).join('')
    return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(opts.title)} · Jaroo OCR Bench</title><link rel="stylesheet" href="${p}assets/site.css"></head><body><header class="top"><div class="in"><a class="brand" href="${p}index.html">JAROO <b>OCR Bench</b> · adversarial-v1</a><nav>${nav}</nav></div></header><main>${opts.body}</main><footer>adversarial-v1 · 2026-12-23 · 합성 스크린샷 100장(1,142행) × 저가 VLM 22종 OpenRouter 실측 · 총 $${totalCostSum.toFixed(2)} (key 실지출 $2.79) · <a href="${p}docs/adversarial-v1-report-2026-12-23.md">요약 리포트</a> · <a href="${p}docs/adversarial-v1-report-detail-2026-12-23.md">상세 리포트</a> · <a href="${p}docs/real-captures-report-2026-12-23.md">실제 캡처 리포트</a></footer></body></html>`
  }

  // ── 공통 조각 ────────────────────────────────────────────────────────────
  const modelLink = (m: string, prefix = '') => `<a href="${prefix}models/${slug(m)}.html">${esc(shortModel(m))}</a>`
  const rankBadge = (n: number) => `<span class="rank ${n <= 3 ? 'r' + n : ''}">${n}</span>`
  const statTile = (v: string, l: string) => `<div class="stat"><div class="v">${v}</div><div class="l">${l}</div></div>`

  // ── index.html ───────────────────────────────────────────────────────────
  const top5 = ranked.slice(0, 5).map((m, i) => {
    const a = byModel.get(m)!
    return `<div class="card tight" style="margin:0"><div class="mut small">${rankBadge(i + 1)} ${esc(vendor(m))}</div><div style="font-weight:800;font-size:15px;margin:4px 0"><a href="models/${slug(m)}.html">${esc(shortModel(m))}</a></div><div style="font-size:30px;font-weight:800;letter-spacing:-.02em">${pct(a.rowAccuracy)}</div><div class="bar" style="width:100%;display:block"><i style="width:${((a.rowAccuracy ?? 0) * 100).toFixed(1)}%"></i></div><div class="small mut" style="margin-top:6px">완전정답 ${a.perfectSamples}/${a.samples} · ${pct(a.rowRecall)} 재현 · ${money(a.totalCost)}/100장 · ${((a.avgLatencyMs ?? 0) / 1000).toFixed(1)}s</div></div>`
  }).join('')
  const themeThumb = (t: (typeof THEMES)[number]) => {
    const id = sampleIds.find((s) => s.startsWith(`adv-${t.key}-`))!
    return `<a href="samples/${id}.html" style="display:block;border-radius:12px;overflow:hidden;border:1px solid var(--line);background:#fff"><img src="assets/thumb/${id}.jpg" style="width:100%;display:block" alt="${t.name}"><div style="padding:8px 10px"><b style="color:${t.color}">${t.key.toUpperCase()} · ${esc(t.name)}</b><div class="small mut">${samplesOfTheme[t.key]}장 · ${rowsOfTheme[t.key]}행</div></div></a>`
  }
  const ind = `<div class="hero"><div class="eyebrow">Jaroo OCR Benchmark · adversarial-v1 · 2026-12-23</div><h1>얼마나 이상하게 만들어도 읽히는 VLM은?</h1><p class="lead">증권사 MTS 보유종목 화면을 일부러 어렵게(빽빽함·저가독성·숫자 함정·라벨 변형·프레임 장난) 만든 합성 스크린샷 <b>100장 · 1,142행 · 13증권사</b>로 저렴한 VLM <b>22종</b>을 OpenRouter에서 실측했다. 채점은 운영 <code>/api/ocr</code>과 같은 프롬프트·파서·종목 해석을 그대로 사용.</p><div class="chips"><span class="chip"><b>100</b> 화면</span><span class="chip"><b>1,142</b> 정답 행</span><span class="chip"><b>13</b> 증권사</span><span class="chip"><b>22</b> 모델</span><span class="chip"><b>2,200</b> 응답</span><span class="chip">총 <b>$${totalCostSum.toFixed(2)}</b> · key 실지출 $2.79</span></div></div>
<div class="callout ok"><b>결론 — 1위 <a href="models/${slug(ranked[0])}.html">${esc(ranked[0])}</a> : 행 전체 정확도 ${pct(byModel.get(ranked[0])!.rowAccuracy)} (완전 정답 ${byModel.get(ranked[0])!.perfectSamples}/100)</b><br>거래량 미끼·색상 부호 반전 0건, 100장당 ${money(byModel.get(ranked[0])!.totalCost)}. 가성비 대안은 <a href="models/${slug(ranked[3])}.html">${esc(ranked[3])}</a> (${pct(byModel.get(ranked[3])!.rowAccuracy)}, 100장당 ${money(byModel.get(ranked[3])!.totalCost)}). 기존 운영 기본 <b>gemma-4-31b-it</b>은 ${pct(byModel.get('google/gemma-4-31b-it')?.rowAccuracy)}로 19위/22 → <b>PR #423으로 muse-ember-1.1로 교체 머지</b>.</div>
<div class="grid g5" style="margin-top:12px">${top5}</div>
<h2>무엇을 시험했나 — 5개 테마 × 20장</h2>
<div class="thumbstrip">${THEMES.map(themeThumb).join('')}</div>
<div class="card"><h3 style="margin-top:4px">주요 발견</h3><ul style="margin:0;padding-left:18px">
<li><b>색상-only 부호 추론</b>이 약모델의 최대 함정: 무부호+색상(빨강=+/파랑=-) 앱에서 부호 반전(SIGN_FLIPPED) — gemma-4-31b 137 · gemma-4-26b 178 · gemini-3.5-flash-lite 107 · qwen3-vl-8b 134. 상위권(muse-ember·inkling-small·glimmer·deepseek-1214·gpt-6-luna)은 0~1건.</li>
<li><b>거래량 미끼</b>(신한/키움형): 거래량을 보유수량으로 오인(QTY_FROM_DISTRACTOR) — gemma-4-26b 99 · gpt-5-nano 73 · qwen3-vl-8b 37. 상위 10 모델은 0건.</li>
<li><b>1글자 종목명 오독 → 리졸버 실패</b>는 최강 모델도 18~60건 남는다(네오이뮨텍→네오이문텍) — 리졸버 별칭·임계값 보강(#417) 가치.</li>
<li><b>reasoning 토큰 소진</b>: 추론형이 8192 completion 상한을 사고에 다 쓰고 JSON을 못 낸 빈 응답 — muse-ember 2/100, inkling-small 2, deepseek-1214 2, qwen flash 3, gpt-5-nano 7.</li></ul></div>
<div class="card"><h3 style="margin-top:4px">바로가기</h3><div class="toc"><a href="leaderboard.html">→ 22모델 리더보드·비용 산점도</a><a href="themes.html">→ 테마별 정확도 매트릭스·실패 유형</a><a href="samples.html">→ 100장 샘플 갤러리(정답·모델별 판독 비교)</a><a href="real.html">→ 실제 증권사 앱 캡처 11장(OCR+파이프라인)</a><a href="pipeline.html">→ 풀 파이프라인 종단 평가</a><a href="method.html">→ 방법론·채점 정의·한계</a></div></div>`
  fs.writeFileSync(path.join(OUT, 'index.html'), layout({ title: '개요', active: 'index.html', body: ind }))

  // ── leaderboard.html ─────────────────────────────────────────────────────
  const lbRows = ranked.map((m, i) => {
    const a = byModel.get(m)!
    return `<tr data-rank="${i}"><td><span class="rank ${i < 3 ? 'r' + (i + 1) : ''}">${i + 1}</span></td><td class="modelcell"><a href="models/${slug(m)}.html">${esc(m)}</a></td><td class="num" data-sort="${a.rowAccuracy ?? 0}"><span class="bar ${((a.rowAccuracy ?? 0) >= 0.9 ? 'ok' : 'warn')}"><i style="width:${((a.rowAccuracy ?? 0) * 100).toFixed(1)}%"></i></span><b>${pct(a.rowAccuracy)}</b></td><td class="num">${pct(a.rowRecall)}</td><td class="num">${pct(a.rowPrecision)}</td><td class="num">${pct(a.nameAccuracy)}</td><td class="num">${pct(a.quantityAccuracy)}</td><td class="num">${pct(a.profitRateAccuracy)}</td><td class="num">${pct(a.signAccuracy)}</td><td class="num">${pct(a.averagePriceAccuracy)}</td><td class="num">${pct(a.resolutionAccuracy)}</td><td class="num">${a.perfectSamples}/${a.samples}</td><td class="num">${a.requestErrors}</td><td class="num">${((a.avgLatencyMs ?? 0) / 1000).toFixed(1)}s</td><td class="num">${money(a.totalCost)}</td><td class="small" title="${esc(AA_INDEX[m] ?? '')}">${esc((AA_INDEX[m] ?? '—').split(' ')[0])}</td></tr>`
  }).join('')
  // scatter: cost(log x) vs rowAccuracy
  const SW = 980, SH = 400, PL = 64, PR = 24, PT = 24, PB = 46
  const minC = 0.02, maxC = 0.32, minY = 0.58, maxY = 1.0
  const sx = (c: number) => PL + ((Math.log10(Math.max(c, minC)) - Math.log10(minC)) / (Math.log10(maxC) - Math.log10(minC))) * (SW - PL - PR)
  const sy = (v: number) => PT + (1 - (v - minY) / (maxY - minY)) * (SH - PT - PB)
  const pts = ranked.map((m, i) => {
    const a = byModel.get(m)!
    const x = sx(Math.max(a.totalCost ?? 0.02, minC)); const y = sy(a.rowAccuracy ?? 0)
    const isTop = i === 0; const isProd = m === 'google/gemma-4-31b-it'
    const color = isTop ? '#059669' : isProd ? '#dc2626' : i < 5 ? '#4f46e5' : '#94a3b8'
    const r = isTop || isProd ? 7 : 5
    let label = ''
    if (i < 5 || isProd) {
      let lx = x + 9; let ly = y + 4; let anchor = 'start'
      if (m === 'meta/muse-ember-1.1') { ly = y - 7 }
      else if (m === 'thinkingmachines/inkling-2-small') { lx = x - 9; ly = y - 8; anchor = 'end' }
      else if (m === 'meta/muse-glimmer-1.5') { lx = x - 9; ly = y + 18; anchor = 'end' }
      else if (m === 'deepseek/deepseek-v4.1-flash-1214') { lx = x; ly = y - 12; anchor = 'middle' }
      else if (m === 'openai/gpt-6-luna') { lx = x + 9; ly = y + 18 }
      label = `<text x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" font-size="11.5" fill="${color}" font-weight="700" text-anchor="${anchor}">${esc(shortModel(m))}</text>`
    }
    return `<g><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${color}" fill-opacity="${isTop || isProd ? 0.95 : 0.7}" stroke="#fff" stroke-width="1.5"><title>${esc(m)} · ${pct(a.rowAccuracy)} · ${money(a.totalCost)}/100장</title></circle>${label}</g>`
  }).join('')
  const xticks = [0.02, 0.03, 0.05, 0.08, 0.12, 0.2, 0.3].map((c) => `<g><line x1="${sx(c).toFixed(1)}" x2="${sx(c).toFixed(1)}" y1="${PT}" y2="${SH - PB}" stroke="#e2e8f0"/><text x="${sx(c).toFixed(1)}" y="${SH - PB + 16}" font-size="11" fill="#64748b" text-anchor="middle">$${c}</text></g>`).join('')
  const yticks = [0.6, 0.7, 0.8, 0.9, 1.0].map((v) => `<g><line x1="${PL}" x2="${SW - PR}" y1="${sy(v).toFixed(1)}" y2="${sy(v).toFixed(1)}" stroke="#e2e8f0"/><text x="${PL - 8}" y="${(sy(v) + 4).toFixed(1)}" font-size="11" fill="#64748b" text-anchor="end">${(v * 100).toFixed(0)}%</text></g>`).join('')
  const scatter = `<svg viewBox="0 0 ${SW} ${SH}" style="width:100%;height:auto;background:#fff;border-radius:10px" role="img" aria-label="비용 대비 정확도 산점도">${yticks}${xticks}<text x="${(PL + SW - PR) / 2}" y="${SH - 6}" font-size="12" fill="#475569" text-anchor="middle">100장당 비용 (log scale, USD)</text><text x="14" y="${SH / 2}" font-size="12" fill="#475569" text-anchor="middle" transform="rotate(-90 14 ${SH / 2})">행 전체 정확도</text>${pts}</svg>`
  const lb = `<h1>리더보드 — 22개 VLM × 100장</h1><p class="mut">행 전체 정확도 = 배정된 행 중 종목명·수량·수익률(·화면에 보인 평단)이 모두 맞은 비율. 열 제목을 클릭해 정렬할 수 있다(정렬은 표시용 — 순위는 정확도 기준). 데이터: merged 2,200 items.</p>
<div class="card"><h3 style="margin-top:0">비용 대비 정확도</h3>${scatter}<p class="small mut" style="margin-bottom:0">초록=1위 muse-ember-1.1 · 빨강=기존 운영 기본 gemma-4-31b-it · 보라=상위 5. 비용은 각 모델의 100장 총 OpenRouter usage. 1위 muse-ember($0.10)와 가성비 deepseek-v4.1-flash-1214($0.053)가 Pareto 우위.</p></div>
<div class="card" style="overflow-x:auto"><table class="tbl sortable" id="lbtbl"><thead><tr><th class="nosort">#</th><th>모델</th><th class="num">행 전체</th><th class="num">재현율</th><th class="num">정밀도</th><th class="num">종목명</th><th class="num">수량</th><th class="num">수익률</th><th class="num">부호</th><th class="num">평단</th><th class="num">해석</th><th class="num">완전</th><th class="num">오류</th><th class="num">지연</th><th class="num">비용/100장</th><th class="nosort" title="Artificial Analysis Intelligence Index (2026-12-22)">AA II</th></tr></thead><tbody>${lbRows}</tbody></table>
<p class="small mut" style="margin-bottom:0">• <b>오류</b>는 주로 추론형이 <code>max_tokens 8192</code>를 사고에 소진해 빈 응답·잘린 JSON이 된 경우(finish=length). • 평균 지연은 전 모델 3.1~4.8s로 OpenRouter 이미지 요청 자체의 하한이 지배. • AA 지능지수 = Artificial Analysis Intelligence Index (2026-12-22 페이지 스냅샷, 일부만 표기).</p></div>
<script>(()=>{const t=document.getElementById('lbtbl');if(!t)return;t.querySelectorAll('th:not(.nosort)').forEach((th,i)=>{th.addEventListener('click',()=>{const tb=t.tBodies[0];const rows=[...tb.rows];const asc=th.dataset.asc!=='1';th.dataset.asc=asc?'1':'0';rows.sort((a,b)=>{const ca=a.cells[i],cb=b.cells[i];const na=ca.dataset.sort!==undefined?Number(ca.dataset.sort):NaN;const nb=cb.dataset.sort!==undefined?Number(cb.dataset.sort):NaN;if(!isNaN(na)&&!isNaN(nb))return asc?na-nb:nb-na;return asc?ca.innerText.localeCompare(cb.innerText):cb.innerText.localeCompare(ca.innerText)});rows.forEach(r=>tb.appendChild(r))})})})();</script>`
  fs.writeFileSync(path.join(OUT, 'leaderboard.html'), layout({ title: '리더보드', active: 'leaderboard.html', body: lb }))

  // ── themes.html ──────────────────────────────────────────────────────────
  const themeHead = THEMES.map((t) => `<span class="pill" style="background:${t.color}1a;color:${t.color}">${t.key.toUpperCase()} ${t.name}</span>`).join('')
  const heatRows = ranked.map((m) => {
    const st = modelStats.get(m)!
    const cells = THEMES.map((t) => { const a = st.themes[t.key]; return `<td class="num" style="${heat(a.rowAccuracy)}">${pct(a.rowAccuracy)}</td>` }).join('')
    return `<tr><td>${rankBadge(rankOf.get(m)!)} ${modelLink(m)}</td>${cells}</tr>`
  }).join('')
  const themeBlocks = THEMES.map((t) => {
    const ids = sampleIds.filter((s) => s.startsWith(`adv-${t.key}-`))
    const best = [...ranked].map((m) => ({ m, v: modelStats.get(m)!.themes[t.key].rowAccuracy ?? 0 })).sort((a, b) => b.v - a.v)[0]
    return `<div class="card"><div style="display:flex;gap:12px;flex-wrap:wrap;align-items:baseline"><h3 style="margin:0;color:${t.color}">${t.key.toUpperCase()} · ${esc(t.name)}</h3><span class="small mut">${ids.length}장 · ${rowsOfTheme[t.key]}행 · 최고 ${esc(shortModel(best.m))} ${pct(best.v)}</span></div><p class="small" style="margin:6px 0 10px">${esc(t.desc)}</p><div class="thumbstrip">${ids.slice(0, 5).map((id) => `<a href="samples/${id}.html"><img src="assets/thumb/${id}.jpg" loading="lazy" alt="${id}"></a>`).join('')}</div><div class="small mut" style="margin-top:6px">${ids.slice(0, 5).join(' · ')} 외 ${Math.max(0, ids.length - 5)}장 — <a href="samples.html" data-theme-link>갤러리에서 보기</a></div></div>`
  }).join('')
  const tagsTable = (() => {
    const top = ranked.slice(0, 10)
    const allTags = Object.keys(TAG_DESC)
    const rows = top.map((m) => {
      const c = byModel.get(m)!.tagCounts ?? {}
      return `<tr><td>${modelLink(m)}</td>${allTags.map((t) => `<td class="num">${c[t] ? `<b>${c[t]}</b>` : '<span class="mut">0</span>'}</td>`).join('')}</tr>`
    }).join('')
    return `<div class="card" style="overflow-x:auto"><h3 style="margin-top:0">실패 태그 건수 — 상위 10 모델 (전체 100장)</h3><table class="tbl"><thead><tr><th>모델</th>${allTags.map((t) => `<th class="num" title="${esc(TAG_DESC[t])}">${t.replace(/_/g, ' ')}</th>`).join('')}</tr></thead><tbody>${rows}</tbody></table><div class="small mut" style="margin-top:8px">${allTags.map((t) => `<b>${t}</b> ${esc(TAG_DESC[t])}`).join(' · ')}</div></div>`
  })()
  const th = `<h1>테마별 정확도 · 실패 유형</h1><p class="mut">100장은 5개 생성기(에이전트) × 20장. 셀 색은 50%(빨강)→100%(초록).</p>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>모델</th>${THEMES.map((t) => `<th class="num" title="${esc(t.name)}">${t.key.toUpperCase()} ${esc(t.name)}</th>`).join('')}</tr></thead><tbody>${heatRows}</tbody></table></div>
<h2>테마 소개</h2>${themeBlocks}
<h2>실패 분류</h2>${tagsTable}`
  fs.writeFileSync(path.join(OUT, 'themes.html'), layout({ title: '테마·실패', active: 'themes.html', body: th }))

  // ── samples.html ─────────────────────────────────────────────────────────
  const bestBySample = new Map<string, { best: number; count: number; perfect: number }>()
  for (const id of sampleIds) {
    const items2 = items.filter((i) => i.sampleId === id)
    bestBySample.set(id, {
      best: Math.max(...items2.map((i) => i.summary.rowAccuracy ?? 0)),
      count: items2.length,
      perfect: items2.filter((i) => i.summary.perfectSamples === 1).length,
    })
  }
  const cards = sampleIds.map((id) => {
    const t = truthById.get(id)!; const th = themeOf(id); const b = bestBySample.get(id)!
    return `<a class="gcard" data-theme="${th.key}" data-id="${id}" href="samples/${id}.html"><div class="thumb"><img loading="lazy" src="assets/thumb/${id}.jpg" alt="${id}"></div><div class="meta"><div class="id">${id}</div><div class="sub">${esc(brokerName.get(t.broker) ?? t.broker)} · ${esc(t.screen ?? '')}</div><div class="sub"><span class="pill" style="background:${th.color}1a;color:${th.color};padding:1px 7px">${th.key.toUpperCase()}</span> ${t.rows.length}행 · 완전 ${b.perfect}/${b.count}</div></div></a>`
  }).join('')
  const gal = `<h1>샘플 갤러리 — 100장</h1><p class="mut">카드를 누르면 원본 이미지·정답·22개 모델의 판독 결과를 나란히 볼 수 있다. 썸네일은 상단만 잘라 보여준다(전체는 상세에서).</p>
<div class="toolbar"><button class="on" data-f="all">전체 100</button>${THEMES.map((t) => `<button data-f="${t.key}">${t.key.toUpperCase()} ${esc(t.name)} ${samplesOfTheme[t.key]}</button>`).join('')}<input id="q" placeholder="id · 증권사 검색"></div>
<div class="gallery" id="gal">${cards}</div>
<script>(()=>{const bs=[...document.querySelectorAll('.toolbar button')];const q=document.getElementById('q');const g=document.getElementById('gal');let f='all';const apply=()=>{const s=q.value.trim().toLowerCase();[...g.children].forEach(c=>{const ok=(f==='all'||c.dataset.theme===f)&&(!s||(c.dataset.id+' '+c.innerText).toLowerCase().includes(s));c.style.display=ok?'':'none'})};bs.forEach(b=>b.addEventListener('click',()=>{bs.forEach(x=>x.classList.remove('on'));b.classList.add('on');f=b.dataset.f;apply()}));q.addEventListener('input',apply);document.querySelectorAll('[data-theme-link]').forEach(a=>a.addEventListener('click',()=>{}));})();</script>`
  fs.writeFileSync(path.join(OUT, 'samples.html'), layout({ title: '샘플 갤러리', active: 'samples.html', body: gal }))

  // ── samples/<id>.html + data/samples/<id>.json + data/truth/<id>.json ────
  const SAMPLE_JS = `
const D = window.__SAMPLE__;
const byModel = new Map(D.models.map(m => [m.model, m]));
const tf = (r) => (r ? (r.averagePrice ? r.averagePrice : '') : '');
const tagPill = (t) => '<span class="pill bad" title="' + (D.tagDesc[t]||'') + '">' + t + '</span>';
function renderDetail(modelId) {
  const m = byModel.get(modelId); if (!m) return;
  document.querySelectorAll('#mtbl tbody tr').forEach(tr => tr.classList.toggle('sel', tr.dataset.model === modelId));
  const el = document.getElementById('detail');
  const hdr = '<div style="display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><h3 style="margin:0"><a href="../models/' + m.slug + '.html">' + m.model + '</a></h3>' +
    '<span class="pill ' + (m.status==='ok'?'ok':'bad') + '">' + (m.status==='ok' ? '성공' : '오류: ' + (m.error||'')) + '</span>' +
    (m.provider ? '<span class="pill gray">' + m.provider + '</span>' : '') +
    '<span class="small mut">' + m.latencyMs + 'ms · $' + (m.cost!=null?m.cost.toFixed(5):'-') + ' · in ' + (m.promptTokens??'-') + ' / out ' + (m.completionTokens??'-') + ' tok' + (m.finishReason ? ' · finish=' + m.finishReason : '') + '</span>' +
    '<span class="small"><b>행 정확도 ' + (m.rowAccuracy==null?'-':(m.rowAccuracy*100).toFixed(1)+'%') + '</b> (' + m.summary.matched + '/' + m.summary.truthRows + '행, 예측 ' + m.summary.predRows + ')</span>' +
    (m.pipeline ? '<span class="pill ' + (m.pipeline.validationError ? 'bad' : (m.pipeline.rowCorrect===m.pipeline.truthRows ? 'ok':'warn')) + '">파이프라인 종단 ' + m.pipeline.rowCorrect + '/' + m.pipeline.truthRows + ' · 저장행 ' + m.pipeline.finalRows + '</span>' : '') +
    '</div>';
  const rows = [];
  for (const rs of m.rowScores) {
    if (rs.truthIndex < 0) {
      const p = rs.predIndex!=null ? m.pred[rs.predIndex] : null;
      rows.push('<tr><td class="mut">허위</td><td colspan="3">' + (p ? p.name : '') + '</td><td>' + (p?p.quantity:'') + '</td><td>' + (p?p.profitRate:'') + '</td><td>' + (p?p.averagePrice:'') + '</td><td>' + rs.tags.map(tagPill).join(' ') + '</td></tr>');
      continue;
    }
    const t = D.truth[rs.truthIndex];
    const p = rs.predIndex!=null ? m.pred[rs.predIndex] : null;
    const cls = (ok, text) => ok===false ? '<span class="badcell">' + (text||'∅') + '</span>' : (text||'<span class="mut">—</span>');
    rows.push('<tr><td class="mut">' + (rs.truthIndex+1) + '</td>' +
      '<td>' + cls(rs.nameExact, p?p.name:'') + '</td>' +
      '<td class="num">' + cls(rs.quantityCorrect, p?p.quantity:'') + '</td>' +
      '<td class="num">' + cls(rs.profitRateCorrect, p?p.profitRate:'') + '</td>' +
      '<td class="num">' + (rs.averagePriceCorrect===null ? (p&&p.averagePrice?p.averagePrice:'') : cls(rs.averagePriceCorrect, p?p.averagePrice:'')) + '</td>' +
      '<td>' + (rs.tags.length ? rs.tags.map(tagPill).join(' ') : '<span class="pill ok">정확</span>') + '</td></tr>');
  }
  el.innerHTML = hdr + '<div style="overflow-x:auto;margin-top:8px"><table class="tbl truth"><thead><tr><th>#</th><th>종목명 (정답 → 예측)</th><th class="num">수량</th><th class="num">수익률</th><th class="num">평단</th><th>태그</th></tr></thead><tbody>' + rows.join('') + '</tbody></table></div>' +
    '<details style="margin-top:8px"><summary>예측 원문 rows (' + m.pred.length + ')</summary><pre class="json">' + JSON.stringify(m.pred, null, 1).replace(/</g,'&lt;') + '</pre></details>';
}
document.querySelectorAll('#mtbl tbody tr').forEach(tr => tr.addEventListener('click', () => { renderDetail(tr.dataset.model); if (window.innerWidth < 900) document.getElementById('detail').scrollIntoView({behavior:'smooth',block:'nearest'}); }));
const params = new URLSearchParams(location.search);
renderDetail(params.get('m') && byModel.has(params.get('m')) ? params.get('m') : D.models[0].model);
`
  for (let i = 0; i < sampleIds.length; i += 1) {
    const id = sampleIds[i]
    const t = truthById.get(id)!
    th: {
      const th = themeOf(id)
      const sitems = items.filter((it) => it.sampleId === id)
      const payload = {
        id, broker: t.broker, app: t.app ?? '', screen: t.screen ?? '', notes: t.notes ?? '', tags: t.tags ?? [], source: t.source ?? '',
        theme: th.key, themeName: th.name, tagDesc: TAG_DESC,
        truth: t.rows,
        models: ranked.map((m) => {
          const it = sitems.find((x) => x.model === m)!
          return {
            model: m, short: shortModel(m), slug: slug(m), rank: rankOf.get(m), status: it.request.status,
            error: it.request.error ?? null, provider: it.request.provider ?? null, latencyMs: it.request.latencyMs,
            cost: it.request.usage?.cost ?? null, promptTokens: it.request.usage?.promptTokens ?? null,
            completionTokens: it.request.usage?.completionTokens ?? null, finishReason: it.request.finishReason ?? null,
            rowAccuracy: it.summary.rowAccuracy,
            pipeline: (() => { const pr = pipeBySampleModel.get(`${id}|${m}`); return pr ? { rowCorrect: pr.rowCorrect, matched: pr.matched, truthRows: pr.truthRows, finalRows: pr.finalRows, validationError: pr.validationError, failureTags: pr.failureTags } : null })(),
            summary: { matched: it.summary.matched, truthRows: it.summary.truthRows, predRows: it.summary.predRows, perfectSamples: it.summary.perfectSamples, tagCounts: it.summary.tagCounts },
            rowScores: it.rowScores,
            pred: (it.resolved ?? []).map((r) => ({ name: r.name, quantity: r.quantity, profitRate: r.profitRate, averagePrice: r.averagePrice ?? '', code: r.code ?? '', ticker: r.ticker ?? '', resolvedCode: r.resolvedCode ?? '', resolvedTicker: r.resolvedTicker ?? '', resolvedName: r.resolvedName ?? '' })),
          }
        }),
      }
      fs.writeFileSync(path.join(OUT, 'data', 'samples', `${id}.json`), JSON.stringify(payload))
      fs.writeFileSync(path.join(OUT, 'data', 'truth', `${id}.json`), JSON.stringify({ id, broker: t.broker, rows: t.rows }, null, 1))

      const bInfo = brokerInfo.get(t.broker)
      const modelRows = payload.models.map((m) => {
        const tagCount = Object.values(m.summary.tagCounts ?? {}).reduce((s, v) => s + (v as number), 0)
        const pipe = m.pipeline
        const pipeCell = pipe ? `<span class="${pipe.rowCorrect === pipe.truthRows ? 'okcell' : ''}"><b>${pipe.rowCorrect}</b>/${pipe.truthRows}</span>` : '–'
        return `<tr data-model="${esc(m.model)}" style="cursor:pointer"><td class="num">${m.rank}</td><td><b>${esc(m.short)}</b>${tagCount ? ` <span class="small mut">${tagCount}✗</span>` : ''}</td><td class="num"><span class="bar ${(m.rowAccuracy ?? 0) >= 0.9 ? 'ok' : 'warn'}"><i style="width:${((m.rowAccuracy ?? 0) * 100).toFixed(1)}%"></i></span>${pct(m.rowAccuracy)}</td><td class="num" title="파이프라인 종단 정답/정답행">${pipeCell}</td><td>${m.status === 'ok' ? ((m.finishReason === 'length') ? '<span class="pill warn">len</span>' : '<span class="pill ok">ok</span>') : `<span class="pill bad">${esc(m.error ?? 'err')}</span>`}</td></tr>`
      }).join('')
      const truthRows = t.rows.map((r: any, idx: number) => `<tr><td class="mut">${idx + 1}</td><td><b>${esc(r.name)}</b></td><td class="mono">${esc(r.code ?? r.ticker ?? '')}</td><td class="num">${esc(r.quantity)}</td><td class="num">${esc(r.profitRate)}</td><td class="num">${esc(r.averagePrice ?? '—')}</td><td class="small mut">${r.distractors?.quantity ? esc(r.distractors.quantity.join(', ')) : ''}</td></tr>`).join('')
      const b = bestBySample.get(id)!
      const prevId = sampleIds[i - 1]; const nextId = sampleIds[i + 1]
      const body = `<div class="toc" style="margin-bottom:8px"><a href="../samples.html">← 갤러리</a>${prevId ? `<a href="${prevId}.html">← ${prevId}</a>` : ''}${nextId ? `<a href="${nextId}.html">${nextId} →</a>` : ''}</div>
<div class="sample-grid">
  <div class="shot"><div class="card tight"><a href="../assets/orig/${esc(t.image)}" target="_blank"><img src="../assets/full/${id}.jpg" alt="${id}"></a><div class="small mut" style="margin-top:6px">클릭하면 원본 ${esc(t.image)} 새 창 · <a href="../data/truth/${id}.json" target="_blank">정답 JSON</a></div></div></div>
  <div>
    <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center"><h1 style="margin:0">${id}</h1><span class="pill" style="background:${th.color}1a;color:${th.color}">${th.key.toUpperCase()} ${esc(th.name)}</span><span class="pill gray">${esc(brokerName.get(t.broker) ?? t.broker)}${bInfo?.app ? ' · ' + esc(bInfo.app) : ''}</span><span class="pill gray">${esc(t.screen ?? '')}</span></div>
    <p class="small mut" style="margin:6px 0">${esc(t.notes ?? '')}${t.tags ? ' · ' + t.tags.map((x) => `<span class="pill gray">${esc(x)}</span>`).join('') : ''}</p>
    <div class="grid g4" style="margin:10px 0">${statTile(String(t.rows.length), '정답 행')}${statTile(`${b.perfect}/${b.count}`, '완전 정답 모델')}${statTile(pct(b.best), '최고 모델 행 정확도')}${statTile('22', '실측 모델')}</div>
    <div class="card"><h3 style="margin-top:0">정답 라벨 (ground truth)</h3><div style="overflow-x:auto"><table class="tbl truth"><thead><tr><th>#</th><th>종목명</th><th>코드/티커</th><th class="num">수량</th><th class="num">수익률</th><th class="num">평단</th><th>미끼 숫자(오인 시 실패)</th></tr></thead><tbody>${truthRows}</tbody></table></div></div>
    <div class="card"><h3 style="margin-top:0">모델별 결과 — 모델을 클릭하면 행 단위 정오답</h3>
      <div class="result-grid">
        <div class="mlist" style="overflow-x:auto"><table class="tbl" id="mtbl"><thead><tr><th class="num">#</th><th>모델</th><th class="num">정확도</th><th class="num">파이프</th><th>상태</th></tr></thead><tbody>${modelRows}</tbody></table></div>
        <div id="detail"><div class="mut small" style="padding:10px">불러오는 중…</div></div>
      </div></div>
  </div>
</div>
<script>window.__SAMPLE__ = null;</script>
<script>
(async()=>{try{const r=await fetch('../data/samples/${id}.json'); window.__SAMPLE__=await r.json(); (0,eval)(document.getElementById('sample-js').textContent)}catch(e){document.getElementById('detail').innerHTML='<p class="mut">데이터를 불러오지 못했습니다: '+e+'</p>'}})();
</script><script type="text/plain" id="sample-js">${SAMPLE_JS.replace(/<\/script/gi, '<\\/script')}</script>`
      fs.writeFileSync(path.join(OUT, 'samples', `${id}.html`), layout({ title: `${id} · ${brokerName.get(t.broker) ?? t.broker}`, active: 'samples.html', prefix: '../', body }))
    }
  }

  // ── models/<slug>.html ───────────────────────────────────────────────────
  const tagOrder = Object.keys(TAG_DESC)
  for (const m of ranked) {
    const a = byModel.get(m)!
    const st = modelStats.get(m)!
    const rank = rankOf.get(m)!
    const themeRows = THEMES.map((t) => {
      const ta = st.themes[t.key]
      return `<tr><td><span class="pill" style="background:${t.color}1a;color:${t.color}">${t.key.toUpperCase()} ${esc(t.name)}</span></td><td class="num">${pct(ta?.rowAccuracy)}</td><td class="num">${pct(ta?.nameAccuracy)}</td><td class="num">${pct(ta?.signAccuracy)}</td><td class="num">${ta?.requestErrors ?? 0}</td><td class="num">${money(ta?.totalCost)}</td></tr>`
    }).join('')
    const tags = tagOrder.filter((t) => (a.tagCounts ?? {})[t] > 0).map((t) => `<tr><td class="mono">${t}</td><td class="num"><b>${a.tagCounts[t]}</b></td><td class="small mut">${esc(TAG_DESC[t])}</td></tr>`).join('') || '<tr><td colspan="3" class="mut">실패 태그 없음</td></tr>'
    const provRows = st.providers.map(([p, n]) => `<tr><td>${esc(p)}</td><td class="num">${n}</td></tr>`).join('')
    const errRows = st.errors.map((e) => `<tr><td><a href="../samples/${e.sampleId}.html">${e.sampleId}</a></td><td>${esc(e.error ?? '')}</td><td>${esc(e.finishReason ?? '')}</td><td>${esc(e.provider ?? '')}</td></tr>`).join('') || '<tr><td colspan="4" class="mut">오류 없음</td></tr>'
    const badRows = st.badSamples.map((b) => `<tr><td><a href="../samples/${b.sampleId}.html">${b.sampleId}</a></td><td class="num">${pct(b.rowAccuracy)}</td></tr>`).join('')
    const body = `<div class="toc"><a href="../leaderboard.html">← 리더보드</a></div>
<div style="display:flex;gap:12px;flex-wrap:wrap;align-items:center"><h1 style="margin:0">${rankBadge(rank)} ${esc(m)}</h1><span class="small mut">${esc(vendor(m))}</span></div>
<p class="mut small">Artificial Analysis Intelligence Index: ${esc(AA_INDEX[m] ?? '—')}</p>
<div class="grid g6">${statTile(pct(a.rowAccuracy), '행 전체 정확도')}${statTile(pct(a.rowRecall), '행 재현율')}${statTile(pct(a.nameAccuracy), '종목명')}${statTile(pct(a.signAccuracy), '부호')}${statTile(`${a.perfectSamples}/100`, '완전 정답')}${statTile(`${a.requestErrors}`, '요청 오류')}${statTile(((a.avgLatencyMs ?? 0) / 1000).toFixed(1) + 's', '평균 지연')}${statTile(money(a.totalCost), '비용 / 100장')}${statTile(pct(a.quantityAccuracy), '수량')}${statTile(pct(a.profitRateAccuracy), '수익률')}${statTile(pct(a.averagePriceAccuracy), '평단')}${statTile(pct(a.resolutionAccuracy), '종목 해석')}</div>
<div class="grid g2"><div class="card"><h3 style="margin-top:0">테마별</h3><table class="tbl"><thead><tr><th>테마</th><th class="num">행 전체</th><th class="num">종목명</th><th class="num">부호</th><th class="num">오류</th><th class="num">비용</th></tr></thead><tbody>${themeRows}</tbody></table></div>
<div class="card"><h3 style="margin-top:0">실패 태그 (100장 합계)</h3><table class="tbl"><thead><tr><th>태그</th><th class="num">건수</th><th>의미</th></tr></thead><tbody>${tags}</tbody></table></div></div>
<div class="grid g2"><div class="card"><h3 style="margin-top:0">공급자 분포 (성공 응답)</h3><table class="tbl"><thead><tr><th>공급자</th><th class="num">응답</th></tr></thead><tbody>${provRows}</tbody></table></div>
<div class="card"><h3 style="margin-top:0">오류 샘플 (${st.errors.length})</h3><table class="tbl"><thead><tr><th>샘플</th><th>오류</th><th>finish</th><th>공급자</th></tr></thead><tbody>${errRows}</tbody></table><h3>가장 약한 샘플</h3><table class="tbl"><thead><tr><th>샘플</th><th class="num">행 정확도</th></tr></thead><tbody>${badRows}</tbody></table></div></div>
<p class="small mut">전체 실패 사례는 <a href="../samples.html">샘플 갤러리</a>에서 샘플별로 확인.</p>`
    fs.writeFileSync(path.join(OUT, 'models', `${slug(m)}.html`), layout({ title: shortModel(m), active: 'leaderboard.html', prefix: '../', body }))
  }

  // ── pipeline.html (풀 파이프라인 종단 평가) ─────────────────────────────
  let pipelineHtml = ''
  if (pipeSummary.length > 0) {
    const PIPE_TAGS = ['OCR_MISSED','UNRESOLVED','AVG_PRICE_MISSING','NORMALIZE_FAILED','UPSTREAM_INCOMPLETE','WRONG_IDENTITY','QTY_WRONG','RATE_WRONG','AVG_PRICE_WRONG','EXTRA_FINAL_ROW','DROPPED_OTHER']
    const PIPE_TAG_DESC: Record<string,string> = {
      OCR_MISSED: 'OCR이 정답 행을 못 만듦', UNRESOLVED: '해석 실패(manual-required → 자동 적용 제외)', WRONG_IDENTITY: '다른 종목으로 해석',
      AVG_PRICE_MISSING: '평단 없음 + 시세 보강 실패로 merge 에러', NORMALIZE_FAILED: 'merge 정규화 실패(수량 등 결측)',
      UPSTREAM_INCOMPLETE: '검수 미확정 행', QTY_WRONG: '최종 행 수량 오답', RATE_WRONG: '최종 행 수익률 오답', AVG_PRICE_WRONG: '최종 행 평단 오답',
      EXTRA_FINAL_ROW: '정답에 없는 최종 행(오매칭 잔여)', DROPPED_OTHER: '기타 탈락',
    }
    const ocrE2E = new Map<string, number>()
    for (const m of results.models) {
      const its = items.filter((i) => i.model === m)
      const truthN = its.reduce((s2, i) => s2 + i.summary.truthRows, 0)
      const rc = its.reduce((s2, i) => s2 + (i.summary.rowAccuracy ?? 0) * i.summary.matched, 0)
      ocrE2E.set(m, truthN > 0 ? rc / truthN : 0)
    }
    const sortedPipe = [...pipeSummary].sort((a, b) => b.rowCorrect / b.truth - a.rowCorrect / a.truth)
    const pctf = (v: number) => `${(v * 100).toFixed(1)}%`
    const rows = sortedPipe.map((a, i) => {
      const cond = a.matched > 0 ? a.rowCorrect / a.matched : 0
      const delta = (a.rowCorrect / a.truth - (ocrE2E.get(a.model) ?? 0)) * 100
      return `<tr><td class="num">${i + 1}</td><td class="modelcell"><a href="models/${slug(a.model)}.html">${esc(a.model)}</a></td><td class="num" data-sort="${a.rowCorrect / a.truth}"><span class="bar ${a.rowCorrect / a.truth >= 0.9 ? 'ok' : 'warn'}"><i style="width:${(a.rowCorrect / a.truth * 100).toFixed(1)}%"></i></span><b>${pctf(a.rowCorrect / a.truth)}</b></td><td class="num">${pctf(a.matched / a.truth)}</td><td class="num">${pctf(a.matched / Math.max(a.matched + a.extra, 1))}</td><td class="num">${pctf(cond)}</td><td class="num">${pctf(a.identity / Math.max(a.matched, 1))}</td><td class="num">${pctf(a.qty / Math.max(a.matched, 1))}</td><td class="num">${pctf(a.rate / Math.max(a.matched, 1))}</td><td class="num">${pctf(a.avg / Math.max(a.matched, 1))}</td><td class="num">${a.perfect}/100</td><td class="num">${a.valFail}</td><td class="num">${delta >= 0 ? '+' : ''}${delta.toFixed(1)}pp</td></tr>`
    }).join('')
    const tagRows = sortedPipe.map((a) => `<tr><td><a href="models/${slug(a.model)}.html">${esc(shortModel(a.model))}</a></td>${PIPE_TAGS.map((t) => `<td class="num">${a.tags[t] ? `<b>${a.tags[t]}</b>` : '<span class="mut">0</span>'}</td>`).join('')}</tr>`).join('')
    const themeRows = sortedPipe.map((a) => {
      const cells = THEMES.map((t) => {
        let rc = 0; let tr = 0
        for (const id of sampleIds.filter((x) => x.startsWith(`adv-${t.key}-`))) {
          const pr = pipeBySampleModel.get(`${id}|${a.model}`)
          if (pr) { rc += pr.rowCorrect; tr += pr.truthRows }
        }
        const v = tr > 0 ? rc / tr : null
        return `<td class="num" style="${heat(v)}">${v === null ? '–' : pctf(v)}</td>`
      }).join('')
      return `<tr><td>${rankBadge(rankOf.get(a.model) ?? 99)} <a href="models/${slug(a.model)}.html">${esc(shortModel(a.model))}</a></td>${cells}</tr>`
    }).join('')
    pipelineHtml = `<h1>풀 파이프라인 평가 — OCR → 해석 → 검수 → 병합 → 저장 스키마</h1>
<p class="mut">OCR 모델의 "인식 정확도"가 아니라, 저장된 모델 응답 <code>rows</code>를 <b>프로덕션 파이프라인 코드</b>(origin/master 034bfd8)에 통과시켜 <b>최종 포트폴리오 저장 행</b>까지 살아남고 필드가 맞는지 측정했다. OpenRouter 재호출 없음(비용 0).</p>
<div class="card"><div class="small mono" style="line-height:1.8;white-space:normal">OCR rows → buildOcrSourceRows → toReviewRow → <b>POST /api/instruments/resolve</b>(핸들러 직접 호출: 3,483 유니크 행) → applyInstrumentResolutionResult → resolutionState==='resolved' → aggregateResolvedOcrReviewRows → fillMissingAveragePricesFromQuotes(정답 기반 시세 스텁) → markMissingAveragePriceErrors → buildMergeRowsFromReviewRows → buildAppliedPortfolioFromMergeRows → planPortfolioMerge → mapAppliedRowsToSaveRows → getPortfolioRowsValidationError</div></div>
<div class="callout ok"><b>요약</b> — 1위는 풀 파이프라인에서도 <b>meta/muse-ember-1.1 (종단 정답률 95.3%, 완전샘플 68/100, 저장 스키마 검증 실패 0)</b>. <b>저장 스키마 검증(getPortfolioRowsValidationError)은 전 모델·전 샘플 0 실패</b> — 문제는 스키마가 아니라 <b>어느 행이 살아남느냐</b>(해석 실패·빈 필드).</div>
<div class="card" style="overflow-x:auto"><table class="tbl sortable" id="pipetbl"><thead><tr><th class="nosort">#</th><th>모델</th><th class="num">종단 정답률</th><th class="num">최종 재현율</th><th class="num">최종 정밀도</th><th class="num">조건부 정확도</th><th class="num">ID</th><th class="num">수량</th><th class="num">수익률</th><th class="num">평단</th><th class="num">완전샘플</th><th class="num">검증실패</th><th class="num">OCR 대비</th></tr></thead><tbody>${rows}</tbody></table>
<p class="small mut" style="margin-bottom:0">종단 정답률 = 최종 적용 행 중 종목식별·수량·수익률·평단 모두 맞은 행 / 전체 정답 행(드롭=오답) · 최종 재현율 = 최종 포트폴리오에 살아남은 정답 행 / 전체 · 최종 정밀도 = 매칭된 최종 행 / 전체 최종 행 · 조건부 정확도 = 매칭된 최종 행 중 완전 정답 · OCR 대비 = 이전 OCR 단계의 같은 정의(rowCorrect/정답행) 대비 pp.</p></div>
<h2>실패 태그 — 어디서 행이 떨어지는가 (정답 행 기준)</h2>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>모델</th>${PIPE_TAGS.map((t) => `<th class="num" title="${esc(PIPE_TAG_DESC[t])}">${t}</th>`).join('')}</tr></thead><tbody>${tagRows}</tbody></table>
<div class="small mut" style="margin-top:8px">${PIPE_TAGS.map((t) => `<b>${t}</b> ${esc(PIPE_TAG_DESC[t])}`).join(' · ')}</div></div>
<h2>테마별 종단 정답률</h2>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>모델</th>${THEMES.map((t) => `<th class="num">${t.key.toUpperCase()} ${esc(t.name)}</th>`).join('')}</tr></thead><tbody>${themeRows}</tbody></table></div>
<div class="card"><h3 style="margin-top:0">핵심 해석</h3><ul style="margin:0;padding-left:18px" class="small">
<li><b>파이프라인은 오독보다 "해석 실패"에서 행을 버린다.</b> 상위 모델도 UNRESOLVED 17~33행(자동 적용 제외) · WRONG_IDENTITY 18~27행(1글자 오독 오해석·동명이인)이 손실 대부분 → 리졸버 보강(#417)이 함께 가야 한다.</li>
<li><b>빈 필드는 곧 행 삭제.</b> 이전 OCR 채점은 수량 <code>""</code>를 오답으로 세지 않았지만, 파이프라인은 merge-normalization-failed·merge-average-price-missing으로 행을 제외한다(예: adv-a-019 일부 모델이 수량 빈 문자열 반환).</li>
<li><b>평단 미표시 화면(agent-a 47행)은 시세 역산으로 통과</b> — 상위 모델 43~53행 자동 채움. 단 해석이 틀린 종목은 시세가 없어 탈락.</li>
<li><b>동명이인 함정</b>: F&amp;F(007700·383220) 코드 미표시 화면에서 리졸버가 007700을 골라 정답과 불일치(시세 미스→행 탈락).</li>
<li>시세는 정답 평단·수익률로 계산한 스텁(실제 시세 아님). 자세한 한계·재현: <a href="docs/adversarial-v1-pipeline-report-2026-12-23.md">풀 파이프라인 리포트</a> · 평가기 <code>benchmarks/ocr/pipeline/</code></li></ul></div>
<script>(()=>{const t=document.getElementById('pipetbl');if(!t)return;t.querySelectorAll('th:not(.nosort)').forEach((th,i)=>{th.addEventListener('click',()=>{const tb=t.tBodies[0];const rows=[...tb.rows];const asc=th.dataset.asc!=='1';th.dataset.asc=asc?'1':'0';rows.sort((a,b)=>{const ca=a.cells[i],cb=b.cells[i];const na=ca.dataset.sort!==undefined?Number(ca.dataset.sort):NaN;const nb=cb.dataset.sort!==undefined?Number(cb.dataset.sort):NaN;if(!isNaN(na)&&!isNaN(nb))return asc?na-nb:nb-na;return asc?ca.innerText.localeCompare(cb.innerText):cb.innerText.localeCompare(ca.innerText)});rows.forEach(r=>tb.appendChild(r))})})})();</script>`
    fs.writeFileSync(path.join(OUT, 'pipeline.html'), layout({ title: '풀 파이프라인', active: 'pipeline.html', body: pipelineHtml }))
  }

  // ── real.html (실제 증권사 앱 캡처) ─────────────────────────────────────
  let realHtml = ''
  if (realItems.length > 0 && realTruth.size > 0) {
    const realIds = [...new Set(realItems.map((i) => i.sampleId))].sort()
    const realAgg = new Map<string, Aggregate>()
    for (const m of realModels) realAgg.set(m, aggregate(realItems.filter((i) => i.model === m)))
    const realRanked = [...realModels].sort((a, b) => { const A = realAgg.get(a)!; const B = realAgg.get(b)!; return ((B.rowAccuracy ?? 0) - (A.rowAccuracy ?? 0)) || ((B.rowRecall ?? 0) - (A.rowRecall ?? 0)) || (B.perfectSamples - A.perfectSamples) })
    const realByKey = new Map<string, SampleScore>()
    for (const it of realItems) realByKey.set(`${it.sampleId}|${it.model}`, it)
    const rf = (v: number | null | undefined) => (v === null || v === undefined ? '–' : `${(v * 100).toFixed(1)}%`)
    const nReal = realIds.length
    const nRealRows = realIds.reduce((n, id) => n + (realTruth.get(id)?.rows.length ?? 0), 0)
    const realCost = realItems.reduce((n, i) => n + ((i.request.usage?.cost as number | undefined) ?? 0), 0)
    const realErrors = realItems.filter((i) => i.request.status === 'error').length
    const shinhanOk = new Map<string, { ok: number; err: number; vol: number; sign: number; rate: number }>()
    for (const m of realModels) {
      let ok = 0; let err = 0; let vol = 0; let sign = 0; let rate = 0
      for (const it of realItems) {
        if (it.model !== m || !it.sampleId.includes('shinhan')) continue
        if (it.request.status === 'error') { err += 1; continue }
        ok += Math.round((it.summary.rowAccuracy ?? 0) * it.summary.matched)
        for (const rs of it.rowScores) { const t = new Set(rs.tags); if (t.has('QTY_FROM_DISTRACTOR')) vol += 1; if (t.has('SIGN_FLIPPED')) sign += 1; if (t.has('RATE_WRONG')) rate += 1 }
      }
      shinhanOk.set(m, { ok, err, vol, sign, rate })
    }
    const ocrTable = realRanked.map((m, i) => {
      const a = realAgg.get(m)!
      const sh = shinhanOk.get(m)!
      const tag = m === 'meta/muse-ember-1.1' ? ' <span class="pill ok">채택</span>' : m === 'google/gemma-4-31b-it' ? ' <span class="pill warn">교체 전 기본</span>' : ''
      return `<tr><td class="num">${i + 1}</td><td class="modelcell"><a href="models/${slug(m)}.html">${esc(m)}</a>${tag}</td><td class="num"><span class="bar ${(a.rowAccuracy ?? 0) >= 0.9 ? 'ok' : 'warn'}"><i style="width:${((a.rowAccuracy ?? 0) * 100).toFixed(1)}%"></i></span><b>${rf(a.rowAccuracy)}</b></td><td class="num">${rf(a.rowRecall)}</td><td class="num">${rf(a.rowPrecision)}</td><td class="num">${rf(a.nameAccuracy)}</td><td class="num">${rf(a.quantityAccuracy)}</td><td class="num">${rf(a.profitRateAccuracy)}</td><td class="num">${rf(a.averagePriceAccuracy)}</td><td class="num">${rf(a.resolutionAccuracy)}</td><td class="num">${a.perfectSamples}/${nReal}</td><td class="num" style="${heat(sh.err ? null : sh.ok / 10)}"><b>${sh.ok}/10</b>${sh.err ? ` <span class="small mut">(${sh.err} err)</span>` : ''}</td><td class="num">${a.requestErrors}</td><td class="num">${money(a.totalCost)}</td></tr>`
    }).join('')
    const matrix = realRanked.map((m) => `<tr><td><a href="models/${slug(m)}.html">${esc(shortModel(m))}</a></td>${realIds.map((id) => { const it = realByKey.get(`${id}|${m}`); const ok = it?.request.status === 'ok'; const v = ok ? it!.summary.rowAccuracy : null; return `<td class="num" style="${heat(v)}" title="${it?.request.status === 'error' ? esc(it.request.error ?? 'error') : ''}">${v === null ? '–' : `${Math.round(v * 100)}%`}</td>` }).join('')}</tr>`).join('')
    const cards = realIds.map((id) => {
      const t = realTruth.get(id); if (!t) return ''
      const ext = path.extname(t.image)
      const rowsHtml = t.rows.map((r: any) => `<tr><td>${esc(r.name)}</td><td class="num">${esc(r.ticker ?? r.code ?? '–')}</td><td class="num">${r.quantityVisible === false ? '<span class="mut">미표시</span>' : esc(r.quantity)}</td><td class="num">${r.averagePrice !== undefined ? esc(r.averagePrice) : '<span class="mut">없음</span>'}</td><td class="num">${esc(r.profitRate)}%</td></tr>`).join('')
      const perfectModels = realModels.filter((m) => { const it = realByKey.get(`${id}|${m}`); return it?.request.status === 'ok' && it.summary.rowAccuracy === 1 && it.summary.matched === it.summary.truthRows }).length
      const captureModels = realModels.map((m) => {
        const it = realByKey.get(`${id}|${m}`)
        const pr = realFinalPipeBySampleModel.get(`${id}|${m}`)
        const ok = it?.request.status === 'ok'
        return { m, it, pr, ok, acc: ok ? it!.summary.rowAccuracy : null }
      }).sort((a, b) => ((b.acc ?? -1) - (a.acc ?? -1)) || ((b.it?.summary.matched ?? 0) - (a.it?.summary.matched ?? 0)) || a.m.localeCompare(b.m))
      const captureModelRows = captureModels.map((r, i) => `<tr><td class="num">${i + 1}</td><td><a href="models/${slug(r.m)}.html">${esc(shortModel(r.m))}</a></td><td class="num" style="${heat(r.acc)}"><b>${rf(r.acc)}</b></td><td class="num">${r.ok ? `${r.it!.summary.matched}/${r.it!.summary.truthRows}` : '–'}</td><td class="num">${r.pr ? `${r.pr.rowCorrect}/${r.pr.truthRows}` : '–'}</td><td>${r.ok ? '<span class="pill ok">ok</span>' : `<span class="pill bad">오류</span>`}</td></tr>`).join('')
      const modelTable = `<details open><summary>모델별 정답률 — 이 캡처 (${realModels.length}모델)</summary><div style="overflow-x:auto;margin-top:6px"><table class="tbl" style="margin-top:0"><thead><tr><th class="num">#</th><th>모델</th><th class="num">정답률</th><th class="num">맞힌 행</th><th class="num">파이프라인</th><th>상태</th></tr></thead><tbody>${captureModelRows}</tbody></table></div><p class="small mut" style="margin:4px 0 0">정답률 = OCR 행 정확도(매칭 행 중 정답). 맞힌 행 = 정답 행/전체 정답 행. 파이프라인 = PR #425 리졸버+유니버스 갱신 후 종단 정답 행/정답 행.</p></details>`
      return `<div class="card"><div style="display:flex;gap:14px;flex-wrap:wrap"><a href="assets/orig/${id}${ext}" target="_blank" style="flex:0 0 150px"><img src="assets/thumb/${id}.jpg" style="width:150px;border-radius:10px;border:1px solid var(--line);display:block"></a><div style="flex:1;min-width:300px"><div><b>${id}</b> · ${esc(brokerName.get(t.broker) ?? t.broker)}${t.app ? ` · ${esc(t.app)}` : ''} · ${esc(t.screen ?? '')} <span class="small mut">· 완전정답 모델 ${perfectModels}/${realModels.length}</span></div><div class="small mut" style="margin:4px 0 6px">${esc(t.notes ?? '')}</div><details ${t.rows.length <= 3 ? 'open' : ''}><summary>정답 행 ${t.rows.length}개 · 원본/정답 JSON</summary><table class="tbl" style="margin-top:6px"><thead><tr><th>종목명</th><th class="num">코드/티커</th><th class="num">수량</th><th class="num">평단</th><th class="num">수익률</th></tr></thead><tbody>${rowsHtml}</tbody></table><div class="small mut" style="margin-top:4px"><a href="assets/orig/${id}${ext}" target="_blank">원본 이미지</a> · <a href="data/truth/${id}.json" target="_blank">정답 JSON</a></div></details>${modelTable}</div></div></div>`
    }).join('')
    const realOcrE2E = new Map<string, number>()
    for (const m of realModels) {
      const its = realItems.filter((i) => i.model === m)
      const truthN = its.reduce((s2, i) => s2 + i.summary.truthRows, 0)
      const rc = its.reduce((s2, i) => s2 + (i.summary.rowAccuracy ?? 0) * i.summary.matched, 0)
      realOcrE2E.set(m, truthN > 0 ? rc / truthN : 0)
    }
    const RP_TAGS = ['OCR_MISSED','UNRESOLVED','AVG_PRICE_MISSING','NORMALIZE_FAILED','WRONG_IDENTITY','QTY_WRONG','RATE_WRONG','AVG_PRICE_WRONG','EXTRA_FINAL_ROW','DROPPED_OTHER']
    const codeBy = new Map(realPipeCode.map((a) => [a.model, a]))
    const realSortedPipe = [...realPipeSummary].sort((a, b) => ((codeBy.get(b.model)?.rowCorrect ?? b.rowCorrect) / b.truth) - ((codeBy.get(a.model)?.rowCorrect ?? a.rowCorrect) / a.truth))
    const expTotal = realPipeSummary[0]?.truth ?? 0
    const rpRows = realSortedPipe.map((a, i) => {
      const c = codeBy.get(a.model)
      const cond = a.matched > 0 ? a.rowCorrect / a.matched : 0
      const base = a.rowCorrect / a.truth
      const now = c ? c.rowCorrect / c.truth : base
      return `<tr><td class="num">${i + 1}</td><td class="modelcell"><a href="models/${slug(a.model)}.html">${esc(a.model)}</a></td><td class="num">${rf(base)}</td><td class="num"><span class="bar ${now >= 0.9 ? 'ok' : 'warn'}"><i style="width:${(now * 100).toFixed(1)}%"></i></span><b>${rf(now)}</b> <span class="small mut">(${c?.rowCorrect ?? a.rowCorrect}/${expTotal})</span></td><td class="num">${now - base > 0.0001 ? `<b style="color:var(--ok)">+${((now - base) * 100).toFixed(1)}pp</b>` : '<span class="mut">–</span>'}</td><td class="num">${rf(cond)}</td><td class="num">${rf(a.identity / Math.max(a.matched, 1))}</td><td class="num">${rf(a.qty / Math.max(a.matched, 1))}</td><td class="num">${rf(a.rate / Math.max(a.matched, 1))}</td><td class="num">${rf(a.avg / Math.max(a.matched, 1))}</td><td class="num">${a.perfect}${c && c.perfect !== a.perfect ? `→${c.perfect}` : ''}/${nReal}</td><td class="num">${a.hybrid ?? 0}${c ? `→${c.hybrid ?? 0}` : ''}</td><td class="num">${a.tags.UNRESOLVED ?? 0}${c ? `→${c.tags.UNRESOLVED ?? 0}` : ''}</td><td class="num">${a.tags.WRONG_IDENTITY ?? 0}${c ? `→${c.tags.WRONG_IDENTITY ?? 0}` : ''}</td></tr>`
    }).join('')
    const rpTags = realSortedPipe.map((a) => `<tr><td><a href="models/${slug(a.model)}.html">${esc(shortModel(a.model))}</a></td>${RP_TAGS.map((t) => `<td class="num">${a.tags[t] ? `<b>${a.tags[t]}</b>` : '<span class="mut">0</span>'}</td>`).join('')}</tr>`).join('')
    const topOcr = realRanked[0]
    const topPipe = realSortedPipe[0]?.model
    const gfl = shinhanOk.get('google/gemini-3.5-flash-lite')!
    const gem = shinhanOk.get('google/gemma-4-31b-it')!
    const muse = shinhanOk.get('meta/muse-ember-1.1')!
    const top9 = realModels.filter((m) => (shinhanOk.get(m)!.ok) >= 9).length
    realHtml = `<h1>실제 증권사 앱 캡처 — ${nReal}장 × ${realModels.length}모델</h1>
<p class="mut">사용자가 직접 제공한 실제 MTS 캡처 <b>${nReal}장(${nRealRows}행)</b>(키움·NH나무·토스·신한 + 미상 6장)으로 같은 OCR 벤치마크와 풀 파이프라인 종단 평가를 돌렸다. 수량 열이 없는 화면·동명 중복 행(계좌별 삼성전자)·해외 원/외화 두 벌 수익률·저해상도(328px)·말줄임 이름·<b>신한의 거래량 강조·당일등락률과 보유수익률 공존 카드</b>가 실제로 들어 있다. OpenRouter 1회 실측 ≈ ${money(realCost)}.</p>
<div class="callout ok"><b>요약</b> — OCR 행 정확도 1위 <b>${esc(topOcr)}</b> ${rf(realAgg.get(topOcr)!.rowAccuracy)}. 풀 파이프라인(PR #425 리졸버 + #426·#427 유니버스 갱신 적용, 기대 보유 ${expTotal}개) 1위 <b>${esc(topPipe ?? '-')}</b> ${rf(realSortedPipe[0] ? (codeBy.get(realSortedPipe[0].model)?.rowCorrect ?? 0) / expTotal : 0)}. <b>신한 2장(10행)이 모델을 가른다</b>: 상위 ${top9}개 모델 9/10 ↔ 깨끗한 9장 공동 1위였던 <b>gemini-3.5-flash-lite ${gfl.ok}/10</b>(10행 전부 거래량을 보유수량으로 오독) · 교체 전 기본 <b>gemma-4-31b ${gem.ok}/10</b>.</div>
<h2>캡처 ${nReal}장 · 정답</h2>
${cards}
<h2>OCR 결과 (${realModels.length}모델)</h2>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th class="num">#</th><th>모델</th><th class="num">행 정확도</th><th class="num">재현율</th><th class="num">정밀도</th><th class="num">종목명</th><th class="num">수량</th><th class="num">수익률</th><th class="num">평단</th><th class="num">종목해석</th><th class="num">완전샘플</th><th class="num" title="신한 SOL증권 2장(10행) 행 정확도 — 거래량·등락률 함정">신한 10행</th><th class="num">오류</th><th class="num">비용</th></tr></thead><tbody>${ocrTable}</tbody></table>
<p class="small mut" style="margin-bottom:0">필드별 정확도는 그 필드를 채점할 수 있는 배정 행 기준(수량 미표시 4행·평단 미표시 행은 분모 제외). 1회 실행 — 빈 응답 오류 ${realErrors}/${realItems.length}(추론형 모델의 토큰 소진, 신한 카드에서 집중).</p></div>
<h2>샘플 × 모델 행 정확도</h2>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>모델</th>${realIds.map((id) => `<th class="num">${id.replace('real-', '')}</th>`).join('')}</tr></thead><tbody>${matrix}</tbody></table></div>
<h2>풀 파이프라인 종단 — 운영 코드(기준선) → <b>PR #425 리졸버 + #426·#427 유니버스 갱신</b>(2026-12-23 운영 배포)</h2>
<div class="callout bad"><b>운영 파이프라인 결함(신한 캡처로 발견)</b> — ① <code>/api/instruments/resolve</code> 는 <b>VLM이 읽은 종목코드(<code>row.code</code>)를 어느 조회에도 쓰지 않는다</b>(<code>resolvedCode → resolvedTicker → name</code>만). ② 이름_lookup이 실패한 한국 행은 미국 퍼지 티커맵(가시 임계 0.65)으로 넘어가 첫 후보가 자동 확정된다 → <code>HT로보틱스</code>(396300, 개명 전 이름만 유니버스에 있음)가 <b><code>DUKE Robotics Corp.</code>(DUKR)</b>로 저장되고 최종 행에 <b>한국 코드+미국 티커가 함께</b> 남는다(하이브리드 행, 저장 검증은 통과). 상위 6개 모델 전부 1건.</div>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th class="num">#</th><th>모델</th><th class="num">운영 코드</th><th class="num">리졸버+유니버스</th><th class="num">변화</th><th class="num">조건부</th><th class="num">ID</th><th class="num">수량</th><th class="num">수익률</th><th class="num">평단</th><th class="num">완전샘플</th><th class="num">하이브리드 행</th><th class="num">미해석</th><th class="num">오매칭</th></tr></thead><tbody>${rpRows}</tbody></table>
<p class="small mut" style="margin-bottom:0"><b>PR #425</b>(리졸버, 17:39 KST): 이름 실패 시 화면 코드/티커 정확 일치, 동명이인 코드 우선, 한국 코드 행은 미국 퍼지 후보 금지, 해석된 행은 해석 식별자만 사용 → 실캡처 65.3% → 68.6%. <b>PR #426·#427</b>(유니버스 16,147 → 23,398종, 19:04 KST): KRX KIND 현재 상호(개명 457건 반영)·SPAC·폐지 이력, 네이버 ETF/ETN 전체 이름, SEC+한국어 별칭 8,181종, Nasdaq Trader 미국 ETF 5,889종(SOXL·TQQQ) → 실캡처 <b>72.9%</b>(muse-ember <b>31/31</b>), 하이브리드 0, 오매칭 52 → 7. 합성 22모델 평균 79.0% → 83.0%. 기대 보유 = ${nRealRows}행 중 수량 미표시 4행·코드/티커 미상 3행 제외, 동일 코드 3행(삼성전자 현금/대출)은 프로덕션 집계로 1보유 합산 → <b>${expTotal}보유</b>. 약한 모델의 오답 증가는 전에 미해석으로 버려지던 행이 살아나면서 그 모델의 OCR 오독이 드러난 것.</p></div>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>모델</th>${RP_TAGS.map((t) => `<th class="num">${t}</th>`).join('')}</tr></thead><tbody>${rpTags}</tbody></table><p class="small mut">태그는 운영 코드(기준선) 기준.</p></div>
<div class="card"><h3 style="margin-top:0">실제 캡처에서 드러난 것</h3><ul style="margin:0;padding-left:18px" class="small">
<li><b>신한 2장이 서열을 갈랐다</b> — 카드마다 거래량(큰 글씨 "N주")·당일등락률(빨강 양수)·보유 수익률(파랑 음수)이 공존. 채택 모델 <b>muse-ember ${muse.ok}/10</b>(잃은 1행은 유니버스에 없는 SPAC), deepseek-1214·mistral-5-flash·inkling-2-small·gpt-6-luna도 9/10. <b>gemini-3.5-flash-lite ${gfl.ok}/10</b>(거래량→수량 10행 전부), <b>gemma-4-31b ${gem.ok}/10</b>(2번 화면을 거래량=수량·등락률=수익률·현재가=평단으로 통째로 뒤집어 읽음). 깨끗한 9장만 봤다면 gemini-flash-lite를 채택했을 것이다.</li>
<li><b>리졸버가 종목코드를 무시 → PR #425로 수정·배포</b> — 합성 1,995건의 미해석 중 769건이 "코드가 화면에 보이고 모델도 정확히 읽은" 행. 적용 후 합성 muse-ember 95.3% → <b>96.5%(완전샘플 68 → 78)</b>, 22모델 평균 +3.9pp, 하이브리드 행 309 → 0.</li>
<li><b>유니버스 갱신(#426·#427)으로 해결:</b> SPAC <code>0205H0</code>·<code>SOXL</code>(미국 ETF 5,889종 추가)·<code>비올</code>(폐지 이력)·<code>HT로보틱스</code>(개명 457건: 현재 상호 정본+옛 상호 별칭). 빌드 OOM 교훈: 큰 JSON은 TS 정적 import 금지(런타임 fs 로드), runner에 <code>src/lib/data</code> 복사(크롤러 ETF/ETN 타입 맵 잠복 결함도 해소).</li>
<li><b>추론형 모델의 토큰 소진</b> — 신한 카드(숫자 밀집)에서 <code>finish=length</code> 빈 응답 집중: inkling-2-mini·deepseek-v4-flash-vision-exp 2장 모두 실패. 운영에선 폴백 체인이 받아야 하는 구간.</li>
<li><b>저해상도 NH나무(328px):</b> '대우건설'·'대우위니아'·수량 3,500 등으로 오독하는 모델 다수. <b>동명 중복(계좌별 삼성전자 3행)</b>은 프로덕션 집계가 수량 1,850·평단 43,937의 1보유로 합산 — 정상.</li>
<li><b>스키마 검증 실패 1건:</b> qwen3.5-9b가 평가금액을 수량으로 오독 → <code>evaluation_amount</code> 상한 초과로 저장 거부. 자세한 것: <a href="docs/real-captures-report-2026-12-23.md">실제 캡처 리포트</a></li></ul></div>`
    fs.writeFileSync(path.join(OUT, 'real.html'), layout({ title: '실제 증권사 앱 캡처', active: 'real.html', body: realHtml }))
  }

  // ── method.html ──────────────────────────────────────────────────────────
  const modelTable = ranked.map((m, i) => `<tr><td class="num">${i + 1}</td><td><a href="models/${slug(m)}.html">${esc(m)}</a></td><td class="num">${pct(byModel.get(m)!.rowAccuracy)}</td><td class="num">${money(byModel.get(m)!.totalCost)}</td><td class="small" title="${esc(AA_INDEX[m] ?? '')}">${esc((AA_INDEX[m] ?? '—').split(' ')[0])}</td></tr>`).join('')
  const method = `<h1>방법론 (method)</h1>
<h2>질문과 설계</h2><p>2026-12-22 회의의 "이상한 구조를 수백 개 만들어 VLM을 돌려보고 가장 잘 읽는 모델을 채용하자"를 실행한 실험. 실제 앱 캡처 대신 <b>합성 스크린샷 100장</b>(5테마 × 20장, 1,142행, 증권사 id 13개)을 만들고, 운영 <code>/api/ocr</code>의 <b>같은 프롬프트</b>(<code>promptHash ${esc(results.promptHash)}</code>)·스키마·파서·종목 해석(티커맵+로컬 유니버스)을 호출해 22개 저가 VLM을 측정했다.</p>
<div class="grid g4">${statTile(String(sampleIds.length), '합성 화면')}${statTile(String(totalRows), '정답 행')}${statTile(String(results.models.length), '모델')}${statTile(String(items.length), '응답 (100×22)')}</div>
<h2>테스트셋 5테마</h2><table class="tbl"><thead><tr><th>테마</th><th class="num">장</th><th class="num">행</th><th>생성기</th><th>내용</th></tr></thead><tbody>${THEMES.map((t) => `<tr><td><b style="color:${t.color}">${t.key.toUpperCase()} ${esc(t.name)}</b></td><td class="num">${samplesOfTheme[t.key]}</td><td class="num">${rowsOfTheme[t.key]}</td><td class="mono">benchmarks/ocr/tools/adversarial/agent-${t.key}.py</td><td class="small">${esc(t.desc)}</td></tr>`).join('')}</tbody></table>
<p class="small mut">생성: 서브에이전트 5명(딥시크 에코)이 테마별 생성 스크립트를 작성·실행(각 20장) — agent-a는 지연으로 리드가 작성. 정답은 그리기에 쓴 변수에서 직접 생성하며(수익률 자릿수=그린 자릿수), <code>distractors</code>에 비(非)보유수량 숫자(거래량·거래대금·현재가·평가금액 등)를 기재. 고정 seed 재현 가능, dataset 검증 error 0·warning 0. 생성 중 발견한 adv-a-014 가독성 버그(다크 배경 검은 글씨 → 전 모델 0행)는 라이트 테마로 재렌더 후 재측정.</p>
<h2>채점 정의</h2><table class="tbl"><thead><tr><th>지표</th><th>정의</th></tr></thead><tbody>
<tr><td><b>행 전체 정확도</b></td><td>배정된 정답 행 중 <b>종목명·수량·수익률(·화면에 보인 평단)</b>가 모두 맞은 비율 (핵심 지표)</td></tr>
<tr><td>행 재현율 / 정밀도</td><td>배정된 행 / 전체 정답 행 · 배정된 행 / 전체 예측 행 (누락·허위 행 감점)</td></tr>
<tr><td>필드별 정확도</td><td>배정된 행 기준 — 종목명(정규화 일치), 수량(프로덕션 parseOcrNumber), 수익률(±0.005pp), 부호(색상-only는 정답 색 기준), 평단(0.1% 허용), 종목 해석(코드/티커 일치)</td></tr>
<tr><td>행 배정</td><td>코드/티커/해석 결과 일치 > 종목명 자모 레벤슈타인 유사도(≥0.7). 한 글자 오독은 같은 행 + NAME_WRONG</td></tr>
<tr><td>실패 태그</td><td>${Object.entries(TAG_DESC).map(([k, v]) => `<b>${k}</b> ${esc(v)}`).join(' · ')}</td></tr></tbody></table>
<h2>실행</h2><ul>
<li>OpenRouter(자루 KR 키), 2단계 퍼널: ① 40장(테마별 8장) × 22모델 → ② 100장 × 22모델(누적). 응답 캐시(요청 해시)로 재실행 무비용.</li>
<li>응답 2,200건 · 모델×100장 비용 합계 <b>$${totalCostSum.toFixed(2)}</b> · OpenRouter key 실지출 <b>$2.79</b>(스모크·재시도 포함, 한도 $3). 평균 지연 3.1~4.8s.</li>
<li>실행: <code>npx tsx benchmarks/ocr/cli.ts run --dir benchmarks/ocr/dataset/adversarial-v1 --models …</code> · 분할 결과 합치기: <code>benchmarks/ocr/tools/merge_runs.mts</code></li></ul>
<h2>모델 목록과 Artificial Analysis</h2><p class="small mut">Artificial Analysis Intelligence Index(2026-12-22 페이지 스냅샷)에서 소형·오픈웨이트 상위 및 저가 VLM을 후보로 골랐고, 사용자 지목 계열(DeepSeek V4.1 Flash, Inkling, Qwen, Muse Ember/Glimmer, Mistral, GPT-5 nano·GPT-6 Luna, Gemini 3.5 Flash Lite, Gemma 4)을 포함했다.</p>
<div class="card" style="overflow-x:auto"><table class="tbl"><thead><tr><th>#</th><th>모델</th><th class="num">행 전체</th><th class="num">비용/100장</th><th>AA Intelligence Index</th></tr></thead><tbody>${modelTable}</tbody></table></div>
<h2>한계와 부산물</h2><ul>
<li>합성 이미지다(실제 앱 픽셀·폰트 래스터·약관 문구 아님). 실제 캡처로 재검증 필요(<code>dataset/real/</code>, #418).</li>
<li>1회 실행(<code>--repeat</code> 없음) — 공급자 라우팅 변동이 큰 모델(deepseek 12곳·gemma 14곳)은 추가 반복 필요.</li>
<li>추론형 모델이 <code>max_tokens 8192</code>를 사고에 소진해 빈 응답·잘린 JSON(finish=length)이 발생 — muse-ember 2, inkling-small 2, deepseek-1214 2, qwen flash 3, gpt-5-nano 7, deepseek-vision-exp 9.</li>
<li><b>발견 버그</b>: <code>hangul-util@1.0.0</code> 거리 캐시 <code>memo</code> 무제한 누적 → 장시간 프로세스에서 리졸버 <code>RangeError: Too many properties to enumerate</code> (이슈 #424). 벤치 실행은 로컬 node_modules 사본에 상한 가드 패치 후 진행.</li>
<li>결과로 기본 OCR 모델을 <code>meta/muse-ember-1.1</code>로 교체(PR #423, 폴백 deepseek-v4.1-flash-1214·muse-glimmer-1.5·gpt-6-luna·qwen3.8-flash).</li></ul>
<h2>파일</h2><ul class="small">
<li>데이터셋 <code>benchmarks/ocr/dataset/adversarial-v1/</code> (agent-a..e) · 생성기 <code>benchmarks/ocr/tools/adversarial/agent-{a..e}.py</code> · <a href="docs/dataset-README.md">README</a></li>
<li>리포트 <a href="docs/adversarial-v1-report-2026-12-23.md">요약</a> · <a href="docs/adversarial-v1-report-detail-2026-12-23.md">상세(모델×증권사·실패 사례)</a> · 원본 <code>artifacts/ocr-bench/adversarial-v1-full/</code></li>
<li>풀 파이프라인 평가 <a href="docs/adversarial-v1-pipeline-report-2026-12-23.md">리포트</a> · 평가기 <code>benchmarks/ocr/pipeline/</code></li>
<li>실제 증권사 앱 캡처 11장 <a href="docs/real-captures-report-2026-12-23.md">리포트</a> · 데이터셋 <code>benchmarks/ocr/dataset/real/</code> · 원본 <code>artifacts/ocr-bench/real-captures-2026-12-23/</code>·<code>real-pipeline-2026-12-23/</code></li>
<li>이 사이트 생성기 <code>benchmarks/ocr/site/build_site.ts</code> · 서버 <code>serve.mjs</code></li></ul>`
  fs.writeFileSync(path.join(OUT, 'method.html'), layout({ title: '방법론', active: 'method.html', body: method }))

  console.log(`built site → ${OUT}`)
  console.log(`models=${ranked.length} samples=${sampleIds.length} rows=${totalRows} cost=$${totalCostSum.toFixed(2)} overall=${pct(overview.rowAccuracy)}`)
}

main().catch((e) => { console.error(e); process.exit(1) })
