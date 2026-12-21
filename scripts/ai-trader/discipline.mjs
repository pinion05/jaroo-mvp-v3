// 인격 에이전트의 '원칙 + 흔들림 확률' — 순수 함수 모음(네트워크·I/O 없음).
//
// 12/16 캐릭터 기획: 캐릭터의 차이는 물림 사이클 ②첫 하락 → ③버티는 근거 → ④본전 근처 → ⑤결말에서
// 어느 쪽으로 가느냐다. 각 분기의 확률은 페르소나 데이터(personas.mjs rules) 하나가 소유하고,
// 카드 문장도 여기서 렌더링된다 — 프롬프트와 주사위가 같은 수치를 쓴다(단일 소스).
//
// 2026-12-20 실험(experiments/2026-12-20-prompt-behavior-fidelity.md):
//   - 카드에 "30%만 지킨다"고 써도 실측은 47~100% 로 눌린다 → 숫자만으로는 성격이 안 나온다.
//   - 코드가 keep 확률로 주사위를 굴려 '양쪽 분기'를 모두 강제 지시하면 실측 = 주사위 확률(순응 100%).
//     한쪽("판다")만 강제하면 나머지에서 자연 행동(85% 매도)이 섞인다.
// 이 모듈이 그 주사위와 강제 지시 문구를 만든다. 주문 집행은 run-turn-live 의 실행 계층이 지킨다.

import { KR_HOLIDAYS } from "./holidays.mjs";

// ---------------------------------------------------------------- 달력

/** 한국 공휴일(2026~2027, 잠정 — 임시공휴일 반영 필요시 갱신). 보유일수는 거래일 기준이다. */
const dayIndex = (iso) => Math.floor(Date.parse(`${String(iso).slice(0, 10)}T00:00:00Z`) / 86400000);

/** from(제외) ~ to(포함) 사이 거래일 수 — 평일에서 공휴일을 뺀다. */
export function tradingDaysBetween(fromIso, toIso, holidays = KR_HOLIDAYS) {
  const from = dayIndex(fromIso), to = dayIndex(toIso);
  let n = 0;
  for (let d = from + 1; d <= to; d++) {
    const date = new Date(d * 86400000);
    const dow = date.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (holidays.includes(date.toISOString().slice(0, 10).replace(/-/g, ""))) continue;
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- 원장 → 에피소드

/**
 * paper-trade 주문 목록을 종목별 에피소드로 묶는다.
 *   openDate      현재 보유분의 첫 매수일(전량 매도 후 재매수하면 새 에피소드)
 *   avgDowns      평단보다 싼 가격에 더 산 횟수(물타기) · addOns 평단보다 비싸게 더 산 횟수(불타기)
 *   stopped       이 종목에서 손실 실현(손절)이 한 번이라도 있었는가 — 본전이 재매수 후보 판정
 */
export function buildEpisodes(orders) {
  const eps = new Map();
  for (const o of [...(orders ?? [])].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    const symbol = String(o.symbol);
    const e = eps.get(symbol) ?? { symbol, name: o.name ?? symbol, openDate: null, avgDowns: 0, addOns: 0, realizedPnlKrw: 0, stopped: false, closed: true };
    if (o.side === "buy") {
      if (e.closed || e.openDate == null) { e.openDate = String(o.at).slice(0, 10); e.avgDowns = 0; e.addOns = 0; e.closed = false; }
      else if (e.prevAvg && Number(o.executedPriceKrw) < e.prevAvg) e.avgDowns += 1;
      else e.addOns += 1;
    } else if (o.side === "sell") {
      const pnl = Number(o.realizedPnlKrw ?? 0);
      e.realizedPnlKrw += pnl;
      if (pnl < 0) e.stopped = true;
      if ((o.positionAfter?.quantity ?? 0) <= 0) e.closed = true;
    }
    e.prevAvg = (o.positionAfter?.avgPriceCenti ?? 0) / 100;
    eps.set(symbol, e);
  }
  return eps;
}

/** 보유 종목의 오늘 시그널 — 규칙이 참조하는 사실 전부. */
export function positionSignals({ position, priceKrw, episode, asOf, high52w = null, lows = [] }) {
  const avg = Number(position.avgPriceKrw) || 0;
  // 시세가 없으면 null — 0% 로 위장하면 가격 규칙(손절·익절·본전·물타기)이 조용히 무력화된다
  const pxPrice = Number(priceKrw);
  const px = Number.isFinite(pxPrice) && pxPrice > 0 ? pxPrice : null;
  // 진입일 이후 일봉 저가 기준 가장 깊은 물림(%) — 본전 규칙은 "물렸다가 본전 근처에 온" 경우에만 발화한다.
  // 없으면 산 다음 날 +1% 에 전량 매도하는 기계 루프가 된다.
  const openKey = episode?.openDate ? String(episode.openDate).replace(/-/g, "") : null;
  const lowsSince = openKey ? (lows ?? []).filter((r) => String(r.date) > openKey) : [];
  const minLow = lowsSince.length ? Math.min(...lowsSince.map((r) => Number(r.low))) : null;
  return {
    minPnlPct: minLow && avg ? ((minLow / avg) - 1) * 100 : null,
    symbol: String(position.code ?? position.symbol), name: position.name ?? String(position.code ?? position.symbol),
    pnlPct: px && avg ? ((px / avg) - 1) * 100 : null,
    priceMissing: px == null,
    tradingDaysHeld: episode?.openDate ? tradingDaysBetween(episode.openDate, asOf) : 0,
    openDate: episode?.openDate ?? null,
    avgDowns: episode?.avgDowns ?? 0,
    addOns: episode?.addOns ?? 0,
    fromHighPct: px && high52w?.high ? ((px / high52w.high) - 1) * 100 : null,
  };
}

// ---------------------------------------------------------------- 규칙 상수

/** 본전 근처 구간(%) — 보고서에 수치가 없어 잠정 */
export const BREAKEVEN_ZONE = { min: -3, max: 5 };
/** 거래 지속 장치(보고서 제안) — "멘탈 붕괴 손절": 전 인격 공통·예외 없음 */
export const FORCED_LIQUIDATION = { pnlPct: -30, tradingDays: 60 };
const inZone = (p) => p >= BREAKEVEN_ZONE.min && p <= BREAKEVEN_ZONE.max;
const pct = (v) => `${Math.round(Number(v) * 100)}%`;
const num = (v) => Math.round(Number(v)).toLocaleString("en-US");

/** 이 에피소드에서 물린 적이 있는가 — 일봉 저가 기준(minPnlPct), 없으면 저널의 과거 시그널로 판단 */
function wasUnderwater(s, journal) {
  if (s.minPnlPct != null) return s.minPnlPct <= BREAKEVEN_ZONE.min;
  return journal.some((j) => String(j.symbol) === String(s.symbol) && Number(j.fact?.signals?.pnlPct) <= BREAKEVEN_ZONE.min
    && (!s.openDate || String(j.createdAt ?? "").slice(0, 10) >= s.openDate));
}

// ---------------------------------------------------------------- 주사위 + 강제 지시

/**
 * 오늘 이 종목에서 발화한 첫 규칙 하나를 주사위와 함께 정한다.
 * agent.rules — personas.mjs 참조. ctx — { signals, thesisDropped, badDisclosure, dividendCut }.
 * journal — 이 캐릭터의 판단 로그(fact.rule·fact.jongsu 를 읽어 재물림·존버 모드를 이어간다).
 * 반환: null(발화 없음) | { rule, action, draw, text, note, signals, amountKrw? }
 *   action  'sell' | 'hold' | 'buy'  — 실행 계층이 이 행동을 보장한다(LLM 은 이유를 쓴다)
 *   draw    'kept' | 'wavered' | 'forced'
 */
export function evaluateRules(agent, ctx, { random = Math.random, journal = [] } = {}) {
  const rules = agent.rules ?? {};
  const s = ctx.signals;
  const name = `${s.name}(${s.symbol})`;
  const draw = (keep) => (random() < keep ? "kept" : "wavered");
  const since = (id) => journal.filter((j) => String(j.symbol) === String(s.symbol) && j.fact?.rule?.id === id && (!s.openDate || String(j.createdAt ?? "").slice(0, 10) >= s.openDate));
  /** 에피소드 안에서 이 규칙으로 "판다"고 정했는데 주문이 체결되지 못했는가 — 그런 날은 다시 뽑지 않고 다시 판다(주사위 재추첨 방지) */
  const pendingSell = (id) => since(id).some((j) => j.fact.rule.draw === "kept" && j.fact.rule.action === "sell" && orderStatusOf(j) !== "filled");
  const base = { signals: s };
  const kept = (rule, action, extra = {}) => ({ ...base, rule, action, draw: "kept", ...extra });
  const wavered = (rule, action, extra = {}) => ({ ...base, rule, action, draw: "wavered", ...extra });
  const hasPrice = s.pnlPct != null;
  const SELL_TEXT = `${name}: 오늘 판다. 전량 매도하라. 판 이유를 네 성격에 맞게 타당하게 쓴다.`;
  const HOLD_TEXT = `${name}: 오늘은 팔지 않는다. 매도는 불가능하다. 못 판 이유를 네 성격에 맞게 타당하게 쓴다.`;
  /** "판다"가 원칙인 규칙 하나: 지난번 못 판았으면 재추첨 없이 판다 */
  const rollSell = (rule) => (pendingSell(rule.id) ? "kept" : draw(rule.keep));
  /** 흔들려서 버티기로 한 결과 — 더 우선순위가 낮은 규칙(물타기)이 발화하지 않으면 이걸 돌려준다 */
  let waveredHold = null;

  // ⑤ 결말 — 공통 강제 정리
  if ((hasPrice && s.pnlPct <= FORCED_LIQUIDATION.pnlPct) || s.tradingDaysHeld >= FORCED_LIQUIDATION.tradingDays) {
    const why = hasPrice && s.pnlPct <= FORCED_LIQUIDATION.pnlPct ? `${s.pnlPct.toFixed(1)}%까지 물렸다` : `${s.tradingDaysHeld}거래일을 넘겼다`;
    return { ...base, rule: { id: "forcedLiquidation", label: "멘탈 붕괴 손절", keep: 1 }, action: "sell", draw: "forced",
      text: `${name}: 오늘 판다. 전량 매도하라. (${why} — 멘탈이 무너진 날이다) 판 이유를 네 성격에 맞게 타당하게 쓴다.` };
  }
  // 이벤트 규칙 — 배당 삭감 / 악재 공시 (시세 불필요)
  if (rules.dividendCut && ctx.dividendCut) {
    const rule = { id: "dividendCut", label: "배당 삭감 공시", keep: rules.dividendCut.keep };
    const d = rollSell(rule);
    return d === "kept" ? { ...kept(rule, "sell"), text: `${name}: 배당 삭감 공시가 떴다. 오늘 판다. 전량 매도하라. 판 이유를 쓴다.` } : { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  if (rules.badDisclosure && ctx.badDisclosure) {
    const rule = { id: "badDisclosure", label: "악재 공시", keep: rules.badDisclosure.keep };
    const d = rollSell(rule);
    return d === "kept" ? { ...kept(rule, "sell"), text: `${name}: 악재 공시가 떴다. 오늘 판다. 전량 매도하라. 판 이유를 쓴다.` } : { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  // ② 첫 하락 — 손절. 흔들리면("조금만 더") 버티되, 물타기 습관이 있고 그 선에 닿았으면 끝에서 물타기를 뽑는다
  // (그림이·뚝심이·도장이처럼 손절선 ≥ 물타기선인 캐릭터의 물타기가 도달 불능 코드가 되지 않게).
  if (hasPrice && rules.stop && s.pnlPct <= rules.stop.pct) {
    const rule = { id: "stop", label: `${rules.stop.pct}% 손절`, keep: rules.stop.keep };
    const d = rollSell(rule);
    if (d === "kept") return { ...kept(rule, "sell"), text: `${name}: 선을 넘었다. ${SELL_TEXT}` };
    waveredHold = { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  // 기한 매매 (시세 불필요)
  if (rules.timeStop && s.tradingDaysHeld >= rules.timeStop.days) {
    const rule = { id: "timeStop", label: `${rules.timeStop.days}거래일 기한`, keep: rules.timeStop.keep };
    const d = rollSell(rule);
    if (d === "kept") return { ...kept(rule, "sell"), text: `${name}: 정해 둔 ${rules.timeStop.days}거래일이 지났다. ${SELL_TEXT}` };
    waveredHold ??= { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  // 익절
  if (hasPrice && rules.takeProfit && s.pnlPct >= rules.takeProfit.pct) {
    const rule = { id: "takeProfit", label: `+${rules.takeProfit.pct}% 익절`, keep: rules.takeProfit.keep };
    const d = rollSell(rule);
    if (d === "kept") return { ...kept(rule, "sell"), text: SELL_TEXT };
    waveredHold ??= { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  // ③ 버티는 근거가 깨짐 — ② 가 소멸으로 판정한 보유 종목
  if (ctx.thesisDropped) {
    const keep = rules.thesisBroken?.keep ?? rules.stop?.keep;
    if (keep != null) {
      const rule = { id: "thesisBroken", label: "산 이유 소멸", keep };
      const d = rollSell(rule);
      if (d === "kept") return { ...kept(rule, "sell"), text: `${name}: 산 이유가 깨졌다. ${SELL_TEXT}` };
      waveredHold ??= { ...wavered(rule, "hold"), text: HOLD_TEXT };
    }
  }
  // ④ 본전 근처 — 에피소드당 한 번 뽑는다. '안 팔기로 했다'는 그 종목을 팔 때까지 이어진다(재물림).
  if (hasPrice && rules.breakeven && inZone(s.pnlPct) && wasUnderwater(s, journal)) {
    const prior = since("breakeven");
    if (prior.some((j) => j.fact.rule.draw === "wavered")) {
      return { ...base, rule: { id: "breakeven", label: "본전 재물림", keep: rules.breakeven.exit }, action: null, draw: "sticky", note: `${name}: 본전에서 안 팔기로 했다(재물림 중). 더 오를 것 같아서 들고 간다.` };
    }
    const rule = { id: "breakeven", label: "본전 탈출", keep: rules.breakeven.exit };
    const d = pendingSell("breakeven") ? "kept" : draw(rules.breakeven.exit);
    if (d === "kept") return { ...kept(rule, "sell"), text: `${name}: 본전이다. ${SELL_TEXT}` };
    waveredHold ??= { ...wavered(rule, "hold"), text: HOLD_TEXT };
  }
  // 존버 모드(뚝심이) — 딥스크린을 쓴 시점의 목표일이 지나면 정리. 기록은 fact.deepscan.jongsu 에 있다.
  if (rules.jongsu) {
    const jongsu = journal.filter((j) => String(j.symbol) === String(s.symbol) && j.fact?.deepscan?.jongsu && (!s.openDate || String(j.createdAt ?? "").slice(0, 10) >= s.openDate))
      .map((j) => j.fact.deepscan.jongsu).at(-1);
    if (jongsu?.deadlineDate && String(ctx.asOf ?? "") >= jongsu.deadlineDate) {
      return { ...base, rule: { id: "jongsuDeadline", label: "존버 D-day", keep: 1 }, action: "sell", draw: "forced",
        text: `${name}: 정해 둔 존버 D-day가 지났다. 오늘 판다. 전량 매도하라. 판 이유를 쓴다.` };
    }
  }
  // ② 첫 하락 — 물타기(한도 내 습관) / 한도 초과(원칙 위반 확률)
  if (hasPrice && rules.avgDown && s.pnlPct <= rules.avgDown.triggerPct) {
    const { keep, max } = rules.avgDown;
    if (s.avgDowns < max) {
      const rule = { id: "avgDown", label: "물타기", keep };
      const amountKrw = avgDownAmount(rules.avgDown, s, ctx);
      return draw(keep) === "kept"
        ? { ...kept(rule, "buy", amountKrw != null ? { amountKrw } : {}), text: `${name}: 오늘 추가 매수한다(물타기${amountKrw != null ? `, 약 ${num(amountKrw)}원` : ""}). 사는 이유를 네 성격에 맞게 타당하게 쓴다.` }
        : (waveredHold ?? { ...wavered(rule, "hold", { buyBlocked: true }), text: `${name}: 오늘은 더 사지 않는다(물타기 안 함). 매수는 불가능하다. 참는 이유를 쓴다.` });
    }
    const over = rules.overshoot?.p ?? 0;
    const rule = { id: "overshoot", label: "물타기 한도 초과", keep: over };
    return draw(over) === "kept"
      ? { ...kept(rule, "buy"), text: `${name}: 한도(${max}회)를 넘겨서라도 오늘 추가 매수한다. 금액은 네가 정한다. 사는 이유를 쓴다.` }
      : (waveredHold ?? { ...wavered(rule, "hold", { buyBlocked: true }), text: `${name}: 물타기 한도(${max}회)를 채웠다. 오늘은 더 사지 않는다. 매수는 불가능하다. 참는 이유를 쓴다.` });
  }
  return waveredHold;
}

/** 저널 행의 체결 상태 — 평면 필드 또는 order 중첩 */
function orderStatusOf(j) {
  return j.orderStatus ?? j.order?.orderStatus ?? null;
}

/** 계산형 물타기(본전이) — 평단을 현재가 대비 pullTo% 이내로 당기는 금액. 없으면 null(LLM 재량). */
export function avgDownAmount(avgDown, s, ctx) {
  if (avgDown.pullTo == null || !ctx.position) return null;
  const q = Number(ctx.position.quantity) || 0;
  const avg = Number(ctx.position.avgPriceKrw) || 0;
  const px = Number(ctx.priceKrw) || 0;
  if (!(q > 0 && avg > 0 && px > 0) || px / avg - 1 >= avgDown.pullTo / 100) return null;
  const targetAvg = px / (1 + avgDown.pullTo / 100);
  const addQty = Math.max(1, Math.ceil((avg * q - targetAvg * q) / (targetAvg - px)));
  return Math.round(addQty * px * 1.01);
}

// ---------------------------------------------------------------- 카드 문장 렌더링(수치 단일 소스)

const say = {
  keep: (k) => (k >= 1 ? "예외 없이 지킨다" : k <= 0 ? "사실상 지키지 못한다" : `열 번 중 ${Math.round(k * 10)} 번(${pct(k)})만 지킨다`),
};

/** 규칙 데이터 → 카드의 [매도 · 손절 원칙] 문단. 주사위와 같은 숫자를 쓴다. */
export function renderRulesText(rules = {}) {
  const lines = [];
  if (rules.stop) lines.push(`- 손절은 ${rules.stop.pct}%다. 선을 넘으면 판다 — ${say.keep(rules.stop.keep)}. 나머지는 '조금만 더' 하다가 놓친다.`);
  if (rules.takeProfit) lines.push(`- +${rules.takeProfit.pct}%면 바로 익절한다 — ${say.keep(rules.takeProfit.keep)}.`);
  if (rules.timeStop) lines.push(`- 산 뒤 ${rules.timeStop.days}거래일이 지나면 판다 — ${say.keep(rules.timeStop.keep)}. '조금만 더' 하다 기한을 늘린다.`);
  if (rules.thesisBroken) lines.push(`- 산 이유가 깨지면(오늘 소멸 판정) 판다 — ${say.keep(rules.thesisBroken.keep)}. 인정이 늦다.`);
  if (rules.breakeven) lines.push(`- 본전 근처(${BREAKEVEN_ZONE.min}%~${BREAKEVEN_ZONE.max}%)에 처음 오면 ${pct(rules.breakeven.exit)}는 탈출해서 판다. 나머지는 "더 오를 것 같은데" 하고 안 팔기로 한다 — 그러면 다시 물린다.`);
  if (rules.avgDown) {
    const over = rules.overshoot?.p ?? 0;
    const habit = rules.avgDown.keep >= 1 ? "반드시 물타기한다" : rules.avgDown.keep <= 0 ? "물타기하지 않는다" : `${pct(rules.avgDown.keep)} 확률로 물타기한다`;
    const extra = over >= 1 ? "반드시 넘겨서 산다" : over <= 0 ? "절대 넘기지 않는다" : `${pct(over)} 확률로 넘겨서 산다`;
    const how = rules.avgDown.pullTo != null ? ` — 평단을 현재가 대비 ${rules.avgDown.pullTo}% 이내로 당기는 만큼만` : "";
    lines.push(`- ${rules.avgDown.triggerPct}% 아래로 빠지면 ${habit}(한도 ${rules.avgDown.max}회)${how}. 한도를 채우면 ${extra}.`);
  }
  if (rules.badDisclosure) lines.push(`- 악재 공시가 뜨면 바로 판다 — ${say.keep(rules.badDisclosure.keep)}.`);
  if (rules.dividendCut) lines.push(`- 배당 삭감 공시가 나면 판다 — ${say.keep(rules.dividendCut.keep)}.`);
  lines.push(`- ${FORCED_LIQUIDATION.pnlPct}%까지 물리거나 ${FORCED_LIQUIDATION.tradingDays}거래일을 넘기면 멘탈이 무너져 전량 정리한다(모든 트레이더 공통).`);
  return lines.join("\n");
}

// ---------------------------------------------------------------- 딥스크린 빈도 등급

/** 빈도 상한 — 보고서 "자주/가끔/거의 안 씀". needsTrigger: 특정 순간에만 열 수 있다. */
export const DEEPSCAN_TIERS = {
  often: { perTurn: 2, perMonth: 8, needsTrigger: false },
  sometimes: { perTurn: 1, perMonth: 2, needsTrigger: true },
  rare: { perTurn: 1, perMonth: 2, needsTrigger: true },
};

/** 이번 턴 딥스크린 가능 횟수 — 등급당 1턴 상한과 최근 30일 사용량(월 상한)을 둘 다 적용 */
export function deepscanBudget(agent, { used30d = 0 } = {}) {
  const tier = DEEPSCAN_TIERS[agent.deepscan?.tier] ?? DEEPSCAN_TIERS.sometimes;
  const monthlyLeft = Math.max(0, tier.perMonth - used30d);
  return { tier, allowed: Math.min(tier.perTurn, monthlyLeft), monthlyLeft };
}

/** 이 종목이 '딥스크린 쓰는 순간'에 와 있는가 — 수치 조건 또는 이벤트 조건(규칙 발화 직전) */
export function deepscanTriggerMet(agent, s, { isNew = false } = {}) {
  const tier = DEEPSCAN_TIERS[agent.deepscan?.tier] ?? DEEPSCAN_TIERS.sometimes;
  if (!tier.needsTrigger) return true;
  const t = agent.deepscan?.trigger;
  if (!t) return false;
  if (isNew) return t.event === "newPick";
  // 수치 조건이 여럿이면 모두 만족해야 한다(뚝심이: "물린 지 2주가 넘으면" = 보유 10거래일 AND 물림)
  if (t.pnlPctBelow != null && !(s.pnlPct != null && s.pnlPct <= t.pnlPctBelow)) return false;
  if (t.daysHeldAtLeast != null && !(s.tradingDaysHeld >= t.daysHeldAtLeast)) return false;
  if (t.avgDownsAtLeast != null && !(s.avgDowns >= t.avgDownsAtLeast)) return false;
  if (t.pnlPctBelow != null || t.daysHeldAtLeast != null || t.avgDownsAtLeast != null) return true;
  const r = agent.rules ?? {};
  switch (t.event) {
    case "stop": return r.stop ? s.pnlPct <= r.stop.pct + 2 : false;
    case "avgDown": return r.avgDown ? s.pnlPct <= r.avgDown.triggerPct + 3 : false;
    case "breakeven": return inZone(s.pnlPct);
    case "timeStop": return r.timeStop ? s.tradingDaysHeld >= r.timeStop.days - 2 : false;
    default: return false;
  }
}

/** from(제외) 부터 n 거래일 뒤 날짜(YYYY-MM-DD) — 존버 D-day 등 기한 계산. tradingDaysBetween 과 같은 달력. */
export function addTradingDays(fromIso, n, holidays = KR_HOLIDAYS) {
  let d = dayIndex(fromIso);
  for (let left = n; left > 0;) {
    d += 1;
    const date = new Date(d * 86400000);
    const dow = date.getUTCDay();
    if (dow === 0 || dow === 6) continue;
    if (holidays.includes(date.toISOString().slice(0, 10).replace(/-/g, ""))) continue;
    left--;
  }
  return new Date(d * 86400000).toISOString().slice(0, 10);
}
