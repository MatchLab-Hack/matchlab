/**
 * Closed comparison models (Anthropic, OpenAI), eval runner only, never the app.
 * Own thin caller because the newest closed models reject `temperature` and `max_tokens`.
 * Keys come from env only (ANTHROPIC_API_KEY / OPENAI_API_KEY), never logged.
 */
export const isClosed = (model: string) => /^(claude|gpt-)/.test(model);
export const closedKeyPresent = (model: string) => (model.startsWith("claude") ? !!process.env.ANTHROPIC_API_KEY : !!process.env.OPENAI_API_KEY);

// Spend guard per provider (USD), set from ELIGO_BUDGET_ANTHROPIC / ELIGO_BUDGET_OPENAI.
const spent: Record<string, number> = { anthropic: 0, openai: 0 };
export const closedSpend = () => ({ ...spent });
const budget = (p: string) => Number(process.env[p === "anthropic" ? "ELIGO_BUDGET_ANTHROPIC" : "ELIGO_BUDGET_OPENAI"] ?? Infinity);
export const addSpend = (model: string, usd: number) => { spent[model.startsWith("claude") ? "anthropic" : "openai"] += usd; };

export interface ClosedResult { text: string; inputTokens: number; outputTokens: number; latencyMs: number }

export async function closedCall(model: string, system: string, user: string, maxTokens = 8000, timeoutMs = 240_000): Promise<ClosedResult> {
  const anthropic = model.startsWith("claude");
  const prov = anthropic ? "anthropic" : "openai";
  if (spent[prov] >= budget(prov)) throw new Error(`budget exceeded for ${prov}`);
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    const t0 = performance.now();
    try {
      const res = anthropic
        ? await fetch("https://api.anthropic.com/v1/messages", { method: "POST", signal: AbortSignal.timeout(timeoutMs), headers: { "x-api-key": process.env.ANTHROPIC_API_KEY!, "anthropic-version": "2023-06-01", "content-type": "application/json" }, body: JSON.stringify({ model, max_tokens: maxTokens, system, messages: [{ role: "user", content: user }] }) })
        : await fetch("https://api.openai.com/v1/chat/completions", { method: "POST", signal: AbortSignal.timeout(timeoutMs), headers: { authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ model, max_completion_tokens: maxTokens, response_format: { type: "json_object" }, messages: [{ role: "system", content: system }, { role: "user", content: user }] }) });
      const body = await res.json();
      if (!res.ok) throw new Error(`${prov} ${res.status}: ${String(body?.error?.message ?? "").slice(0, 160)}`);
      const latencyMs = Math.round(performance.now() - t0);
      return anthropic
        ? { text: (body.content ?? []).map((c: { text?: string }) => c.text ?? "").join(""), inputTokens: body.usage?.input_tokens ?? 0, outputTokens: body.usage?.output_tokens ?? 0, latencyMs }
        : { text: body.choices?.[0]?.message?.content ?? "", inputTokens: body.usage?.prompt_tokens ?? 0, outputTokens: body.usage?.completion_tokens ?? 0, latencyMs };
    } catch (e) {
      lastErr = e;
      if (e instanceof Error && /\b(400|401|403)\b/.test(e.message)) break;
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}
