/**
 * Minimal Token Factory client for the Super VL experiment. Same request semantics as the frozen run:
 * seeded sampling, json_schema (strict) with json_object fallback on HTTP 400, enable_thinking=false when asked,
 * 3 attempts with exponential backoff, one JSON-repair retry, cost from the catalogue price in engine/models.ts.
 * Never answers with another model (no fallback chain), so every number is Super VL's.
 */
import OpenAI from "openai";
import { z, type ZodType } from "zod";
import { costUsd, getModel } from "../../engine/models";

export const NEBIUS_BASE_URL = process.env.NEBIUS_BASE_URL || "https://api.tokenfactory.nebius.com/v1/";
type Msg = { role: "system" | "user" | "assistant"; content: string };
export interface CallOpts { model: string; temperature: number; seed: number; maxTokens: number; timeoutMs: number; thinking: boolean }
export interface Res<T> { output: T; usage: { inputTokens: number; outputTokens: number }; latencyMs: number; costUsd: number; model: string }

let client: OpenAI | null = null;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function complete(messages: Msg[], o: CallOpts, schema: Record<string, unknown> | undefined) {
  if (!process.env.NEBIUS_API_KEY) throw new Error("NEBIUS_API_KEY not set");
  client ??= new OpenAI({ apiKey: process.env.NEBIUS_API_KEY, baseURL: NEBIUS_BASE_URL });
  const base = { model: o.model, messages, temperature: o.temperature, seed: o.seed, max_tokens: o.maxTokens, ...(o.thinking ? {} : { chat_template_kwargs: { enable_thinking: false } }) };
  const modes = [...(schema ? [{ response_format: { type: "json_schema", json_schema: { name: "result", schema, strict: true } } }] : []), { response_format: { type: "json_object" } }];
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await sleep(1000 * 2 ** (attempt - 1) * (1 + Math.random()));
    const t0 = performance.now();
    try {
      for (const extra of modes) {
        try {
          const r = await client.chat.completions.create({ ...base, ...extra } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, { timeout: o.timeoutMs });
          return { text: r.choices[0]?.message?.content ?? "", usage: { inputTokens: r.usage?.prompt_tokens ?? 0, outputTokens: r.usage?.completion_tokens ?? 0 }, latencyMs: Math.round(performance.now() - t0) };
        } catch (e) {
          if (!(e instanceof OpenAI.APIError && e.status === 400)) throw e; // 400 = response_format unsupported: weaker mode
          lastErr = e;
        }
      }
      throw lastErr;
    } catch (e) { lastErr = e; }
  }
  throw lastErr;
}

function extractJSON(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try { return JSON.parse(t); } catch { const s = t.indexOf("{"), e = t.lastIndexOf("}"); if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1)); throw new Error("no JSON found in model output"); }
}

/** JSON output validated with zod; one repair retry. Usage, cost and latency are summed across attempts. */
export async function chatJSON<T>(messages: Msg[], schema: ZodType<T>, o: CallOpts): Promise<Res<T>> {
  const js = (() => { try { const j = z.toJSONSchema(schema) as Record<string, unknown>; delete j.$schema; return j; } catch { return undefined; } })();
  let msgs = messages, lastErr = "";
  const tot = { inputTokens: 0, outputTokens: 0, latencyMs: 0 };
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await complete(msgs, o, js);
    tot.inputTokens += r.usage.inputTokens; tot.outputTokens += r.usage.outputTokens; tot.latencyMs += r.latencyMs;
    try {
      const output = schema.parse(extractJSON(r.text));
      return { output, usage: { inputTokens: tot.inputTokens, outputTokens: tot.outputTokens }, latencyMs: tot.latencyMs, costUsd: costUsd(getModel(o.model), tot), model: o.model };
    } catch (e) {
      lastErr = e instanceof Error ? e.message : String(e);
      msgs = [...messages, { role: "assistant", content: r.text }, { role: "user", content: `Your previous reply was invalid (${lastErr.slice(0, 300)}). Reply again with only valid JSON matching the requested schema.` }];
    }
  }
  throw new Error(`chatJSON failed after retry: ${lastErr}`);
}
