/**
 * Eval hooks for agent mode on one patient-trial pair (same PairResult contract as engine/pairs.ts runPair).
 * - "triage": the triage specialist alone (its 3-class label; the product reads it as relevant / not relevant).
 * - "judge": the eligibility judge alone (eligible vs excluded; meant for the relevant pairs).
 * - "specialists": triage -> judge, no Nemotron.
 * - "orchestrated": the full system: triage -> judge -> Nemotron deep check -> combine(), exactly the live logic.
 * The planning model is not called per pair: it only orders the tools; the verdict comes from this logic.
 */
import type { PairResult } from "../pairs";
import { singleScore } from "../pairs";
import { scrubPII } from "../pii";
import type { Label } from "../ranking";
import type { Trial } from "../trials";
import { combine, passesTriage } from "./reconcile";
import { runSpecialist } from "./specialist";
import { deepCheckTrial } from "./tools";
import { DEFAULT_COMBINE, type Agreement, type CombineConfig, type SpecialistVerdict } from "./types";

export const ORCH_PAIR_CONFIGS = ["triage", "judge", "specialists", "orchestrated", "nemotron"] as const;
export type OrchPairConfig = (typeof ORCH_PAIR_CONFIGS)[number];
const LABEL = { not_relevant: 0, excluded: 1, eligible: 2 } as const;

export type OrchPairResult = PairResult & { agreement?: Agreement; deepChecked?: boolean; triageLive?: boolean; judgeLive?: boolean };

const single = (v: SpecialistVerdict, t0: number): OrchPairResult => {
  const label = LABEL[v.verdict] as Label;
  return { label, score: singleScore(label, v.confidence), costUsd: v.costUsd, latencyMs: Math.round(performance.now() - t0), stub: v.stub, error: v.confidence === 0 ? v.error : undefined };
};

export async function runPairOrchestrated(config: OrchPairConfig, patient: string, trial: Trial, opts: { cfg?: Partial<CombineConfig> } = {}): Promise<OrchPairResult> {
  const cfg = { ...DEFAULT_COMBINE, ...(opts.cfg ?? {}) };
  const t0 = performance.now();
  const p = scrubPII(patient).text;
  try {
    if (config === "nemotron") {
      // Baseline on the same code path: the deep check alone (what the product's Nemotron decides), no specialists.
      const d = await deepCheckTrial(p, trial);
      if (d.error) return { label: 0, score: 0, costUsd: d.costUsd, latencyMs: Math.round(performance.now() - t0), stub: false, error: d.error };
      return { label: LABEL[d.verdict] as Label, score: d.score, costUsd: d.costUsd, latencyMs: Math.round(performance.now() - t0), stub: false, deepChecked: true };
    }
    if (config === "judge") {
      const j = await runSpecialist("judge", p, trial);
      return { ...single(j, t0), judgeLive: j.live };
    }
    const tri = await runSpecialist("triage", p, trial);
    if (config === "triage") return { ...single(tri, t0), triageLive: tri.live };
    const kept = passesTriage(tri, cfg);
    const jud = kept && cfg.judge ? await runSpecialist("judge", p, trial) : undefined;
    const deep = kept && config === "orchestrated" ? await deepCheckTrial(p, trial) : null;
    const ok = deep && !deep.error ? deep : null;
    const c = combine(tri, jud, ok ? { verdict: ok.verdict, score: ok.score } : null, cfg);
    return {
      label: LABEL[c.verdict] as Label,
      score: c.score,
      costUsd: tri.costUsd + (jud?.costUsd ?? 0) + (deep?.costUsd ?? 0),
      latencyMs: Math.round(performance.now() - t0),
      stub: tri.stub,
      agreement: c.info.agreement,
      deepChecked: !!ok,
      triageLive: tri.live,
      judgeLive: jud?.live,
      error: deep?.error,
    };
  } catch (e) {
    return { label: 0, score: 0, costUsd: 0, latencyMs: Math.round(performance.now() - t0), stub: false, error: e instanceof Error ? e.message : String(e) };
  }
}
