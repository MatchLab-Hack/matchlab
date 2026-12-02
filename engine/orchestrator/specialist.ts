/**
 * The two specialist subagents. One call per (patient, trial), structured verdict + confidence.
 * - TRIAGE (specialist A, Qwen3-8B LoRA trained on Token Factory): every candidate trial, relevant vs not relevant.
 *   Env MATCHLAB_TRIAGE_URL / MATCHLAB_TRIAGE_TOKEN (MATCHLAB_SPECIALIST_URL / _TOKEN also accepted).
 * - JUDGE (specialist B, Qwen3-32B LoRA): only the relevant trials, eligible vs excluded.
 *   Env MATCHLAB_JUDGE_URL / MATCHLAB_JUDGE_TOKEN.
 * Endpoints are the Modal proxy (OpenAI chat completions; content {"verdict","confidence"}, top-level "matchlab.probs").
 * Unset: stand-in subagents on Nemotron 3.5 Lightning with the same verdict schema, so the pattern works today.
 */
import { z } from "zod";
import type { Verdict } from "../index";
import { chatJSON } from "../llm";
import { SCREEN_MODEL } from "../models";
import { stubSingle } from "../pairs";
import type { Trial } from "../trials";
import { SPECIALIST_SYSTEM, specialistMessages } from "./specialist-format";
import type { SpecialistKind, SpecialistVerdict } from "./types";

export const STANDIN_MODEL = SCREEN_MODEL;
const env = (k: string) => process.env[k]?.trim() || "";

/** Honest display name of a specialist: the fine-tuned Qwen model only when its endpoint is set, else the stand-in. */
export function specialistLabel(kind: SpecialistKind, live: boolean): string {
  const role = kind === "triage" ? "Triage" : "Eligibility judge";
  return `${role} (${live ? (kind === "triage" ? "fine-tuned Qwen3-8B" : "fine-tuned Qwen3-32B") : "Nemotron 3.5 Lightning"})`;
}

export function specialistConfig(kind: SpecialistKind) {
  const K = kind === "triage" ? "TRIAGE" : "JUDGE";
  const url = env(`MATCHLAB_${K}_URL`) || (kind === "triage" ? env("MATCHLAB_SPECIALIST_URL") : "");
  return {
    kind,
    url: url.replace(/\/+$/, "").replace(/\/v1$/, ""),
    token: env(`MATCHLAB_${K}_TOKEN`) || (kind === "triage" ? env("MATCHLAB_SPECIALIST_TOKEN") : ""),
    /** Sent only when set; otherwise the endpoint's default (the proxy serves its LoRA as "matchlab-specialist"). */
    requestModel: env(`MATCHLAB_${K}_MODEL`),
    model: env(`MATCHLAB_${K}_MODEL`) || (kind === "triage" ? "matchlab-triage-qwen3-8b" : "matchlab-judge-qwen3-32b"),
    /** Display name: says exactly what runs (the fine-tuned model only when its endpoint is configured). */
    label: specialistLabel(kind, !!url),
    live: !!url,
    /** Price estimate for the self-hosted endpoint (USD per 1M tokens); Modal bills GPU time, not tokens. */
    inputPer1M: Number(env(`MATCHLAB_${K}_IN_PER_1M`) || (kind === "triage" ? 0.03 : 0.1)),
    outputPer1M: Number(env(`MATCHLAB_${K}_OUT_PER_1M`) || (kind === "triage" ? 0.1 : 0.3)),
    timeoutMs: Number(env(`MATCHLAB_${K}_TIMEOUT_MS`) || 30_000),
  };
}

/** Wake the specialist endpoints (Modal cold start) without waiting; GET /health needs no auth. */
export function warmSpecialists(): void {
  for (const kind of ["triage", "judge"] as const) {
    const c = specialistConfig(kind);
    if (c.live) fetch(`${c.url}/health`, { signal: AbortSignal.timeout(60_000) }).catch(() => {});
  }
}

/** Model id shown in the trace: the fine-tuned specialist when configured, else the stand-in. */
export function specialistModelId(kind: SpecialistKind): string {
  const c = specialistConfig(kind);
  return c.live ? c.model : STANDIN_MODEL;
}

const LABELS: Verdict[] = ["eligible", "excluded", "not_relevant"];
const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0.5);

/** Read a verdict from raw specialist text: {"verdict": ...}, a TREC digit or a verdict word. */
export function parseVerdict(text: string): Verdict | null {
  const s = (text || "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  try {
    const j = JSON.parse(s);
    const v = typeof j === "number" ? j : j?.verdict ?? j?.label;
    if (v === 0 || v === 1 || v === 2) return (["not_relevant", "excluded", "eligible"] as Verdict[])[v];
    if (typeof v === "string" && v !== s) return parseVerdict(v);
  } catch { /* not JSON */ }
  const l = s.toLowerCase();
  if (/not[\s_-]*relevant|irrelevant/.test(l)) return "not_relevant";
  if (/exclu|ineligible|not eligible/.test(l)) return "excluded";
  if (/eligib/.test(l)) return "eligible";
  const d = l.match(/\b([012])\b/);
  return d ? (["not_relevant", "excluded", "eligible"] as Verdict[])[Number(d[1])] : null;
}

type Probs = Partial<Record<Verdict, number>>;

/** Shape one raw answer into a verdict of the given specialist's job. */
export function shapeVerdict(kind: SpecialistKind, verdict: Verdict, confidence: number, probs?: Probs): { verdict: Verdict; confidence: number } {
  const p = probs && LABELS.some((k) => typeof probs[k] === "number") ? { eligible: probs.eligible ?? 0, excluded: probs.excluded ?? 0, not_relevant: probs.not_relevant ?? 0 } : null;
  if (kind === "triage") {
    if (p) {
      const rel = p.eligible + p.excluded;
      return rel >= p.not_relevant ? { verdict: p.eligible >= p.excluded ? "eligible" : "excluded", confidence: clamp01(rel) } : { verdict: "not_relevant", confidence: clamp01(p.not_relevant) };
    }
    return { verdict, confidence: clamp01(confidence) };
  }
  // judge: eligible vs excluded only
  if (p && p.eligible + p.excluded > 0) {
    const sum = p.eligible + p.excluded;
    return p.eligible >= p.excluded ? { verdict: "eligible", confidence: clamp01(p.eligible / sum) } : { verdict: "excluded", confidence: clamp01(p.excluded / sum) };
  }
  if (verdict === "not_relevant") return { verdict: "excluded", confidence: 0.5 };
  return { verdict, confidence: clamp01(confidence) };
}

type LiveCall = (kind: SpecialistKind, patient: string, t: Trial) => Promise<SpecialistVerdict>;
let liveOverride: LiveCall | null = null;
/** Test hook: replace the live endpoint calls. */
export function __setSpecialistLive(fn: LiveCall | null) {
  liveOverride = fn;
}

async function callLive(kind: SpecialistKind, patient: string, t: Trial): Promise<SpecialistVerdict> {
  if (liveOverride) return liveOverride(kind, patient, t);
  const c = specialistConfig(kind);
  const t0 = performance.now();
  const res = await fetch(`${c.url}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...(c.token ? { authorization: `Bearer ${c.token}` } : {}) },
    body: JSON.stringify({ ...(c.requestModel ? { model: c.requestModel } : {}), messages: specialistMessages(patient, t), temperature: 0, max_tokens: 16 }),
    signal: AbortSignal.timeout(c.timeoutMs),
  });
  if (!res.ok) throw new Error(`${kind} endpoint HTTP ${res.status}`);
  type ML = { verdict?: string | null; confidence?: number | null; probs?: Probs | null };
  const j = (await res.json()) as { choices?: { message?: { content?: string }; matchlab?: ML }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; matchlab?: ML };
  const ml = j.matchlab ?? j.choices?.[0]?.matchlab; // the proxy puts it top-level and/or on the choice
  const content = j.choices?.[0]?.message?.content ?? "";
  const raw = parseVerdict(ml?.verdict ?? content);
  if (!raw) throw new Error(`${kind} returned no verdict: ${content.slice(0, 80)}`);
  let conf = ml?.confidence ?? undefined;
  if (typeof conf !== "number") { try { conf = Number(JSON.parse(content).confidence); } catch { conf = NaN; } }
  const v = shapeVerdict(kind, raw, Number.isFinite(conf) ? (conf as number) : 0.75, ml?.probs ?? undefined);
  const usage = { inputTokens: j.usage?.prompt_tokens ?? 0, outputTokens: j.usage?.completion_tokens ?? 0 };
  return {
    kind,
    ...v,
    reason: kind === "triage" ? (v.verdict === "not_relevant" ? "Triage: the patient does not have what this trial targets." : "Triage: relevant for this patient.") : `Eligibility judge: ${v.verdict}.`,
    model: c.model,
    live: true,
    stub: false,
    costUsd: (usage.inputTokens * c.inputPer1M + usage.outputTokens * c.outputPer1M) / 1_000_000,
    latencyMs: Math.round(performance.now() - t0),
  };
}

const standinSchema = z.object({ verdict: z.enum(["eligible", "excluded", "not_relevant"]), confidence: z.number(), reason: z.string() });
const STANDIN_SYSTEM: Record<SpecialistKind, string> = {
  triage: `You triage clinical trials for a patient: is this trial RELEVANT (the patient has the condition or problem the trial targets) or not?
Labels: not_relevant if the patient does not have the condition or problem the trial targets; otherwise excluded if an inclusion criterion fails or an exclusion criterion applies, else eligible.
Reply ONLY with JSON: {"verdict":"eligible"|"excluded"|"not_relevant","confidence":<0..1>,"reason":"<one short sentence>"}.`,
  judge: `You judge a patient who is RELEVANT for a clinical trial: eligible or excluded?
excluded if the patient fails an inclusion criterion or meets an exclusion criterion; eligible if no criterion rules them out.
Reply ONLY with JSON: {"verdict":"eligible"|"excluded","confidence":<0..1>,"reason":"<one short sentence>"}.`,
};

async function callStandin(kind: SpecialistKind, patient: string, t: Trial): Promise<SpecialistVerdict> {
  const msgs = specialistMessages(patient, t);
  const r = await chatJSON([{ role: "system", content: STANDIN_SYSTEM[kind] }, msgs[1]], standinSchema, {
    model: STANDIN_MODEL, maxTokens: 400, timeoutMs: 45_000, thinking: false,
    stubJson: () => { const s = stubSingle(patient, t); return { verdict: (["not_relevant", "excluded", "eligible"] as const)[s.label], confidence: s.confidence, reason: "Canned stand-in verdict (no API key)." }; },
  });
  const v = shapeVerdict(kind, r.output.verdict, r.output.confidence);
  return { kind, ...v, reason: r.output.reason, model: r.model, live: false, stub: r.stub, costUsd: r.costUsd, latencyMs: r.latencyMs };
}

/**
 * One specialist subagent call. Never throws: a failing endpoint falls back to the stand-in, and a failing
 * stand-in returns confidence 0, which never gates a trial out and never counts as a disagreement.
 */
export async function runSpecialist(kind: SpecialistKind, patient: string, t: Trial): Promise<SpecialistVerdict> {
  const t0 = performance.now();
  let liveError = "";
  if (specialistConfig(kind).live || liveOverride) {
    try {
      return await callLive(kind, patient, t);
    } catch (e) {
      // Never let an endpoint URL (it contains an account name) reach responses, traces or logs.
      liveError = (e instanceof Error ? e.message : String(e)).replace(/https?:\/\/\S+/gi, "[endpoint]").replace(/[\w.-]+\.modal\.run/gi, "[endpoint]");
    }
  }
  try {
    const r = await callStandin(kind, patient, t);
    return liveError ? { ...r, error: `${kind} endpoint failed, stand-in answered: ${liveError}` } : r;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { kind, verdict: "excluded", confidence: 0, reason: "Subagent failed; the trial goes to the Nemotron check.", model: specialistModelId(kind), live: false, stub: false, costUsd: 0, latencyMs: Math.round(performance.now() - t0), error: liveError ? `${liveError}; ${msg}` : msg };
  }
}

export { SPECIALIST_SYSTEM, specialistMessages };
