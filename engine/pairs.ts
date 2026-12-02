/**
 * Pipeline hook for the eval: run one config on one patient-trial pair.
 * Configs: "cascade" (product pipeline), "lightning", "super", "gpt-oss", "claude" (single call, whole trial in one prompt).
 */
import { z } from "zod";
import { runCascade, stubCriteria, stubScreen } from "./cascade";
import { chatJSON } from "./llm";
import { CLAUDE_MODEL, CRITERIA_MODEL, GPT_OSS_MODEL, SCREEN_MODEL } from "./models";
import { scrubPII } from "./pii";
import { decide, type CriterionResult, type Label, type DecideParams } from "./ranking";
import { parseCriteria, trialToPrompt, type Trial } from "./trials";

export interface PairResult {
  label: Label;
  /** Ranking score, higher = more likely eligible. */
  score: number;
  costUsd: number;
  latencyMs: number;
  stub: boolean;
  error?: string;
}

export const PAIR_CONFIGS = ["cascade", "lightning", "super", "gpt-oss", "claude"] as const;
export type PairConfig = (typeof PAIR_CONFIGS)[number];
export const SINGLE_MODELS: Record<string, string> = { lightning: SCREEN_MODEL, super: CRITERIA_MODEL, "gpt-oss": GPT_OSS_MODEL, claude: CLAUDE_MODEL };

const singleSchema = z.object({ label: z.number().int().min(0).max(2), confidence: z.number() });
export const SINGLE_SYSTEM = `You judge whether a patient is eligible for a clinical trial.
Label: 0 = not relevant (patient does not have the trial's condition or is clearly not a candidate), 1 = excluded (relevant, but an exclusion criterion applies or an inclusion criterion fails), 2 = eligible.
Reply ONLY with JSON: {"label":0|1|2,"confidence":<0..1>}. Do not guess when information is missing: prefer the label supported by the text.`;

const WEIGHT = [0, 0.35, 1];
export function singleScore(label: number, confidence: number): number {
  return WEIGHT[label] * (0.5 + 0.5 * Math.max(0, Math.min(1, confidence)));
}

/** Deterministic stub for single-call configs, built from the same lexical logic as the cascade stubs. */
export function stubSingle(patient: string, t: Trial) {
  if (stubScreen(patient, t).verdict === "unlikely") return { label: 0, confidence: 0.8 };
  const items = parseCriteria(t.eligibilityCriteria);
  const crit: CriterionResult[] = stubCriteria(patient, items).criteria.map((c, i) => ({ type: items[i].type, text: items[i].text, status: c.status as CriterionResult["status"], reason: "", evidence: "", question: "" }));
  return { label: decide(true, crit).label, confidence: 0.6 };
}

export async function runPair(config: PairConfig, patient: string, trial: Trial, opts: { params?: DecideParams; fewShot?: boolean } = {}): Promise<PairResult> {
  const t0 = performance.now();
  try {
    if (config === "cascade") {
      const r = await runCascade(patient, [trial], { maxSurvivors: 1, params: opts.params, fewShot: opts.fewShot });
      const t = r.results[0];
      return { label: t.label, score: t.score, costUsd: r.stats.costUsd, latencyMs: Math.round(performance.now() - t0), stub: r.stub, error: r.stats.errors ? "model call failed" : undefined };
    }
    const model = SINGLE_MODELS[config];
    const p = scrubPII(patient).text;
    const r = await chatJSON([{ role: "system", content: SINGLE_SYSTEM }, { role: "user", content: `PATIENT:\n${p}\n\nTRIAL:\n${trialToPrompt(trial, 5000)}` }], singleSchema, { model, maxTokens: 3000, timeoutMs: 90_000, stubJson: () => stubSingle(p, trial) });
    const label = r.output.label as Label;
    return { label, score: singleScore(label, r.output.confidence), costUsd: r.costUsd, latencyMs: r.latencyMs, stub: r.stub };
  } catch (e) {
    return { label: 0, score: 0, costUsd: 0, latencyMs: Math.round(performance.now() - t0), stub: false, error: e instanceof Error ? e.message : String(e) };
  }
}
