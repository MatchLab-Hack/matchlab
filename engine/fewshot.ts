/**
 * Dynamic few-shot: for each (patient, trial) pick the k most similar LABELLED TREC CT 2021 cases
 * (data/fewshot.json, built by scripts/build-fewshot.ts from the 2021 calibration split only, never 2022)
 * and show them to the criterion check. No training involved.
 */
import { cosine, embed, stubVector, truncate } from "./embed";
import { bundle } from "./trials";
import type { Trial } from "./trials";

export const FEWSHOT_DIMS = 256;
export interface Example {
  id: string;
  text: string; // embedded text (patient + trial)
  patient: string;
  trial: string;
  label: 0 | 1 | 2;
  rationale: string;
  embedding: number[];
}

export function fewShotPool(): Example[] {
  return ((bundle as unknown as { fewshot?: Example[] }).fewshot ?? []) as Example[];
}

export const LABEL_TEXT = ["not relevant (patient does not have the condition or clearly not a candidate)", "excluded (relevant, but an exclusion criterion applies or an inclusion criterion fails)", "eligible"];

export function caseText(patient: string, t: Pick<Trial, "title" | "conditions" | "eligibilityCriteria">): string {
  return `PATIENT: ${patient.slice(0, 600)}\nTRIAL: ${t.title}. Conditions: ${t.conditions.join(", ")}. ${t.eligibilityCriteria.slice(0, 300)}`;
}

export function formatExamples(ex: Example[]): string {
  return ex.map((e, i) => `EXAMPLE ${i + 1} (expert label: ${LABEL_TEXT[e.label]})\nPatient: ${e.patient}\nTrial: ${e.trial}\nWhy: ${e.rationale}`).join("\n\n");
}

/** Top-k similar labelled examples per trial (one batched embedding call). */
export async function selectExamples(patient: string, trials: Trial[], k = 3): Promise<{ byTrial: Map<string, Example[]>; costUsd: number; distinct: number }> {
  const pool = fewShotPool();
  const byTrial = new Map<string, Example[]>();
  if (!pool.length || !trials.length) return { byTrial, costUsd: 0, distinct: 0 };
  const q = await embed(trials.map((t) => caseText(patient, t)), undefined, FEWSHOT_DIMS);
  const stub = q.stub;
  const poolVecs = pool.map((e) => (stub ? stubVector(e.text, FEWSHOT_DIMS) : e.embedding.length === FEWSHOT_DIMS ? e.embedding : truncate(e.embedding, FEWSHOT_DIMS)));
  trials.forEach((t, i) => {
    const ranked = pool.map((e, j) => ({ e, s: cosine(q.vectors[i], poolVecs[j]) })).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.e);
    byTrial.set(t.nctId, ranked);
  });
  const distinct = new Set([...byTrial.values()].flat().map((e) => e.id)).size;
  return { byTrial, costUsd: q.costUsd, distinct };
}
