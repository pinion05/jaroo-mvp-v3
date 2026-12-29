#!/usr/bin/env node
/**
 * blackbox-skeleton-reveal-v2.cjs
 * ============================================================================
 * jaroo 운영(jaroo.kr) "분석한 결과를 그대로 보여드려요" 결과 공개/하이드레이션 화면
 * — AI 위원 스캘레톤 하드딜레이 블랙박스 TC 측정 하네스 (v2)
 *
 * 블랙박스 원칙: 제품 소스(src/, packages/)를 읽지 않는다. 판정은 실제 브라우저에서
 * 관찰되는 DOM·화면·타이밍만으로 한다. 검출 토큰은 화면에 실제 노출되는 문구 그대로.
 *
 * 측정 대상 유저 리포트 (2026-11-13, 박명철):
 *   "분석한 결과를 그대로 보여드려요 화면일 때 모든 목록 컴포넌트가 렌더링되기 전에
 *    (하드딜레이) AI 위원 스캘레톤이 뜬다"
 *
 * 기법 (전 라운드 scripts/blackbox-skeleton-choreography.cjs의 500ms 폴링을 계승·고해상화):
 *   - 원시 CDP(websocket) 1개 접속 + Page.addScriptToEvaluateOnNewDocument 로
 *     문서 시작점부터 페이지 내 레코더 주입(전체 리로드에서도 생존).
 *   - 레코더: MutationObserver + setTimeout(16ms) coalescing 스냅샷 —
 *     컴포넌트 플래그(배지/가격/브리핑/팀1~3/원금회수/AI종합결론/재분석/대기/빈상태),
 *     스켈레톤 DOM/페인팅/뷰포트가시 수, 경로, 문구 다이제스트.
 *   - 진입: 기록(/mypage/history) 항목 버튼(class*=recBtn 만 허용 — "다시 분석하기"
 *     유료 버튼 오클릭 방지) 합성 클릭 → SPA 라우트 전환 하이드레이션 기록.
 *   - 전환 순간 Page.captureScreenshot 프레임(~110ms 간격) 시각 증거.
 *   - 정착 후 스켈레톤 잔존 관찰 + elementFromPoint 폐쇄(가림) 검증.
 *   - 크레딧 가드: 런 전후 /api/payments/me balance 비교, 변동 시 즉시 중단.
 *
 * ⚠ 철칙: 관찰만 한다. 유료 재실행("다시 분석하기")은 절대 클릭하지 않는다.
 *    로그아웃·계정 변경 없음. 페이지 이동·새로고침만.
 *
 * 사용법:
 *   node scripts/blackbox-skeleton-reveal-v2.cjs health
 *   node scripts/blackbox-skeleton-reveal-v2.cjs run [--runs 3] [--stock 미래에셋생명]
 *   node scripts/blackbox-skeleton-reveal-v2.cjs analyze <evidence.jsonl>
 *
 * 환경변수:
 *   BB_TAB_ID   (선택) 사용할 CDP 타깃 id. 미지정 시 URL이 jaroo.kr 인 page 타깃 자동 선택.
 *   BB_CDP_PORT (선택) 기본 9222.
 *
 * 산출: docs/tc/skeleton-evidence-v2/<runId>.jsonl (+ 동명 -summary.json, frames/*.jpg)
 * ============================================================================
 */

'use strict';

const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.env.BB_CDP_PORT || '9222', 10);
const HTTP = `http://127.0.0.1:${PORT}`;
const BASE = 'https://jaroo.kr';
const EVIDENCE_DIR = path.resolve(__dirname, '..', 'docs', 'tc', 'skeleton-evidence-v2');
const COALESCE_MS = 16;          // 페이지 내 스냅샷 coalescing (60fps급 해상도)
const FRAME_SPAN_MS = 3500;      // 전환 직후 프레임 캡처 창
const FRAME_EVERY_MS = 110;      // 프레임 간격
const SETTLE_QUIET_MS = 2500;    // 샘플 정지 판정 조용 창
const RESIDUAL_MS = 10000;       // 정착 후 잔존 관찰
const HARD_DELAY_FAIL_MS = 500;  // 하드딜레이 FAIL 임계 (TC 문서 명세)
const RESIDUAL_FAIL_MS = 2000;   // 전 컴포넌트 도착 후 스켈레톤 잔존 FAIL 임계
const BALANCEGuard = true;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const jlog = (o) => console.log(JSON.stringify(o));

// ----------------------------- 원시 CDP 클라이언트 ---------------------------
class CDP {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.id = 1;
    this.pend = new Map();
    this.onEvent = new Map(); // method -> fn(params)
  }
  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((res, rej) => {
      this.ws.addEventListener('open', res, { once: true });
      this.ws.addEventListener('error', () => rej(new Error('ws open fail: ' + this.wsUrl)), { once: true });
    });
    this.ws.addEventListener('message', (ev) => {
      let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
      if (m.id && this.pend.has(m.id)) {
        const { res, rej } = this.pend.get(m.id);
        this.pend.delete(m.id);
        if (m.error) rej(new Error(m.method || 'cdp') + ': ' + JSON.stringify(m.error).slice(0, 200));
        else res(m.result);
      } else if (m.method) {
        const fn = this.onEvent.get(m.method);
        if (fn) { try { fn(m.params); } catch (_) {} }
      }
    });
  }
  send(method, params = {}) {
    return new Promise((res, rej) => {
      const id = this.id++;
      this.pend.set(id, { res, rej });
      try { this.ws.send(JSON.stringify({ id, method, params })); }
      catch (e) { this.pend.delete(id); rej(e); }
      setTimeout(() => { if (this.pend.has(id)) { this.pend.delete(id); rej(new Error('cdp timeout: ' + method)); } }, 30000);
    });
  }
  close() { try { this.ws.close(); } catch (_) {} }
}

async function findTab() {
  const r = await fetch(`${HTTP}/json`);
  const tabs = await r.json();
  const pages = tabs.filter((t) => t.type === 'page');
  if (process.env.BB_TAB_ID) {
    const hit = pages.find((t) => t.id === process.env.BB_TAB_ID);
    if (!hit) throw new Error('BB_TAB_ID 타깃 없음: ' + process.env.BB_TAB_ID);
    return hit;
  }
  const jaroo = pages.filter((t) => /jaroo\.kr/.test(t.url || ''));
  if (!jaroo.length) throw new Error('jaroo.kr page 타깃 없음. 먼저 브라우저에서 jaroo.kr을 여십시오. tabs=' + pages.map((p) => p.url).join(' | '));
  return jaroo[0];
}

// ----------------------------- 페이지 내 레코더 소스 --------------------------
// 문서 시작점에 주입된다. 화면에 실제 노출되는 문구만 토큰으로 쓴다(블랙박스).
const RECORDER_SRC = `(function(){
  if (window.__bbv2) return;
  window.__bbv2 = [];
  window.__bbv2T0 = Date.now();
  var pending = false;
  var TK = {
    badge: '분석한 결과를 그대로',
    ready: '상세 결과 준비 완료',
    price: '오늘 장 기준',
    brief: '흘러왔나요',
    brief2: '단기 흐름은요',
    team1: '시장·차트 팀',
    team2: '심리·환경 팀',
    team3: '가치·기본 팀',
    recovery: '원금회수까지는',
    conclusion: '종합하면',
    rerun: '다시 분석하기',
    wait: '분석가 응답을 기다리는 중',
    empty: '분석할 종목이 없습니다',
    loading: '저장된 분석 결과를 불러오는 중',
    seqGuide: '차례로 살펴보고'
  };
  function visEl(e){
    var r = e.getBoundingClientRect();
    if (!(r.width>0 && r.height>0)) return false;
    var st = getComputedStyle(e);
    if (st.opacity==='0' || st.visibility==='hidden' || st.display==='none') return false;
    return true;
  }
  function snap(){
    try {
      var txt = (document.body && document.body.innerText) || '';
  function cnt(t){ var s=txt, n=0, i=s.indexOf(t); while(i!==-1){ n++; i=s.indexOf(t,i+t.length); } return n; }
      var f = {};
      for (var k in TK) f[k] = txt.indexOf(TK[k]) !== -1;
      f.doneCnt = cnt('요약 완료');
      var all = Array.prototype.slice.call(document.querySelectorAll('[class*="skeleton" i],[class*="shimmer" i],[class*="placeholder" i],[aria-busy="true"]'));
      var dom = all.filter(function(e){ var r=e.getBoundingClientRect(); return r.width>0 && r.height>0; });
      var painted = dom.filter(function(e){
        var st = getComputedStyle(e);
        var m = /rgba?\\(([^)]+)\\)/.exec(st.backgroundColor);
        var a = m ? (m[1].split(',').length>=4 ? parseFloat(m[1].split(',')[3]) : 1) : 1;
        return a>0 || st.backgroundImage!=='none';
      });
      var vh = window.innerHeight || 0;
      var inVp = painted.filter(function(e){ var r=e.getBoundingClientRect(); return r.bottom>0 && r.top<vh; });
      window.__bbv2.push({
        t: Math.round(performance.now()), w: Date.now(),
        p: location.pathname, v: document.visibilityState,
        f: f,
        skD: dom.length, skP: painted.length, skV: inVp.length,
        skc: painted.slice(0,2).map(function(e){ return String(e.className).slice(0,48); }),
        y: Math.round(window.scrollY), vh: vh,
        x: txt.replace(/\\s+/g,' ').slice(0, 160)
      });
      if (window.__bbv2.length > 6000) mo.disconnect();
    } catch(e){}
  }
  var mo = new MutationObserver(function(){
    if (pending) return; pending = true;
    setTimeout(function(){ pending = false; snap(); }, ${COALESCE_MS});
  });
  function start(){ try { mo.observe(document.documentElement, {childList:true, subtree:true, attributes:true}); } catch(e){} }
  if (document.documentElement) start(); else document.addEventListener('DOMContentLoaded', start, {once:true});
  snap();
})();`;

// ----------------------------- 페이지 측 유틸 표현식 --------------------------
const EXPR = {
  version: `(function(){ return JSON.stringify({has: !!window.__bbv2, n: window.__bbv2 ? window.__bbv2.length : -1, p: location.pathname, url: location.href}); })()`,
  drain: (from) => `(function(){ var b = window.__bbv2||[]; return JSON.stringify({n: b.length, s: b.slice(${from}), gone: !window.__bbv2}); })()`,
  balance: `fetch('/api/payments/me').then(function(r){ return r.text(); }).then(function(t){ return JSON.stringify({bal: (JSON.parse(t)||{}).balance, left: (JSON.parse(t)||{}).deepScanLeft}); })`,
  /** 기록 항목 버튼 탐색+클릭 — class*=recBtn 만 허용(유료 "다시 분석하기" 방지 가드). */
  tapHistoryItem: (stock) => `(function(){
    var els = Array.prototype.slice.call(document.querySelectorAll('button,[role=button],a,li,div'));
    var hits = els.filter(function(e){
      var t = e.innerText||'';
      return t.indexOf(${JSON.stringify(stock)})!==-1 && t.indexOf('탭하면')!==-1 && e.querySelector('*');
    });
    var best = null, bestArea = Infinity;
    for (var i=0;i<hits.length;i++){
      var e = hits[i], r = e.getBoundingClientRect(), a = r.width*r.height;
      if (a>0 && a<bestArea && /recBtn|recItem/.test(String(e.className))) { best = e; bestArea = a; }
    }
    if (!best) return JSON.stringify({ok:false, step:'no-recBtn', hits:hits.length});
    var r = best.getBoundingClientRect();
    best.click();
    return JSON.stringify({ok:true, cls:String(best.className).slice(0,60), x:Math.round(r.x+r.width/2), y:Math.round(r.y+r.height/2), w:Date.now()});
  })()`,
  /** 정착 상태 스켈레톤 폐쇄(occlusion) 검증: bar 중점 elementFromPoint. */
  occlusion: ` (async function(){
    var out = [];
    var all = Array.prototype.slice.call(document.querySelectorAll('[class*="skeleton" i]'));
    var painted = all.filter(function(e){
      var r = e.getBoundingClientRect(); if (!(r.width>0&&r.height>0)) return false;
      var st = getComputedStyle(e);
      if (st.opacity==='0'||st.visibility==='hidden'||st.display==='none') return false;
      var m = /rgba?\\(([^)]+)\\)/.exec(st.backgroundColor);
      var a = m ? (m[1].split(',').length>=4 ? parseFloat(m[1].split(',')[3]) : 1) : 1;
      return a>0 || st.backgroundImage!=='none';
    }).slice(0, 20);
    for (var i=0;i<painted.length;i++){
      var e = painted[i];
      var r = e.getBoundingClientRect();
      var wasY = window.scrollY;
      e.scrollIntoView({block:'center'});
      await new Promise(function(res){ setTimeout(res, 120); });
      var r2 = e.getBoundingClientRect();
      var cx = r2.x + r2.width/2, cy = r2.y + r2.height/2;
      var top = document.elementFromPoint(cx, cy);
      var rel = (top===e) ? 'self' : (e.contains(top) ? 'child' : (top ? String(top.className).slice(0,50) : 'none'));
      out.push({i:i, y0: Math.round(r.y+wasY), w: Math.round(r2.width), h: Math.round(r2.height), top: rel});
    }
    window.scrollTo(0, 0);
    return JSON.stringify({bars: out});
  })()`,
};

// ----------------------------- 증거 기록 --------------------------------------
function newRunId(prefix) {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${prefix}-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}T${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}
class Evidence {
  constructor(runId) {
    this.runId = runId;
    this.file = path.join(EVIDENCE_DIR, `${runId}.jsonl`);
    this.framesDir = path.join(EVIDENCE_DIR, 'frames', runId);
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    fs.mkdirSync(this.framesDir, { recursive: true });
    this.samples = [];
    this.events = [];
    this.consumed = 0;
    this.line('meta', { runId, startedAt: new Date().toISOString(), base: BASE, coalesceMs: COALESCE_MS, thresholds: { hardDelayFailMs: HARD_DELAY_FAIL_MS, residualFailMs: RESIDUAL_FAIL_MS } });
  }
  line(kind, obj) { fs.appendFileSync(this.file, JSON.stringify({ kind, ...obj }) + '\n'); }
  event(event, extra = {}) {
    const rec = { t: Date.now(), event, ...extra };
    this.events.push(rec);
    this.line('event', rec);
    jlog({ ev: event, ...extra });
  }
  addSamples(arr) {
    if (!arr.length) return;
    for (const s of arr) this.samples.push(s);
    this.line('samples', { from: arr[0].i ?? this.consumed, to: (arr[0].i ?? this.consumed) + arr.length - 1, data: arr });
  }
  async saveFrame(cdp, tag) {
    const r = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 78 });
    const f = path.join(this.framesDir, `${tag}.jpg`);
    fs.writeFileSync(f, Buffer.from(r.data, 'base64'));
    this.event('frame', { tag, file: path.relative(process.cwd(), f) });
    return f;
  }
}

// ----------------------------- 런 절차 ----------------------------------------
async function waitRecorder(cdp, ev, timeoutMs = 15000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const out = await cdp.send('Runtime.evaluate', { expression: EXPR.version, returnByValue: true });
      const v = JSON.parse(out.result.value);
      if (v.has) return v;
    } catch (_) {}
    await sleep(150);
  }
  throw new Error('레코더 미설치 (타임아웃)');
}

async function drain(cdp, ev) {
  let out;
  try {
    const r = await cdp.send('Runtime.evaluate', { expression: EXPR.drain(ev.consumed), returnByValue: true });
    out = JSON.parse(r.result.value);
  } catch (e) { return; }
  if (out.gone) { ev.event('sampler-lost-nav', { at: Date.now() }); ev.consumed = 0; return; }
  if (out.s && out.s.length) { ev.addSamples(out.s); ev.consumed = out.n; }
}

async function getBalance(cdp) {
  const r = await cdp.send('Runtime.evaluate', { expression: EXPR.balance, awaitPromise: true, returnByValue: true });
  return JSON.parse(r.result.value);
}

async function gotoAndWait(cdp, ev, url, waitMs = 4000) {
  ev.event('goto', { url });
  await cdp.send('Page.navigate', { url });
  await sleep(waitMs);
  await waitRecorder(cdp, ev);
}

async function waitHistoryReady(cdp, ev, stock, timeoutMs = 20000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    const r = await cdp.send('Runtime.evaluate', {
      expression: `(function(){ var t=document.body.innerText||''; return JSON.stringify({hist: t.indexOf('분석 기록')!==-1, item: t.indexOf(${JSON.stringify(stock)})!==-1, loading: t.indexOf('불러오는 중')!==-1}); })()`,
      returnByValue: true,
    });
    const v = JSON.parse(r.result.value);
    if (v.hist && v.item && !v.loading) return true;
    await sleep(400);
  }
  throw new Error('기록 목록 준비 실패(항목: ' + stock + ')');
}

function compCount(f) {
  return ['price', 'brief', 'team1', 'team2', 'team3', 'recovery', 'conclusion'].filter((k) => f && f[k]).length;
}
// 결론 본문(conclusion)은 카드 본문 기준으로도 정착 판정에 사용한다(헤딩 토큰은 문서에 없음 확인).

async function runReveal(cdp, ev, { stock, entry, observeMs = 45000, scrollProbe = false }) {
  // 0) 크레딧 가드(사전)
  const bal0 = await getBalance(cdp);
  ev.event('balance-before', bal0);

  // 1) 기록 페이지로 (전체 문서 로드 — 레코더는 addScriptToEvaluateOnNewDocument로 자동 설치)
  await gotoAndWait(cdp, ev, `${BASE}/mypage/history`, 3500);
  await waitHistoryReady(cdp, ev, stock);

  // 2) 탭 → 전환 순간 프레임 캡처 + 고해상도 샘플 수집
  const frames = [];
  let tapping = true;
  const frameLoop = (async () => {
    let i = 0;
    const t0 = Date.now();
    // 1단계: 전환 직전밀리초 고밀도 프레임, 2단계: 정착까지 1fps 관찰 프레임
    while (tapping && Date.now() - t0 < FRAME_SPAN_MS) {
      try { frames.push(await ev.saveFrame(cdp, `f${String(i++).padStart(3, '0')}`)); } catch (_) {}
      await sleep(FRAME_EVERY_MS);
    }
    while (tapping && i < 150) {
      try { frames.push(await ev.saveFrame(cdp, `f${String(i++).padStart(3, '0')}`)); } catch (_) {}
      await sleep(1000);
    }
  })();

  const clickOut = await cdp.send('Runtime.evaluate', { expression: EXPR.tapHistoryItem(stock), returnByValue: true });
  const click = JSON.parse(clickOut.result.value);
  ev.event('tap', click);
  if (!click.ok) throw new Error('기록 항목 클릭 실패: ' + JSON.stringify(click));
  const tapWall = click.w || Date.now();

  /** 정착 판정: 세 팀 요약완료 + AI 종합 결론 성립, 또는 빈 상태. */
  const EXPR_SETTLE = `(function(){ var s = (window.__bbv2&&window.__bbv2.length)?window.__bbv2[window.__bbv2.length-1]:null; return JSON.stringify({n: window.__bbv2?window.__bbv2.length:0, done: s? (s.f.doneCnt||0) : 0, concl: s? !!s.f.conclusion : false, empty: s? !!s.f.empty : false}); })()`;
  let settledAt = null;
  const deadline = Date.now() + observeMs;
  let lastN = -1, lastChange = Date.now();
  while (Date.now() < deadline) {
    await drain(cdp, ev);
    let st = null;
    try { const r = await cdp.send('Runtime.evaluate', { expression: EXPR_SETTLE, returnByValue: true }); st = JSON.parse(r.result.value); } catch (_) {}
    if (st && (st.empty || (st.done >= 3 && st.concl))) {
      if (st.n === lastN && Date.now() - lastChange >= SETTLE_QUIET_MS) { settledAt = Date.now(); break; }
      if (st.n !== lastN) { lastN = st.n; lastChange = Date.now(); }
    }
    await sleep(150);
  }
  tapping = false;
  await frameLoop;
  ev.event('settled', { settledAt: settledAt ? settledAt - tapWall : null, samples: ev.samples.length });
  if (!settledAt) ev.event('settle-timeout', {});

  // 4) 잔존 관찰
  await sleep(RESIDUAL_MS);
  await drain(cdp, ev);
  await ev.saveFrame(cdp, 'settled');

  // 4.5) 스크롤 프루브(옵션): 스크롤 컨테이너를 단계적으로 내려 미마운트 섹션의
  //      지연 마운트·스켈레톤 노출을 관찰한다 (한 번도 스크롤하지 않은 상태에서 수행).
  if (scrollProbe) {
    ev.event('scroll-probe-start', { atMs: Date.now() - tapWall });
    try {
      const r = await cdp.send('Runtime.evaluate', { expression: `(async function(){
        function container(){
          var els = Array.prototype.slice.call(document.querySelectorAll('*'));
          var best = null;
          for (var i=0;i<els.length;i++){
            var e = els[i];
            if (e.scrollHeight > e.clientHeight + 80 && e.clientHeight > 300) {
              var st = getComputedStyle(e);
              if (/(auto|scroll)/.test(st.overflowY)) { if (!best || e.clientHeight > best.clientHeight) best = e; }
            }
          }
          return best || document.scrollingElement;
        }
        var el = container();
        if (!el) return JSON.stringify({ok:false});
        var steps = 0;
        while (el.scrollTop + el.clientHeight < el.scrollHeight - 20 && steps < 60) {
          el.scrollTop += 280; steps++;
          await new Promise(function(res){ setTimeout(res, 320); });
        }
        var bottomInfo = {scrollTop: Math.round(el.scrollTop), scrollHeight: el.scrollHeight, clientHeight: el.clientHeight};
        await new Promise(function(res){ setTimeout(res, 1500); });
        el.scrollTop = 0;
        return JSON.stringify({ok:true, steps: steps, bottom: bottomInfo});
      })()`, awaitPromise: true, returnByValue: true });
      ev.event('scroll-probe-end', JSON.parse(r.result.value));
    } catch (e) { ev.event('scroll-probe-error', { error: String(e.message).slice(0, 150) }); }
    await drain(cdp, ev);
    await ev.saveFrame(cdp, 'scroll-bottom');
  }

  // 5) 폐쇄(occlusion) 검증 + 정착 스크린샷
  try {
    const occ = await cdp.send('Runtime.evaluate', { expression: EXPR.occlusion, awaitPromise: true, returnByValue: true });
    ev.line('occlusion', JSON.parse(occ.result.value));
  } catch (e) { ev.event('occlusion-error', { error: String(e.message).slice(0, 120) }); }
  await ev.saveFrame(cdp, 'residual-end');

  // 6) 크레딧 가드(사후)
  const bal1 = await getBalance(cdp);
  ev.event('balance-after', bal1);
  if (BALANCEGuard && bal0.bal !== bal1.bal) {
    ev.event('CREDIT-CHANGED', { before: bal0, after: bal1 });
    throw new Error('크레딧 변동 감지 — 측정 즉시 중단 (철칙 위반 방지)');
  }
  return { tapWall, settled: !!settledAt };
}

// ----------------------------- 분석 -------------------------------------------
function analyzeSamples(samples, events, { tapWall } = {}) {
  const reb = (s) => (tapWall ? s.w - tapWall : s.t);
  const first = (pred) => { for (const s of samples) if (pred(s)) return s; return null; };
  const compKeys = ['price', 'brief', 'team1', 'team2', 'team3', 'recovery', 'conclusion'];
  // 컴포넌트별 첫 등장
  const compFirst = {};
  for (const k of compKeys) { const s = first((x) => x.f && x.f[k]); compFirst[k] = s ? reb(s) : null; }
  const badge = first((x) => x.f && x.f.badge);
  const route = first((x) => x.p === '/deepscan');
  const skFirst = first((x) => (x.skP || 0) > 0);
  const skVpFirst = first((x) => (x.skV || 0) > 0);
  const allComp = first((x) => x.f && compCount(x.f) >= 7 && x.f.ready);
  const seqGuide = first((x) => x.f && x.f.seqGuide);
  const seqGuideLast = (() => { let last = null; for (const s of samples) if (s.f && s.f.seqGuide) last = s; return last; })();
  // 팀 완료(요약 완료) 배지 k개째 도착
  const doneAt = {};
  for (let k = 1; k <= 3; k++) { const s = first((x) => x.f && (x.f.doneCnt || 0) >= k); doneAt[k] = s ? reb(s) : null; }
  // 하드딜레이(뷰포트): 스켈레톤이 뷰포트에 그려지는 중 전체 목록 미완성 구간의 최대 길이
  const skIncomplete = [];
  let curV = null;
  for (const s of samples) {
    const isH = (s.skV || 0) > 0 && !(s.f && compCount(s.f) >= 7 && s.f.ready);
    if (isH && !curV) curV = { start: reb(s), end: reb(s), n: 1 };
    else if (isH && curV) { curV.end = reb(s); curV.n++; }
    else if (!isH && curV) { skIncomplete.push(curV); curV = null; }
  }
  if (curV) skIncomplete.push(curV);
  skIncomplete.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  // 하드딜레이 구간: 스켈레톤 페인팅 >0 && 컴포넌트 0개 연속 구간의 최대 길이
  let hard = null, cur = null;
  for (const s of samples) {
    const isHard = (s.skP || 0) > 0 && compCount(s.f) === 0;
    if (isHard && !cur) cur = { start: reb(s), end: reb(s), n: 1 };
    else if (isHard && cur) { cur.end = reb(s); cur.n++; }
    else if (!isHard && cur) { if (!hard || cur.end - cur.start > hard.end - hard.start) hard = cur; cur = null; }
  }
  if (cur && (!hard || cur.end - cur.start > hard.end - hard.start)) hard = cur;
  // 잔존: allComp 이후 페인팅 스켈레톤 지속 시간
  let residual = null;
  if (allComp) {
    const tAll = reb(allComp);
    const post = samples.filter((s) => reb(s) >= tAll);
    const lastSk = [...post].reverse().find((s) => (s.skP || 0) > 0);
    if (lastSk) residual = { fromAllCompMs: reb(lastSk) - tAll, lastSkAtMs: reb(lastSk), lastSkCount: lastSk.skP };
    else residual = { fromAllCompMs: 0, lastSkAtMs: null, lastSkCount: 0 };
  }
  const last = samples[samples.length - 1] || {};
  return {
    sampleN: samples.length,
    spanMs: samples.length ? reb(samples[samples.length - 1]) - reb(samples[0]) : 0,
    routeChangeAtMs: route ? reb(route) : null,
    badgeAtMs: badge ? reb(badge) : null,
    skeletonFirstAtMs: skFirst ? reb(skFirst) : null,
    skeletonViewportFirstAtMs: skVpFirst ? reb(skVpFirst) : null,
    compFirstAtMs: compFirst,
    allCompAtMs: allComp ? reb(allComp) : null,
    seqGuideAtMs: seqGuide ? reb(seqGuide) : null,
    seqGuideGoneAtMs: seqGuideLast ? reb(seqGuideLast) : null,
    teamDoneAtMs: doneAt,
    hardDelay: hard ? { startMs: hard.start, endMs: hard.end, durMs: hard.end - hard.start, samples: hard.n } : { startMs: null, endMs: null, durMs: 0, samples: 0 },
    hardDelayViewportTop: skIncomplete.length ? { startMs: skIncomplete[0].start, endMs: skIncomplete[0].end, durMs: skIncomplete[0].end - skIncomplete[0].start, samples: skIncomplete[0].n } : { startMs: null, endMs: null, durMs: 0, samples: 0 },
    hardDelayViewportRuns: skIncomplete.slice(0, 5).map((r) => ({ startMs: r.start, endMs: r.end, durMs: r.end - r.start })),
    residualAfterAllComp: residual,
    lastState: { p: last.p, f: last.f, skP: last.skP, skV: last.skV },
  };
}

function verdictOf(a) {
  const fails = [];
  const notes = [];
  // 기준 1: 이미 저장된 결과 공개 화면에서 스켈레톤이 다시 뜨는가
  if (a.skeletonFirstAtMs != null && a.routeChangeAtMs != null) notes.push('공개 화면에서 스켈레톤 페인팅 관측');
  // 기준 2: 하드딜레이(스켈레톤 뷰포트 노출 중 목록 미완성) > 500ms
  if (a.hardDelayViewportTop.durMs > HARD_DELAY_FAIL_MS) fails.push(`하드딜레이(뷰포트) ${a.hardDelayViewportTop.startMs}~${a.hardDelayViewportTop.endMs}ms = ${a.hardDelayViewportTop.durMs}ms > ${HARD_DELAY_FAIL_MS}ms (스켈레톤 노출 중 목록 컴포넌트 미완성)`);
  // 기준 3: 전 컴포넌트 도착 후 스켈레톤 잔존 > 2s
  if (a.residualAfterAllComp && a.residualAfterAllComp.fromAllCompMs > RESIDUAL_FAIL_MS) fails.push(`전컴포넌트 도착 후 스켈레톤 잔존 ${a.residualAfterAllComp.fromAllCompMs}ms > ${RESIDUAL_FAIL_MS}ms (정착 시 ${a.lastState.skP}개 페인팅)`);
  else if (a.lastState.skP > 0) notes.push(`정착 시 페인팅 스켈레톤 ${a.lastState.skP}개 (DOM 잔존, 시각 노출 여부는 occlusion 참조)`);
  return { verdict: fails.length ? 'FAIL' : 'PASS', fails, notes };
}

function analyzeFile(file) {
  const lines = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  const samples = lines.filter((l) => l.kind === 'samples').flatMap((l) => l.data);
  samples.sort((x, y) => x.w - y.w);
  const events = lines.filter((l) => l.kind === 'event');
  const tap = events.find((e) => e.event === 'tap');
  const a = analyzeSamples(samples, events, { tapWall: tap ? tap.w : undefined });
  const v = verdictOf(a);
  const occ = lines.find((l) => l.kind === 'occlusion');
  const summary = { runId: path.basename(file, '.jsonl'), ...a, verdict: v, occlusion: occ ? occ.bars : null };
  const out = file.replace('.jsonl', '-summary.json');
  fs.writeFileSync(out, JSON.stringify(summary, null, 2));
  jlog({ analyzed: out, verdict: v.verdict, fails: v.fails, hardDelayMs: a.hardDelay.durMs, residualMs: a.residualAfterAllComp && a.residualAfterAllComp.fromAllCompMs });
  return summary;
}

// ----------------------------- main -------------------------------------------
async function main() {
  const cmd = process.argv[2];
  if (cmd === 'analyze') {
    const f = process.argv[3];
    if (!f || !fs.existsSync(f)) { console.error('사용법: analyze <evidence.jsonl>'); process.exit(1); }
    analyzeFile(f); return;
  }

  const tab = await findTab();
  jlog({ tab: { id: tab.id, url: tab.url } });
  const cdp = new CDP(tab.webSocketDebuggerUrl);
  await cdp.connect();
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  await cdp.send('Network.enable');
  cdp.onEvent.set('Network.requestWillBeSent', (p) => {
    if (/\/api\//.test(p.request.url) && !/payments\/me/.test(p.request.url)) {
      netLog.push({ t: Date.now(), m: p.request.method, u: p.request.url.replace(/\?.*/, ''), type: p.type });
    }
  });
  const netLog = [];
  // 문서 시작점 레코더 주입 등록 (이 세션에서 열리는 모든 문서에 적용)
  await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: RECORDER_SRC });
  jlog({ injected: 'addScriptToEvaluateOnNewDocument' });

  if (cmd === 'health') {
    await gotoAndWait(cdp, { event: () => {}, line: () => {}, addSamples: () => {}, consumed: 0 }, `${BASE}/home`, 3000);
    const bal = await getBalance(cdp);
    jlog({ health: 'ok', balance: bal, tab: tab.url });
    cdp.close(); return;
  }
  if (cmd === 'run') {
    const argOf = (name, def) => { const i = process.argv.indexOf(name); return i > 0 && process.argv[i + 1] && !/^--/.test(process.argv[i + 1]) ? process.argv[i + 1] : def; };
    const runs = parseInt(argOf('--runs', '3'), 10);
    const stock = argOf('--stock', '미래에셋생명');
    const observeMs = parseInt(argOf('--observe-ms', '45000'), 10);
    const scrollProbe = process.argv.includes('--scroll-probe');

    const results = [];
    for (let i = 1; i <= runs; i++) {
      const mode = i === 3 ? 'reload-on-reveal' : 'history-tap';
      const runId = newRunId(`reveal-${String(i).padStart(2, '0')}-${mode}`);
      const ev = new Evidence(runId);
      ev.event('run-start', { i, mode, stock, tabId: tab.id, tabUrl: tab.url, observeMs, scrollProbe });
      try {
        if (mode === 'history-tap') {
          await runReveal(cdp, ev, { stock, entry: 'history', observeMs, scrollProbe });
        } else {
          // reload-on-reveal: 현재(공개 화면) 문서를 새로고침 — "/deepscan 재방문(캐시 로드)" 경로
          const bal0 = await getBalance(cdp);
          ev.event('balance-before', bal0);
          ev.event('reload', { url: (await cdp.send('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value });
          await cdp.send('Page.reload', { ignoreCache: false });
          await waitRecorder(cdp, ev, 20000);
          // 정착 대기 (빈 상태로 복원되든 공개 화면으로 복원되든 관찰)
          const deadline = Date.now() + 25000;
          let lastN = -1, lastChange = Date.now();
          while (Date.now() < deadline) {
            await drain(cdp, ev);
            const s = ev.samples;
            const stable = s.length === lastN;
            if (stable && Date.now() - lastChange >= SETTLE_QUIET_MS && s.length > 3) break;
            if (!stable) { lastN = s.length; lastChange = Date.now(); }
            await sleep(150);
          }
          await sleep(RESIDUAL_MS);
          await drain(cdp, ev);
          await ev.saveFrame(cdp, 'settled');
          try {
            const occ = await cdp.send('Runtime.evaluate', { expression: EXPR.occlusion, awaitPromise: true, returnByValue: true });
            ev.line('occlusion', JSON.parse(occ.result.value));
          } catch (_) {}
          await ev.saveFrame(cdp, 'residual-end');
          const bal1 = await getBalance(cdp);
          ev.event('balance-after', bal1);
          if (BALANCEGuard && bal0.bal !== bal1.bal) {
            ev.event('CREDIT-CHANGED', { before: bal0, after: bal1 });
            throw new Error('크레딧 변동 감지 — 즉시 중단');
          }
        }
        ev.line('net', { requests: netLog.splice(0) });
        const summary = analyzeFile(ev.file);
        results.push({ runId, mode, summary });
      } catch (e) {
        ev.event('run-error', { error: String(e.message).slice(0, 300) });
        results.push({ runId, mode, error: String(e.message).slice(0, 300) });
        if (/크레딧 변동/.test(String(e.message))) break; // 가드 급정지
      }
      await sleep(1500);
    }
    fs.writeFileSync(path.join(EVIDENCE_DIR, `runs-log-${Date.now()}.json`), JSON.stringify(results, null, 2));
    jlog({ done: results.map((r) => ({ runId: r.runId, mode: r.mode, verdict: r.summary ? r.summary.verdict.verdict : 'ERROR', error: r.error })) });
    cdp.close(); return;
  }

  // 기본: 안내
  jlog({ usage: 'node scripts/blackbox-skeleton-reveal-v2.cjs <health|run|analyze> [--runs 3] [--stock 미래에셋생명]' });
  cdp.close();
}

main().catch((e) => { console.error('[fatal]', e.message); process.exit(1); });
