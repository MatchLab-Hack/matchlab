/**
 * Direct verdict: one Nemotron Super 120B call per patient-trial pair, thinking OFF (best config in the final 300-pair eval: macro-F1 .735, $0.0016/patient, p50 0.8 s).
 * Used by the hybrid mode (MATCHLAB_VERDICT_MODE=hybrid): this label is the verdict, the criterion check only explains it.
 */
import { z } from "zod";
import { chatJSON } from "./llm";
import { SUPER_120B } from "./models";
import { tokens, trialToPrompt, type Trial } from "./trials";
import type { Label } from "./ranking";

export const VERDICT_MODEL = process.env.MATCHLAB_VERDICT_MODEL || SUPER_120B;
export const verdictSchema = z.object({ label: z.enum(["not_relevant", "excluded", "eligible"]), reason: z.string() });
export const VERDICT_SYSTEM = `You are a clinical trial recruiter. Given a patient note and a clinical trial (with eligibility criteria), classify the pair:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": the trial is relevant to the patient's condition, but the patient meets an exclusion criterion or fails an inclusion criterion.
- "not_relevant": the trial targets a condition or population the patient does not belong to.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;
const LABEL_OF: Record<string, Label> = { not_relevant: 0, excluded: 1, eligible: 2 };

function stub(patient: string, t: Trial) {
  const pt = new Set(tokens(patient));
  const hits = tokens(`${t.title} ${t.conditions.join(" ")}`).filter((w) => pt.has(w)).length;
  return { label: hits === 0 ? "not_relevant" : "eligible", reason: "Stub verdict from condition overlap." };
}

export async function directVerdict(patient: string, t: Trial, model = VERDICT_MODEL) {
  const user = `PATIENT:\n${patient}\n\nTRIAL:\n${trialToPrompt(t, 5000)}`;
  const r = await chatJSON([{ role: "system", content: VERDICT_SYSTEM }, { role: "user", content: user }], verdictSchema, { model, temperature: 0, maxTokens: 10000, timeoutMs: 120_000, thinking: process.env.MATCHLAB_VERDICT_THINKING === "on" ? undefined : false, fallbacks: model === SUPER_120B ? undefined : [SUPER_120B], stubJson: () => stub(patient, t) });
  return { label: LABEL_OF[r.output.label], reason: r.output.reason, costUsd: r.costUsd, latencyMs: r.latencyMs, model: r.model, fallbackUsed: !!r.fallbackUsed, stub: r.stub };
}
