/**
 * MatchLab engine. Public contract (see VISION.md): matchPatient(note, opts?) => Promise<MatchResult>.
 * Pipeline: PII scrub -> retrieval (Qwen3-Embedding-8B over cached trials)
 * -> criterion check (Nemotron Super, configurable); the Lightning pre-filter and few-shot are options, off by default (eval: no cascade beat Super alone) -> ranked result with cost and latency.
 * Additive optional fields (`meta`, `screen`, `reason`, `redFlags`) are used by the UI; the contract fields are unchanged.
 */
import { runCascade } from "./cascade";
import { candidatesForText } from "./cases";
import { EMBED_MODEL, SUPER_120B } from "./models";
import { scrubPII } from "./pii";
import { directVerdict, VERDICT_MODEL } from "./verdict";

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
  /** Hybrid mode only: the direct verdict model and the criterion breakdown agree or not ("unclear, please check" card). */
  check?: "agree" | "disagree";
  verdictReason?: string;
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
    verdictMode: "pipeline" | "hybrid";
    verdictCostUsd: number;
    verdictModel?: string;
    errors: number;
    fallbacksUsed: string[]; // models that answered as fallback
    fewShot: { enabled: boolean; cases: number; costUsd: number }; // "adapted with N similar labelled cases"
    preFilter: boolean; // Lightning pre-filter ran (off in the demo path)
    screenModel: string;
    criteriaModel: string;
  };
};

const VERDICT_MODE = (): "pipeline" | "hybrid" => (process.env.MATCHLAB_VERDICT_MODE === "pipeline" ? "pipeline" : "hybrid");
/**
 * A real conflict between the direct verdict and the criterion breakdown (not just a different class):
 * the verdict says eligible but an exclusion criterion applies, or the verdict says not eligible but every criterion is met.
 */
export function conflict(label: number, t: { criteria: { status: string }[]; redFlags: unknown[] }): boolean {
  if (!t.criteria.length) return false;
  if (label === 2) return t.redFlags.length > 0;
  return t.criteria.every((c) => c.status === "met");
}

const VERDICT: Verdict[] = ["not_relevant", "excluded", "eligible"];

export async function matchPatient(note: string, opts: { maxTrials?: number; fewShot?: boolean; prefilter?: boolean; verdictMode?: "pipeline" | "hybrid" } = {}): Promise<MatchResult> {
  const t0 = performance.now();
  const scrubbed = scrubPII(note);
  const cand = await candidatesForText(scrubbed.text, opts.maxTrials ?? 6);
  if (!cand.trials.length) throw new Error("No candidate trials found");
  const mode = opts.verdictMode ?? VERDICT_MODE();
  // Hybrid: the direct VL verdict and the Super 120B criterion breakdown run in parallel.
  const [r, verdicts] = await Promise.all([
    runCascade(scrubbed.text, cand.trials, { maxSurvivors: opts.maxTrials ?? 6, fewShot: opts.fewShot ?? false, prefilter: opts.prefilter ?? false, ...(mode === "hybrid" ? { criteriaModel: SUPER_120B } : {}) }),
    mode === "hybrid" ? Promise.all(cand.trials.map((t) => directVerdict(scrubbed.text, t).catch(() => null))) : Promise.resolve(null),
  ]);
  const vmap = new Map(cand.trials.map((t, i) => [t.nctId, verdicts?.[i] ?? null]));
  const verdictCost = (verdicts ?? []).reduce((a, v) => a + (v?.costUsd ?? 0), 0);
  const models = [...new Set([...(mode === "hybrid" ? [VERDICT_MODEL] : []), ...(cand.embedded || r.stats.fewShotCases > 0 ? [EMBED_MODEL] : []), ...r.models.used])];
  return {
    trials: r.results.map((t) => {
      const v = vmap.get(t.nctId) ?? null;
      const label = mode === "hybrid" && v ? v.label : t.label;
      // Hybrid ranking: the direct verdict decides the class, the criterion score orders within it.
      const score = mode === "hybrid" && v ? (label === 2 ? 0.4 + 0.6 * Math.max(0.2, t.score) : label === 1 ? 0.3 * Math.max(0.2, t.score) : 0) : t.score;
      return {
        nctId: t.nctId,
        title: t.title,
        score: Math.max(0, Math.min(1, score)),
        verdict: VERDICT[label],
        criteria: t.criteria.map((c) => ({ text: c.text, kind: c.type, status: c.status, evidence: c.evidence || undefined, question: c.question || undefined, reason: c.reason })),
        screen: r.models.prefilter ? t.screen : undefined,
        redFlags: t.redFlags.length,
        ...(mode === "hybrid" && v ? { check: conflict(v.label, t) ? ("disagree" as const) : ("agree" as const), verdictReason: v.reason } : {}),
      };
    }).sort((a, b) => b.score - a.score),
    costUsd: r.stats.costUsd + cand.embedCostUsd + verdictCost,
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
      verdictMode: mode,
      verdictCostUsd: verdictCost,
      verdictModel: mode === "hybrid" ? VERDICT_MODEL : undefined,
      errors: r.stats.errors,
      fallbacksUsed: r.models.fallbacksUsed,
      fewShot: { enabled: opts.fewShot ?? false, cases: r.stats.fewShotCases, costUsd: r.stats.fewShotCostUsd },
      preFilter: r.models.prefilter,
      screenModel: r.models.screen,
      criteriaModel: r.models.criteria,
    },
  };
}
