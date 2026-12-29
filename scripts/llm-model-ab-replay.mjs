#!/usr/bin/env node
/**
 * llm-model-ab-replay.mjs — deepscan 위원회 요청 A/B replay 하네스 (v2)
 *
 * 용도: .omx/context/committee-debug-logs/request-*.json 원문(OpenRouter 요청 전문)을
 *       model 필드만 교체해 재생하고, 호출당 실청구액(usage.cost)·토큰 분해
 *       (reasoning_tokens 포함)·지연·JSON 유효성을 기록한다.
 *
 * 배경(교훈, PR #355→#356): 카탈로그 가격 ≠ 실청구. deepseek-v4.1-flash는
 *       리스팅 $0.006/M 대비 실청구 input $0.12/M + reasoning 기본 ON이 확인돼
 *       12.6배 비싸졌다. 그래서 반드시 usage.cost와 reasoning 토큰 분해를 실측한다.
 *
 * 사용법:
 *   node scripts/llm-model-ab-replay.mjs \
 *     --models "deepseek/deepseek-v4-flash,qwen/qwen3.5-flash-02-23" \
 *     --requests "momentum,trend,valuation" \
 *     --budget-cap 0.5 \
 *     --out docs/tc/deepscan-llm-cost-v2-replay-results.json
 *
 * 규칙:
 *   - API 키는 .env.local에서만 읽는다(로그·출력에 절대 노출 금지).
 *   - 요청 body에서 model만 교체. messages/temperature/response_format/provider는 원본 그대로.
 *   - 누적 실청구액이 budget-cap을 초과할 위험(추정 상한)이 있으면 즉시 중단.
 *   - 결과는 항상 새 파일에 쓴다(기존 파일 덮어쓰기 금지 — 사용자 철칙).
 */

import { readFileSync, writeFileSync, existsSync } from "node:fs";
import path from "node:path";

const ROOT = "/home/pinion/livemolo/jaroo-mvp-v3";
const ENV_LOCAL = path.join(ROOT, ".env.local");
const REQ_DIR = path.join(ROOT, ".omx/context/committee-debug-logs");
const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";

// ---- CLI 인자 ----
function arg(name, dflt) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : dflt;
}
const DEFAULT_MODELS = [
  "deepseek/deepseek-v4-flash", // 기준선
  "qwen/qwen3.5-flash-02-23",
  "z-ai/glm-4.7-flash",
  "inference-net/schematron-v2-turbo",
];
const models = (arg("models", DEFAULT_MODELS.join(","))).split(",").map((s) => s.trim()).filter(Boolean);
const requests = (arg("requests", "momentum,trend,valuation")).split(",").map((s) => s.trim()).filter(Boolean);
const budgetCap = parseFloat(arg("budget-cap", "0.5"));
const outPath = arg("out", path.join(ROOT, "docs/tc/deepscan-llm-cost-v2-replay-results.json"));
const worstCasePerCall = parseFloat(arg("worst-case-per-call", "0.01")); // 사전 추정 상한(안전마진)

// ---- API 키 로드(.env.local 전용, 노출 금지) ----
function loadApiKey() {
  if (!existsSync(ENV_LOCAL)) throw new Error(`.env.local not found: ${ENV_LOCAL}`);
  const line = readFileSync(ENV_LOCAL, "utf8")
    .split("\n")
    .find((l) => l.startsWith("OPENROUTER_API_KEY="));
  if (!line) throw new Error("OPENROUTER_API_KEY not defined in .env.local");
  const key = line.slice("OPENROUTER_API_KEY=".length).trim().replace(/^["']|["']$/g, "");
  if (!key) throw new Error("OPENROUTER_API_KEY is empty");
  return key;
}
const apiKey = loadApiKey();

// ---- 원본 요청 로드 ----
function loadRequest(member) {
  const p = path.join(REQ_DIR, `request-${member}.json`);
  const parsed = JSON.parse(readFileSync(p, "utf8"));
  return parsed.request; // { model, temperature, provider, response_format, messages, ... }
}

// ---- 1호출 실행 ----
async function callOnce(model, requestBody, { timeoutMs = 90000 } = {}) {
  const body = { ...requestBody, model }; // model만 교체 — 나머지 원본 그대로
  const started = performance.now();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://jaroo.kr",
        "X-Title": "jaroo-deepscan-ab-replay",
      },
      body: JSON.stringify(body),
      signal: ctrl.signal,
    });
    const latencyMs = Math.round(performance.now() - started);
    const json = await res.json().catch(() => null);
    if (!res.ok || !json) {
      return {
        ok: false,
        httpStatus: res.status,
        error: json?.error?.message?.slice(0, 500) ?? `HTTP ${res.status}`,
        latencyMs,
      };
    }
    const choice = json.choices?.[0];
    const raw = choice?.message?.content ?? "";
    const usage = json.usage ?? {};
    // JSON 파싱 검증: 모델이 json fences를 붙일 수 있으니 원문 그대로 1차, 실패 시 클린업 2차
    let parsedJson = null;
    let jsonOk = false;
    try {
      parsedJson = JSON.parse(raw);
      jsonOk = true;
    } catch {
      try {
        parsedJson = JSON.parse(raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, ""));
        jsonOk = true;
      } catch {
        jsonOk = false;
      }
    }
    const schemaOk =
      jsonOk &&
      typeof parsedJson?.score === "number" &&
      typeof parsedJson?.reason === "string" &&
      parsedJson.reason.length > 0 &&
      ["low", "medium", "high"].includes(parsedJson?.confidence);
    return {
      ok: true,
      httpStatus: res.status,
      latencyMs,
      provider: json.provider ?? null,
      cost: usage.cost ?? null, // 실청구액(USD) — 카탈로그가 아님
      costDetails: usage.cost_details ?? null,
      promptTokens: usage.prompt_tokens ?? null,
      completionTokens: usage.completion_tokens ?? null,
      reasoningTokens: usage.completion_tokens_details?.reasoning_tokens ?? 0, // 0이어야 비추론 실측
      jsonOk,
      schemaOk,
      score: parsedJson?.score ?? null,
      confidence: parsedJson?.confidence ?? null,
      reasonText: parsedJson?.reason?.slice(0, 600) ?? raw.slice(0, 600),
      rawPrefix: raw.slice(0, 200),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function callWithRetry(model, body) {
  let first = await callOnce(model, body);
  if (!first.ok && (first.httpStatus === 429 || first.httpStatus >= 500)) {
    await new Promise((r) => setTimeout(r, 4000));
    first = await callOnce(model, body);
  }
  return first;
}

// ---- 본문 실행 ----
async function main() {
  console.log(`[ab-replay] models=${models.join(", ")}`);
  console.log(`[ab-replay] requests=${requests.join(", ")}`);
  console.log(`[ab-replay] budget-cap=$${budgetCap}`);

  const results = [];
  let spent = 0;
  outer: for (const member of requests) {
    const original = loadRequest(member);
    for (const model of models) {
      if (spent + worstCasePerCall > budgetCap) {
        console.error(`[ab-replay] BUDGET GUARD: spent=$${spent.toFixed(6)} — 중단(모델=${model})`);
        results.push({ member, model, skipped: "budget-guard", spentSoFar: spent });
        break outer;
      }
      process.stdout.write(`[ab-replay] ${member} × ${model} ... `);
      const r = await callWithRetry(model, original);
      if (r.ok && typeof r.cost === "number") spent += r.cost;
      const row = { member, model, originalModel: original.model, ...r };
      results.push(row);
      console.log(
        r.ok
          ? `cost=$${r.cost ?? "?"} pt=${r.promptTokens} ct=${r.completionTokens} rt=${r.reasoningTokens} ${r.latencyMs}ms json=${r.jsonOk} schema=${r.schemaOk}`
          : `ERROR http=${r.httpStatus}: ${r.error}`,
      );
    }
  }

  const summary = {
    startedAtKst: new Date().toISOString(),
    budgetCapUsd: budgetCap,
    totalSpentUsd: Number(spent.toFixed(6)),
    calls: results.filter((r) => r.ok).length,
    failures: results.filter((r) => r.ok === false).length,
    byModel: {},
  };
  for (const model of models) {
    const rs = results.filter((r) => r.model === model && r.ok);
    if (!rs.length) continue;
    const cost = rs.reduce((a, r) => a + (r.cost ?? 0), 0);
    const pt = rs.reduce((a, r) => a + (r.promptTokens ?? 0), 0);
    const ct = rs.reduce((a, r) => a + (r.completionTokens ?? 0), 0);
    const rt = rs.reduce((a, r) => a + (r.reasoningTokens ?? 0), 0);
    summary.byModel[model] = {
      calls: rs.length,
      totalCostUsd: Number(cost.toFixed(6)),
      totalPromptTokens: pt,
      totalCompletionTokens: ct,
      totalReasoningTokens: rt,
      avgLatencyMs: Math.round(rs.reduce((a, r) => a + r.latencyMs, 0) / rs.length),
      jsonOkAll: rs.every((r) => r.jsonOk),
      schemaOkAll: rs.every((r) => r.schemaOk),
      // 실측 단가 도출(근사): cost = pt·pin + ct·pout 을 3호출 최소제곱으로 풀면
      // 카탈로그 대비 실청구 단가의 왜곡(v4.1-flash 트랩)을 잡아낸다.
      impliedInPricePerM:
        ct > 0 ? Number((((cost / (pt / 1e6 + (ct / 1e6) * 2)) * 1) || 0).toFixed(4)) : null, // 휴리스틱(참고용)
    };
  }

  if (existsSync(outPath)) {
    throw new Error(`출력 파일이 이미 존재합니다(덮어쓰기 금지): ${outPath}`);
  }
  writeFileSync(outPath, JSON.stringify({ summary, results }, null, 2));
  console.log(`[ab-replay] done. spent=$${spent.toFixed(6)} (${summary.calls} calls, ${summary.failures} failures)`);
  console.log(`[ab-replay] results -> ${outPath}`);
}

main().catch((e) => {
  console.error(`[ab-replay] FATAL: ${e.message}`);
  process.exit(1);
});
