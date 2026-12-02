import OpenAI from "openai";
import { z, type ZodType } from "zod";
import { createHash } from "crypto";
import { costUsd, getModel, type Usage } from "./models";

// Verified reachable 2026-12-02 (401 without key). Override with NEBIUS_BASE_URL if Nebius changes it.
export const DEFAULT_NEBIUS_BASE_URL = "https://api.tokenfactory.nebius.com/v1/";
export const DEFAULT_MODEL = "nvidia/nemotron-3-super-120b-a12b";
export const ANTHROPIC_BASE_URL = "https://api.anthropic.com/v1/";

export type Message = { role: "system" | "user" | "assistant"; content: string | unknown[] };

export interface LLMResult<T = string> {
  output: T;
  usage: Usage;
  latencyMs: number;
  costUsd: number;
  model: string;
  stub: boolean;
  cached?: boolean;
  fallbackUsed?: boolean;
  /** Model that actually answered (differs from the requested one on fallback). */
  requestedModel?: string;
}

export interface CallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  json?: boolean;
  /** JSON schema for structured output (chatJSON sets this). */
  jsonSchema?: Record<string, unknown>;
  noCache?: boolean;
  /** Reasoning models: false disables thinking (chat_template_kwargs.enable_thinking=false). Default: model default. */
  thinking?: boolean;
  /** Deterministic JSON used in stub mode (chatJSON only). */
  stubJson?: () => unknown;
  /** Sampling seed (default 0); distinct seeds give distinct self-consistency votes. */
  seed?: number;
  /** false: never answer with a fallback model (evals must measure the requested model only). */
  fallback?: boolean;
}

interface RawResult {
  text: string;
  usage: Usage;
  stub: boolean;
}
export type Transport = (model: string, messages: Message[], opts: CallOptions) => Promise<RawResult>;

export function providerOf(model: string) {
  return getModel(model)?.provider ?? "nebius";
}

export function isStubMode(model: string = DEFAULT_MODEL): boolean {
  const p = providerOf(model);
  if (p === "openai") return !process.env.OPENAI_API_KEY;
  if (p === "anthropic") return !process.env.ANTHROPIC_API_KEY;
  return !process.env.NEBIUS_API_KEY;
}

export function createClient(provider: "nebius" | "openai" | "anthropic"): OpenAI {
  if (provider === "anthropic") return new OpenAI({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: process.env.ANTHROPIC_BASE_URL || ANTHROPIC_BASE_URL });
  if (provider === "openai") {
    return new OpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL || undefined });
  }
  return new OpenAI({ apiKey: process.env.NEBIUS_API_KEY, baseURL: process.env.NEBIUS_BASE_URL || DEFAULT_NEBIUS_BASE_URL });
}

const approxTokens = (s: string) => Math.max(1, Math.ceil(s.length / 4));
const flat = (m: Message) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content));

/** Deterministic canned response. JSON mode returns a fixed JSON object. */
export function stubResponse(model: string, messages: Message[], opts: CallOptions): RawResult {
  const input = messages.map(flat).join("\n");
  const text = opts.json
    ? JSON.stringify(opts.stubJson ? opts.stubJson() : { stub: true, model })
    : `[stub mode] No NEBIUS_API_KEY configured. Canned reply for model ${model}.`;
  return { text, usage: { inputTokens: approxTokens(input), outputTokens: approxTokens(text) }, stub: true };
}

const realTransport: Transport = async (model, messages, opts) => {
  const p = providerOf(model);
  const provider = p === "openai" || p === "anthropic" ? p : "nebius";
  const client = createClient(provider);
  const base = {
    model,
    messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
    temperature: opts.temperature ?? 0,
    seed: opts.seed ?? 0,
    max_tokens: opts.maxTokens ?? 2048,
    ...(opts.thinking === false && provider === "nebius" ? { chat_template_kwargs: { enable_thinking: false } } : {}),
  };
  const reqOpts = { timeout: opts.timeoutMs ?? 60_000 };
  const modes: (Record<string, unknown> | undefined)[] = [];
  if (opts.json && provider !== "anthropic") {
    if (opts.jsonSchema) modes.push({ response_format: { type: "json_schema", json_schema: { name: "result", schema: opts.jsonSchema, strict: true } } });
    modes.push({ response_format: { type: "json_object" } });
  } else modes.push(undefined);
  let lastErr: unknown;
  for (const extra of modes) {
    try {
      const res = await client.chat.completions.create({ ...base, ...(extra ?? {}) } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, reqOpts);
      return {
        text: res.choices[0]?.message?.content ?? "",
        usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 },
        stub: false,
      };
    } catch (e) {
      lastErr = e;
      // 400 = unsupported response_format: try the next, weaker mode. Anything else: give up on this transport call.
      if (!(e instanceof OpenAI.APIError && e.status === 400)) throw e;
    }
  }
  throw lastErr;
};

let transportOverride: Transport | null = null;
/** Test hook. */
export function __setTransport(t: Transport | null) {
  transportOverride = t;
}

const CACHE = new Map<string, LLMResult>();
const CACHE_MAX = 2000;
export function clearCache() {
  CACHE.clear();
}

async function once(model: string, messages: Message[], opts: CallOptions): Promise<LLMResult> {
  const start = performance.now();
  let raw: RawResult;
  if (transportOverride) raw = await transportOverride(model, messages, opts);
  else if (isStubMode(model)) raw = stubResponse(model, messages, opts);
  else raw = await realTransport(model, messages, opts);
  return {
    output: raw.text,
    usage: raw.usage,
    latencyMs: Math.round(performance.now() - start),
    costUsd: costUsd(getModel(model), raw.usage),
    model,
    stub: raw.stub,
  };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Cache + retry (3 attempts, exponential backoff with jitter for 429 / 5xx / timeouts) + fallback model. Cached hits cost 0 and are flagged. */
async function call(messages: Message[], opts: CallOptions): Promise<LLMResult> {
  const model = opts.model ?? DEFAULT_MODEL;
  const key = createHash("sha256").update(JSON.stringify([model, messages, opts.json, opts.temperature, opts.maxTokens, opts.thinking, opts.seed ?? 0])).digest("hex");
  const hit = !opts.noCache && !transportOverride ? CACHE.get(key) : undefined;
  if (hit) return { ...hit, latencyMs: 0, costUsd: 0, cached: true };
  const chain = [model, ...(opts.fallback === false ? [] : getModel(model)?.fallbacks ?? [])];
  let lastErr: unknown;
  for (let ci = 0; ci < chain.length; ci++) {
    for (let attempt = 0; attempt < 3; attempt++) {
      if (attempt > 0 && !transportOverride) await sleep(1000 * 2 ** (attempt - 1) * (1 + Math.random()));
      try {
        const r = await once(chain[ci], messages, opts);
        const res = ci > 0 ? { ...r, fallbackUsed: true, requestedModel: model } : r;
        if (!opts.noCache && !transportOverride) {
          if (CACHE.size >= CACHE_MAX) CACHE.delete(CACHE.keys().next().value as string);
          CACHE.set(key, res);
        }
        return res;
      } catch (e) {
        lastErr = e;
      }
    }
  }
  throw lastErr;
}

export function chat(messages: Message[], opts: CallOptions = {}): Promise<LLMResult> {
  return call(messages, opts);
}

function safeJsonSchema(schema: ZodType): Record<string, unknown> | undefined {
  try {
    const js = z.toJSONSchema(schema) as Record<string, unknown>;
    delete js.$schema;
    return js;
  } catch {
    return undefined;
  }
}

function extractJSON(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
    throw new Error("no JSON found in model output");
  }
}

/** JSON output validated with zod; one retry on parse/validation failure. Usage/cost/latency are summed across attempts. */
export async function chatJSON<T>(messages: Message[], schema: ZodType<T>, opts: CallOptions = {}): Promise<LLMResult<T>> {
  let msgs = messages;
  let total: Omit<LLMResult, "output"> | null = null;
  let lastErr = "";
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await call(msgs, { ...opts, json: true, jsonSchema: opts.jsonSchema ?? safeJsonSchema(schema) });
    total = total
      ? { ...r, usage: { inputTokens: total.usage.inputTokens + r.usage.inputTokens, outputTokens: total.usage.outputTokens + r.usage.outputTokens }, latencyMs: total.latencyMs + r.latencyMs, costUsd: total.costUsd + r.costUsd }
      : r;
    try {
      const parsed = schema.parse(extractJSON(r.output));
      return { ...total, output: parsed };
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      msgs = [...messages, { role: "assistant", content: r.output }, { role: "user", content: `Your previous reply was invalid (${lastErr.slice(0, 300)}). Reply again with only valid JSON matching the requested schema.` }];
    }
  }
  throw new Error(`chatJSON failed after retry: ${lastErr}`);
}

/** Image or PDF page as base64 data URL (data:image/png;base64,... or data:application/pdf;base64,...). */
export function vision(prompt: string, dataUrl: string, opts: CallOptions = {}): Promise<LLMResult> {
  const part = dataUrl.startsWith("data:application/pdf")
    ? { type: "file", file: { filename: "page.pdf", file_data: dataUrl } }
    : { type: "image_url", image_url: { url: dataUrl } };
  return call([{ role: "user", content: [{ type: "text", text: prompt }, part] }], { model: "Qwen/Qwen2.5-VL-72B-Instruct", ...opts });
}
