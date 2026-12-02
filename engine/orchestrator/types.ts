/**
 * Types for the agent mode: a Nemotron 3.5 Super VL orchestrator that plans, fans out one specialist
 * subagent per candidate trial, deep-checks the top trials and explains the result.
 * Everything here EXTENDS the MatchResult contract (VISION.md); no contract field changes.
 */
import type { MatchResult, MatchTrial, Verdict } from "../index";

export type SpecialistKind = "triage" | "judge";
export type AgentRole = "orchestrator" | "reader" | "retrieval" | SpecialistKind | "nemotron" | "nurse";
export type StepName = "plan" | "read_document" | "search_trials" | "screen_trial" | "judge_trial" | "deep_check" | "ask_nurse" | "answer";
export type StepStatus = "running" | "done" | "error" | "skipped" | "unclear";

/** One entry of the agent trace. Times are milliseconds since the start of the run. */
export interface TraceStep {
  id: string;
  step: StepName;
  agent: AgentRole;
  model: string;
  startedMs: number;
  endedMs?: number;
  costUsd: number;
  status: StepStatus;
  summary: string;
  /** Fan-out children (one specialist or deep check per trial) point at their parent step. */
  parentId?: string;
  nctId?: string;
  title?: string;
  verdict?: Verdict;
  confidence?: number;
  /** On the plan step: "advisory" = specialists advise (order the checks), Nemotron decides every verdict; "gate" = triage may drop trials. */
  mode?: "advisory" | "gate" | "pipeline";
}

export interface SpecialistVerdict {
  kind: SpecialistKind;
  /** triage: eligible / excluded = relevant, not_relevant = drop; judge: eligible / excluded only. */
  verdict: Verdict;
  /** triage: confidence in relevant vs not relevant; judge: confidence in eligible vs excluded (0..1). */
  confidence: number;
  reason: string;
  model: string;
  /** true = the fine-tuned specialist endpoint answered; false = the Nemotron stand-in. */
  live: boolean;
  stub: boolean;
  costUsd: number;
  latencyMs: number;
  error?: string;
}

export type Agreement = "agree" | "disagree" | "specialist_only";

/** Per-trial agent info attached to each trial of an orchestrated result (additive field). */
export type SpecialistBrief = Pick<SpecialistVerdict, "verdict" | "confidence" | "reason" | "model" | "live">;
export interface TrialAgentInfo {
  triage?: SpecialistBrief;
  judge?: SpecialistBrief;
  /** The specialists' combined view: not relevant from triage, else the judge's verdict (else triage's). */
  specialist?: SpecialistBrief;
  nemotron?: Verdict;
  agreement: Agreement;
  /** "unclear, please check" when the specialist and Nemotron disagree. */
  status: "agreed" | "unclear, please check" | "screened out" | "specialist only";
  question?: string;
}

export type AgentTrial = MatchTrial & { agent?: TrialAgentInfo };

export interface AgentMeta {
  /** "pipeline" = the fast stream without specialists (MATCHLAB_AGENT_MODE=pipeline). */
  mode: "orchestrator" | "pipeline";
  /** true when MATCHLAB_TRIAGE_GATE > 1: specialists advise, Nemotron decides. */
  advisory: boolean;
  orchestratorModel: string;
  triageModel: string;
  triageLive: boolean;
  judgeModel: string;
  judgeLive: boolean;
  criteriaModel: string;
  /** The orchestrator's plan, in its own words. */
  plan: string;
  /** Final 1-3 sentence explanation by the orchestrator. */
  explanation: string;
  turns: number;
  /** Steps the controller had to complete because the orchestrator skipped them or failed. */
  controllerCompleted: string[];
  disagreements: number;
  orchestratorCostUsd: number;
  triageCostUsd: number;
  judgeCostUsd: number;
  deepCheckCostUsd: number;
  /** Advisory mode: true on the early result streamed before the specialists and the summary are in. */
  partial?: boolean;
}

export type OrchestratedResult = Omit<MatchResult, "trials"> & { trials: AgentTrial[]; trace: TraceStep[]; agent: AgentMeta };

/** Decision knobs shared by the live orchestrator and the eval hook, so the eval measures the live logic. */
export interface CombineConfig {
  /** Drop a trial (no judge, no deep check) when triage says "not_relevant" with at least this confidence. */
  gate: number;
  /** On disagreement, trust the judge over Nemotron only at or above this confidence (> 1 = never). */
  override: number;
  /** Trials the deep check covers at most. */
  maxDeep: number;
  /** false = skip the judge stage (triage -> Nemotron only). */
  judge: boolean;
  /** Candidate trials the search returns (each gets one triage subagent). */
  searchK: number;
  /** Parallel subagent calls. */
  concurrency: number;
}

const num = (v: string | undefined, d: number) => (v !== undefined && v.trim() !== "" && Number.isFinite(Number(v)) ? Number(v) : d);
/**
 * Defaults. MATCHLAB_TRIAGE_GATE > 1 makes triage advisory only (it orders the deep check, never drops a trial),
 * so labels equal the Nemotron check alone; MATCHLAB_JUDGE_OVERRIDE <= 1 lets a confident judge overrule Nemotron.
 */
export const DEFAULT_COMBINE: CombineConfig = {
  gate: num(process.env.MATCHLAB_TRIAGE_GATE, 0.9),
  override: num(process.env.MATCHLAB_JUDGE_OVERRIDE, 1.01),
  maxDeep: 6,
  judge: process.env.MATCHLAB_JUDGE !== "off",
  searchK: 10,
  concurrency: 10,
};
