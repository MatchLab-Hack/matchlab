/**
 * MatchLab engine. Public contract (see VISION.md): matchPatient(note, opts?) => Promise<MatchResult>.
 * Pipeline: PII scrub -> retrieval (Qwen3-Embedding-8B over cached trials)
 * -> criterion check (Nemotron Super, configurable); the Lightning pre-filter and few-shot are options, off by default (eval: no cascade beat Super alone) -> ranked result with cost and latency.
 * Additive optional fields (`meta`, `screen`, `reason`, `redFlags`) are used by the UI; the contract fields are unchanged.
 */
import { runCascade } from "./cascade";
import { candidatesForText } from "./cases";
import { EMBED_MODEL } from "./models";
import { scrubPII } from "./pii";

export type Verdict = "eligible" | "excluded" | "not_relevant";

export type MatchCriterion = {
  text: string;
  kind: "inclusion" | "exclusion";
  status: "met" | "violated" | "unclear";
  evidence?: string; // exact sentence quoted from the note
  question?: string; // follow-up question when status is "unclear"
  reason?: string;
};

export type MatchTrial = {
  nctId: string;
  title: string;
  score: number; // 0..1
  verdict: Verdict;
  criteria: MatchCriterion[];
  screen?: { verdict: "likely" | "unlikely"; reason: string };
  redFlags?: number;
};

export type MatchResult = {
  trials: MatchTrial[];
  costUsd: number;
  latencyMs: number;
  models: string[];
  meta?: {
    note: string; // PII-scrubbed note that models saw
    redactions: number;
    stub: boolean;
    retrievalSource: "cache" | "live";
    candidates: number;
    survivors: number;
    stage0CostUsd: number;
    stage1CostUsd: number;
    stage2CostUsd: number;
    errors: number;
    fallbacksUsed: string[]; // models that answered as fallback
    fewShot: { enabled: boolean; cases: number; costUsd: number }; // "adapted with N similar labelled cases"
    preFilter: boolean; // Lightning pre-filter ran (off in the demo path)
    screenModel: string;
    criteriaModel: string;
  };
};

const VERDICT: Verdict[] = ["not_relevant", "excluded", "eligible"];

export async function matchPatient(note: string, opts: { maxTrials?: number; fewShot?: boolean; prefilter?: boolean } = {}): Promise<MatchResult> {
  const t0 = performance.now();
  const scrubbed = scrubPII(note);
  const cand = await candidatesForText(scrubbed.text, opts.maxTrials ?? 6);
  if (!cand.trials.length) throw new Error("No candidate trials found");
  const r = await runCascade(scrubbed.text, cand.trials, { maxSurvivors: opts.maxTrials ?? 6, fewShot: opts.fewShot ?? false, prefilter: opts.prefilter ?? false });
  const models = [...new Set([...(cand.embedded || r.stats.fewShotCases > 0 ? [EMBED_MODEL] : []), ...r.models.used])];
  return {
    trials: r.results.map((t) => ({
      nctId: t.nctId,
      title: t.title,
      score: Math.max(0, Math.min(1, t.score)),
      verdict: VERDICT[t.label],
      criteria: t.criteria.map((c) => ({ text: c.text, kind: c.type, status: c.status, evidence: c.evidence || undefined, question: c.question || undefined, reason: c.reason })),
      screen: r.models.prefilter ? t.screen : undefined,
      redFlags: t.redFlags.length,
    })),
    costUsd: r.stats.costUsd + cand.embedCostUsd,
    latencyMs: Math.round(performance.now() - t0),
    models,
    meta: {
      note: scrubbed.text,
      redactions: scrubbed.redactions,
      stub: r.stub,
      retrievalSource: cand.source,
      candidates: r.stats.candidates,
      survivors: r.stats.survivors,
      stage0CostUsd: cand.embedCostUsd,
      stage1CostUsd: r.stats.stage1CostUsd,
      stage2CostUsd: r.stats.stage2CostUsd,
      errors: r.stats.errors,
      fallbacksUsed: r.models.fallbacksUsed,
      fewShot: { enabled: opts.fewShot ?? false, cases: r.stats.fewShotCases, costUsd: r.stats.fewShotCostUsd },
      preFilter: r.models.prefilter,
      screenModel: r.models.screen,
      criteriaModel: r.models.criteria,
    },
  };
}
