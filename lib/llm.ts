import OpenAI from "openai";
import type { ZodType } from "zod";
import { costUsd, getModel, type Usage } from "./models";

// Verified reachable 2026-12-02 (401 without key). Override with NEBIUS_BASE_URL if Nebius changes it.
export const DEFAULT_NEBIUS_BASE_URL = "https://api.tokenfactory.nebius.com/v1/";
export const DEFAULT_MODEL = "meta-llama/Llama-3.3-70B-Instruct";

export type Message = { role: "system" | "user" | "assistant"; content: string | unknown[] };

export interface LLMResult<T = string> {
  output: T;
  usage: Usage;
  latencyMs: number;
  costUsd: number;
  model: string;
  stub: boolean;
}

export interface CallOptions {
  model?: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
  json?: boolean;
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
  return !process.env.NEBIUS_API_KEY;
}

export function createClient(provider: "nebius" | "openai"): OpenAI {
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
    ? JSON.stringify({ stub: true, model })
    : `[stub mode] No NEBIUS_API_KEY configured. Canned reply for model ${model}.`;
  return { text, usage: { inputTokens: approxTokens(input), outputTokens: approxTokens(text) }, stub: true };
}

const realTransport: Transport = async (model, messages, opts) => {
  const provider = providerOf(model) === "openai" ? "openai" : "nebius";
  const client = createClient(provider);
  const res = await client.chat.completions.create(
    {
      model,
      messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
      temperature: opts.temperature ?? 0,
      max_tokens: opts.maxTokens ?? 1024,
      ...(opts.json ? { response_format: { type: "json_object" as const } } : {}),
    },
    { timeout: opts.timeoutMs ?? 60_000 },
  );
  return {
    text: res.choices[0]?.message?.content ?? "",
    usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 },
    stub: false,
  };
};

let transportOverride: Transport | null = null;
/** Test hook. */
export function __setTransport(t: Transport | null) {
  transportOverride = t;
}

async function call(messages: Message[], opts: CallOptions): Promise<LLMResult> {
  const model = opts.model ?? DEFAULT_MODEL;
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

export function chat(messages: Message[], opts: CallOptions = {}): Promise<LLMResult> {
  return call(messages, opts);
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
    const r = await call(msgs, { ...opts, json: true });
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
