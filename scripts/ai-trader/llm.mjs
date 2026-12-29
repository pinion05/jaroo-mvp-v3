// AI 트레이더 공통 LLM 클라이언트 — 턴 스크립트(②⑤)·상태 메시지가 같은 기계로 호출한다.
// usage에서 캐시 hit 토큰까지 로그로 남긴다(prefix 캐시 계약의 실증 재료).
//
// 제공사 — 기본 OpenRouter. deepscan 위원회·OCR과 같은 OPENROUTER_API_KEY(회사 키)를 쓴다.
//   키 조회: 환경변수 → 프로젝트 .env.local → .env (웹앱 scripts/with-local-env.cjs 와 같은 파일).
//   프로덕션 일일 턴(맥미니)은 SVC_DIR/.env.local 의 키로 과금된다.
//   AI_TRADER_LLM_MODEL 로 모델을 바꿀 수 있다.
// AI_TRADER_LLM_PROVIDER=opengateway 는 예전 경로다 — 개인 키(OPENGATEWAY_API_KEY 또는 ~/.dsh/web.env).
//   discovery.mjs·run-pipeline.mjs(레거시)는 여기를 안 쓰고 자체 OpenGateway 호출을 유지한다.

import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const PROVIDERS = {
  openrouter: {
    url: "https://openrouter.ai/api/v1/chat/completions",
    keyEnv: "OPENROUTER_API_KEY",
    model: "deepseek/deepseek-v4.1-flash",
    headers: { "HTTP-Referer": "https://jaroo.kr", "X-Title": "jaroo-ai-trader" },
    // usage.include — 응답 usage.cost(USD) 를 받아 단가표 없이 과금액을 남긴다.
    extra: { reasoning: { effort: "low" }, usage: { include: true } },
  },
  opengateway: {
    url: "https://apis.opengateway.ai/v1/chat/completions",
    keyEnv: "OPENGATEWAY_API_KEY",
    model: "deepseek/deepseek-v4.1-flash-eco",
    price: { prompt: 0.00000003, cached: 0.0000000006, completion: 0.00000012 },
    extra: { reasoning_effort: "low" },
  },
};

export const PROVIDER_NAME = (process.env.AI_TRADER_LLM_PROVIDER ?? "openrouter").toLowerCase();
const PROVIDER = PROVIDERS[PROVIDER_NAME];
if (!PROVIDER) {
  throw new Error(`알 수 없는 AI_TRADER_LLM_PROVIDER '${PROVIDER_NAME}' — 가능한 값: ${Object.keys(PROVIDERS).join(" | ")}`);
}
const MODEL = process.env.AI_TRADER_LLM_MODEL ?? PROVIDER.model;

export async function getKey() {
  if (process.env[PROVIDER.keyEnv]) return process.env[PROVIDER.keyEnv];
  if (PROVIDER_NAME === "opengateway") {
    const env = await fs.readFile(path.join(process.env.HOME, ".dsh", "web.env"), "utf8");
    const hit = env.match(/^OPENGATEWAY_API_KEY=(\S+)/m);
    if (hit) return hit[1];
    throw new Error("OPENGATEWAY_API_KEY 없음 (환경변수 또는 ~/.dsh/web.env)");
  }
  for (const name of [".env.local", ".env"]) {
    const text = await fs.readFile(path.join(REPO_ROOT, name), "utf8").catch(() => null);
    const hit = text?.match(/^\s*OPENROUTER_API_KEY\s*=\s*(.+?)\s*$/m);
    if (hit) return hit[1].replace(/^["']|["']$/g, "");
  }
  throw new Error("OPENROUTER_API_KEY 없음 — 환경변수 또는 프로젝트 .env.local 에 설정(deepscan·OCR과 같은 회사 키)");
}

/** chat(key, messages, {label, temperature, model, reasoning, maxTokens}) → { content, usage, cost }.
 *  model 은 이 호출만 바꾼다(기본 MODEL). reasoning=false 는 provider 의 추론 파라미터를 뺀다 — 비추론 모델
 *  (solar-mini 등)용. maxTokens 기본 65536 — 추론 모델은 추론 토큰도 이 한도를 쓰니 좁히면 본문이 비니까 주의.
 *  usage 캐시 필드는 provider별 이름 차이를 흡수한다. temperature 기본값 0.6 — 실험만 바꾼다. */
export async function chat(key, messages, { label = "llm", temperature = 0.6, retries = 2, retryDelayMs = null, model = null, reasoning = true, maxTokens = 65536 } = {}) {
  const extra = reasoning
    ? PROVIDER.extra
    : Object.fromEntries(Object.entries(PROVIDER.extra).filter(([k]) => k !== "reasoning" && k !== "reasoning_effort"));
  let j = null;
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(PROVIDER.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}`, ...PROVIDER.headers },
      body: JSON.stringify({ model: model ?? MODEL, messages, temperature, max_tokens: maxTokens, ...extra }),
      signal: AbortSignal.timeout(15 * 60 * 1000),
    }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
    if (res.ok) { j = await res.json(); break; }
    const detail = (await res.text()).slice(0, 300);
    const retriable = res.status === 429 || res.status >= 500 || res.status === 0;
    if (!retriable || attempt >= retries) throw new Error(`HTTP ${res.status}: ${detail}`);
    const waitMs = retryDelayMs ?? (res.status === 429 ? 20000 * (attempt + 1) : 3000 * (attempt + 1));
    console.error(`[${label}] HTTP ${res.status} — ${Math.round(waitMs / 1000)}초 뒤 재시도(${attempt + 1}/${retries})`);
    await new Promise((r) => setTimeout(r, waitMs));
  }
  const usage = j.usage ?? {};
  const promptTok = usage.prompt_tokens ?? 0;
  const cachedTok =
    usage.prompt_tokens_details?.cached_tokens
    ?? usage.prompt_cache_hit_tokens
    ?? 0;
  const completionTok = usage.completion_tokens ?? 0;
  // OpenRouter 는 usage.cost 를 돌려주고, 단가표(PROVIDER.price)는 없다 — 어느 쪽이든 턴이 죽지 않게
  const cost = typeof usage.cost === "number"
    ? usage.cost
    : PROVIDER.price
      ? (promptTok - cachedTok) * PROVIDER.price.prompt + cachedTok * PROVIDER.price.cached + completionTok * PROVIDER.price.completion
      : 0;
  const line = `[${label}] prompt=${promptTok} (cached=${cachedTok}, ${promptTok ? Math.round((cachedTok / promptTok) * 100) : 0}%) completion=${completionTok} $${cost.toFixed(6)}`;
  console.error(line);
  if (process.env.DEBUG_USAGE) console.error(`[${label}] provider=${PROVIDER_NAME} usage=${JSON.stringify(usage)}`);
  return { content: j.choices?.[0]?.message?.content ?? "", usage, cost, cacheLine: line };
}

export const MODEL_NAME = MODEL;
