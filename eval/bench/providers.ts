/**
 * Thin HTTP callers for the benchmark (eval only, never the app). One request shape per provider, no fallback model,
 * no retry on a bad answer: only transport failures (429, 5xx, timeout, network) are retried, with backoff.
 * Keys come from the environment only and are never logged.
 */
import fs from "fs";
import path from "path";
import { ROOT } from "./protocol";

export type Provider = "nebius" | "anthropic" | "openai";
export const providerOf = (model: string): Provider => (model.startsWith("claude") ? "anthropic" : model.startsWith("gpt-") ? "openai" : "nebius");

export interface CallResult {
  content: string | null;
  finish: string | null; // "stop" | "length" | "refusal" | ...
  latencyMs: number; // successful attempt only
  inputTokens: number;
  outputTokens: number;
  attempts: number;
  error?: string;
}

/** extra: provider-specific request fields of a row's variant (e.g. Claude output_config.effort or thinking mode). */
export interface CallOpts { maxTokens: number; thinking?: boolean; timeoutMs?: number; extra?: Record<string, unknown> }

const MAX_TOKENS_NOTE = "max_tokens 16000 for every model (output cap incl. reasoning tokens where the provider counts them)";
export const PROTOCOL_NOTES = {
  temperature: "0 for every model that accepts it. Claude Sonnet 5.5 / Opus 5.5 reject any sampling parameter (HTTP 400), GPT-6.2 accepts only the default; those run at the provider default (documented exception).",
  maxTokens: MAX_TOKENS_NOTE,
  thinking: "model default (reasoning on for Nemotron, adaptive thinking for Claude, default reasoning effort for GPT); rows marked 'thinking off' send chat_template_kwargs.enable_thinking=false",
  retries: "transport errors only (429, 5xx, timeouts), up to 6 attempts with exponential backoff; latency = the successful attempt; an answer is never re-asked",
};

async function post(url: string, headers: Record<string, string>, body: unknown, timeoutMs: number) {
  const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* non-JSON error body */ }
  return { status: res.status, json, text };
}

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

async function once(model: string, system: string, user: string, o: CallOpts): Promise<Omit<CallResult, "attempts">> {
  const p = providerOf(model);
  const timeoutMs = o.timeoutMs ?? 300_000;
  const t0 = performance.now();
  if (p === "anthropic") {
    const r = await post("https://api.anthropic.com/v1/messages", { "x-api-key": process.env.ANTHROPIC_API_KEY ?? "", "anthropic-version": "2023-06-01" },
      { model, max_tokens: o.maxTokens, system, messages: [{ role: "user", content: user }], ...(o.extra ?? {}) }, timeoutMs);
    if (r.status !== 200) throw new HttpError(r.status, `anthropic ${r.status}: ${String(r.json?.error?.message ?? r.text).slice(0, 200)}`);
    const b = r.json;
    const stop = b.stop_reason === "max_tokens" ? "length" : b.stop_reason === "end_turn" ? "stop" : b.stop_reason;
    return { content: (b.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text).join(""), finish: stop, latencyMs: Math.round(performance.now() - t0), inputTokens: b.usage?.input_tokens ?? 0, outputTokens: b.usage?.output_tokens ?? 0 };
  }
  const isOpenAI = p === "openai";
  const url = isOpenAI ? "https://api.openai.com/v1/chat/completions" : (process.env.NEBIUS_BASE_URL || "https://api.tokenfactory.nebius.com/v1/") + "chat/completions";
  const key = isOpenAI ? process.env.OPENAI_API_KEY : process.env.NEBIUS_API_KEY;
  const body: Record<string, unknown> = { model, messages: [{ role: "system", content: system }, { role: "user", content: user }] };
  if (isOpenAI) body.max_completion_tokens = o.maxTokens;
  else { body.max_tokens = o.maxTokens; body.temperature = 0; }
  if (o.thinking === false && !isOpenAI) body.chat_template_kwargs = { enable_thinking: false };
  Object.assign(body, o.extra ?? {});
  const r = await post(url, { authorization: `Bearer ${key ?? ""}` }, body, timeoutMs);
  if (r.status !== 200) throw new HttpError(r.status, `${p} ${r.status}: ${String(r.json?.error?.message ?? r.json?.detail ?? r.text).slice(0, 200)}`);
  const ch = r.json.choices?.[0];
  return { content: ch?.message?.content ?? null, finish: ch?.finish_reason ?? null, latencyMs: Math.round(performance.now() - t0), inputTokens: r.json.usage?.prompt_tokens ?? 0, outputTokens: r.json.usage?.completion_tokens ?? 0 };
}

export async function callModel(model: string, system: string, user: string, o: CallOpts, tries = 6): Promise<CallResult> {
  let err = "";
  for (let i = 0; i < tries; i++) {
    try {
      return { ...(await once(model, system, user, o)), attempts: i + 1 };
    } catch (e) {
      err = e instanceof Error ? e.message : String(e);
      const status = e instanceof HttpError ? e.status : 0;
      if (status && status < 500 && ![408, 409, 429].includes(status)) break; // 400/401/403/404: not retryable
      await new Promise((r) => setTimeout(r, Math.min(60_000, 2 ** i * 2000) + Math.random() * 1000));
    }
  }
  return { content: null, finish: null, latencyMs: 0, inputTokens: 0, outputTokens: 0, attempts: tries, error: err };
}

// ---------- prices (USD per 1M tokens: input, output) ----------
export interface Price { input: number; output: number; source: string }
const TF = "Token Factory catalog, GET /v1/models?verbose=true and models_info, 2026-12-02";
export const PRICES: Record<string, Price> = {
  "nvidia/Nemotron-3.5-Super-VL": { input: 0.3, output: 0.9, source: TF },
  "nvidia/nemotron-3-super-120b-a12b": { input: 0.3, output: 0.9, source: TF },
  "nvidia/Nemotron-3-Ultra-550b-a55b": { input: 1.0, output: 3.0, source: TF },
  "nvidia/Nemotron-3_5-Lightning": { input: 0.06, output: 0.24, source: TF },
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": { input: 0.06, output: 0.24, source: TF },
  "openai/gpt-oss-120b": { input: 0.15, output: 0.6, source: TF },
  "Qwen/Qwen3.8-27B": { input: 0.45, output: 3.0, source: TF },
  "deepseek-ai/DeepSeek-V4.1-Flash-1017": { input: 0.3, output: 1.2, source: TF },
  "Qwen/Qwen3-Embedding-8B": { input: 0.01, output: 0, source: TF },
  "claude-sonnet-5-5": { input: 2, output: 10, source: "Anthropic API pricing, 2026-12-02" },
  "claude-opus-5-5": { input: 4, output: 20, source: "Anthropic API pricing, 2026-12-02" },
  "gpt-6.2-sol": { input: 2, output: 10, source: "OpenAI API pricing (GPT-6.2 Sol keeps GPT-6.1 Sol prices), 2026-12-02" },
  "gpt-6.2-sol-healthcare": { input: 2, output: 10, source: "Not listed separately on the OpenAI price page on 2026-12-02; priced as GPT-6.2 Sol (unverified)" },
};
export function setPrice(model: string, input: number, output: number, source: string) { PRICES[model] = { input, output, source }; }
export const priceOf = (model: string) => PRICES[model.replace(/\+.*$/, "")];
export const costOf = (model: string, tin: number, tout: number) => { const p = priceOf(model); return p ? (tin * p.input + tout * p.output) / 1e6 : 0; };

// ---------- budget guard: eval/budget.json ----------
export const BUDGET_FILE = path.join(ROOT, "eval/budget.json");
export interface Budget { caps: Record<string, number>; spent: Record<string, number>; prior: { what: string; provider: string; usd: number }[]; updatedAt: string }
const DEFAULT_BUDGET: Budget = { caps: { anthropic: 30, openai: 25, total: 60 }, spent: { nebius: 0, anthropic: 0, openai: 0 }, prior: [], updatedAt: "" };
export function loadBudget(): Budget {
  for (let i = 0; i < 5; i++) {
    if (!fs.existsSync(BUDGET_FILE)) return structuredClone(DEFAULT_BUDGET);
    try { return JSON.parse(fs.readFileSync(BUDGET_FILE, "utf8")); } catch { /* another process is mid-write: retry */ }
  }
  throw new Error("eval/budget.json unreadable");
}
const writeAtomic = (f: string, s: string) => { const tmp = `${f}.${process.pid}.tmp`; fs.writeFileSync(tmp, s); fs.renameSync(tmp, f); };
export class BudgetGuard {
  b = loadBudget();
  private dirty = 0;
  total() { return Object.values(this.b.spent).reduce((a, x) => a + x, 0) + this.b.prior.reduce((a, x) => a + x.usd, 0); }
  providerTotal(p: Provider) { return (this.b.spent[p] ?? 0) + this.b.prior.filter((x) => x.provider === p).reduce((a, x) => a + x.usd, 0); }
  /** Throws when the provider cap or the total cap is reached. */
  check(p: Provider) {
    const cap = this.b.caps[p];
    if (cap !== undefined && this.providerTotal(p) >= cap) throw new Error(`budget cap reached for ${p} ($${this.providerTotal(p).toFixed(2)} of $${cap})`);
    if (this.total() >= this.b.caps.total) throw new Error(`total benchmark budget reached ($${this.total().toFixed(2)} of $${this.b.caps.total})`);
  }
  private delta: Record<string, number> = {};
  add(p: Provider, usd: number) { this.b.spent[p] = (this.b.spent[p] ?? 0) + usd; this.delta[p] = (this.delta[p] ?? 0) + usd; if (++this.dirty % 10 === 0) this.save(); }
  /** Merge-on-save: several runner processes may share the file, so add only this process's unsaved spend. */
  save() {
    const disk = loadBudget();
    for (const [p, usd] of Object.entries(this.delta)) disk.spent[p] = (disk.spent[p] ?? 0) + usd;
    this.delta = {};
    disk.updatedAt = new Date().toISOString();
    writeAtomic(BUDGET_FILE, JSON.stringify(disk, null, 2) + "\n");
    this.b = disk;
  }
}
