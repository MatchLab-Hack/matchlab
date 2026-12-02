/**
 * Turn a flat agent trace (TraceStep[] from engine/orchestrator) into what the orb views draw:
 * one row per candidate trial (triage -> judge -> Nemotron check -> follow-up) plus the top-level phases.
 * Pure and framework-free so the agent chat can reuse it.
 */
import type { StepName, TraceStep } from "@/engine/orchestrator/types";

export type { TraceStep };

export interface TrialRow {
  nctId: string;
  title: string;
  triage?: TraceStep;
  judge?: TraceStep;
  deep?: TraceStep;
  nurse?: TraceStep;
  /** Final state of the row for its label. */
  outcome: "running" | "eligible" | "excluded" | "not_relevant" | "unclear" | "dropped" | "unchecked" | "waiting" | "error" | "relevant" | "judged_eligible" | "judged_excluded";
  /** A later stage is still working on this row (the label shows the latest finished result). */
  pending: boolean;
  /** The specialists and Nemotron disagree on eligibility (amber + "?"). */
  disagree: boolean;
}

export interface Phase {
  step: StepName;
  label: string;
  status: TraceStep["status"] | "pending";
  ms?: number;
  costUsd: number;
  count?: number;
  summary?: string;
}

export interface TraceModel {
  rows: TrialRow[];
  phases: Phase[];
  orchestrator: { status: "running" | "done" | "error"; plan?: string; answer?: string };
  totalCostUsd: number;
  elapsedMs: number;
  running: boolean;
  /** Specialists advise (order the checks, flag disagreements), Nemotron decides every verdict. */
  advisory: boolean;
}

const PHASES: { step: StepName; label: string }[] = [
  { step: "plan", label: "Plan" },
  { step: "read_document", label: "Read document" },
  { step: "search_trials", label: "Search" },
  { step: "screen_trial", label: "Triage" },
  { step: "judge_trial", label: "Judge" },
  { step: "deep_check", label: "Nemotron check" },
  { step: "ask_nurse", label: "Follow-ups" },
  { step: "answer", label: "Answer" },
];

/** Sort order of rows: top hits first, obviously irrelevant ones last. */
const RANK: Record<TrialRow["outcome"], number> = {
  eligible: 0, unclear: 1, judged_eligible: 2, relevant: 3, running: 4, waiting: 5, excluded: 6, judged_excluded: 7, unchecked: 8, error: 9, not_relevant: 10, dropped: 11,
};

/** Rows the trace greys out and collapses behind "N not relevant" once triage is in. */
export const isIrrelevant = (r: TrialRow) => r.outcome === "not_relevant" || r.outcome === "dropped";

const dur = (s: TraceStep) => (s.endedMs !== undefined ? s.endedMs - s.startedMs : undefined);

export function buildTraceModel(trace: TraceStep[], opts: { done?: boolean } = {}): TraceModel {
  // latest version of each step id wins (the stream sends updates)
  const byId = new Map<string, TraceStep>();
  for (const s of trace) byId.set(s.id, s);
  const steps = [...byId.values()];

  const rows = new Map<string, TrialRow>();
  const row = (s: TraceStep) => {
    let r = rows.get(s.nctId!);
    if (!r) { r = { nctId: s.nctId!, title: s.title ?? "", outcome: "waiting", pending: false, disagree: false }; rows.set(s.nctId!, r); }
    return r;
  };
  for (const s of steps) {
    if (!s.nctId) continue;
    if (s.agent === "triage") row(s).triage = s;
    else if (s.agent === "judge") row(s).judge = s;
    else if (s.agent === "nemotron" && s.parentId) row(s).deep = s;
    else if (s.agent === "nurse") row(s).nurse = s;
  }
  const anyDeep = steps.some((s) => s.step === "deep_check");
  const finished = opts.done || steps.some((s) => s.step === "answer" && s.status !== "running");
  const advisory = steps.some((s) => s.step === "plan" && s.mode === "advisory");
  const isDone = (s?: TraceStep) => !!s && s.status !== "running";
  for (const r of rows.values()) {
    r.disagree = !!r.nurse;
    r.pending = [r.triage, r.judge, r.deep].some((s) => s?.status === "running");
    // The label always shows the latest FINISHED result, live (triage -> judge -> Nemotron); later stages override.
    if (r.nurse) r.outcome = "unclear";
    else if (r.deep?.status === "error") r.outcome = "error";
    else if (isDone(r.deep) && r.deep!.verdict) r.outcome = r.deep!.verdict;
    else if (!advisory && r.triage?.verdict === "not_relevant" && isDone(r.triage) && r.judge === undefined && (anyDeep || finished)) r.outcome = "dropped";
    else if (finished && anyDeep && !r.deep) r.outcome = r.triage?.verdict === "not_relevant" ? "not_relevant" : "unchecked";
    else if (isDone(r.judge) && r.judge!.verdict && r.judge!.status !== "error") r.outcome = r.judge!.verdict === "eligible" ? "judged_eligible" : "judged_excluded";
    else if (isDone(r.triage) && r.triage!.verdict && r.triage!.status !== "error") r.outcome = r.triage!.verdict === "not_relevant" ? "not_relevant" : "relevant";
    else if (r.pending) r.outcome = "running";
    else r.outcome = "waiting";
    if (r.outcome === "running") r.pending = false; // "Working" already says it
  }
  // Top hits first once triage is in (stable before that, so rows do not jump while the fan-out starts).
  const triageDone = steps.some((s) => s.step === "screen_trial" && !s.parentId && s.status !== "running") || [...rows.values()].every((r) => !r.triage || isDone(r.triage));
  const ordered = [...rows.values()];
  if (triageDone && rows.size) {
    const pos = new Map(ordered.map((r, i) => [r.nctId, i]));
    ordered.sort((a, b) => RANK[a.outcome] - RANK[b.outcome] || (b.triage?.verdict !== "not_relevant" ? b.triage?.confidence ?? 0 : 0) - (a.triage?.verdict !== "not_relevant" ? a.triage?.confidence ?? 0 : 0) || pos.get(a.nctId)! - pos.get(b.nctId)!);
  }

  const phases: Phase[] = [];
  for (const p of PHASES) {
    const top = steps.filter((s) => s.step === p.step && !s.parentId && s.agent !== "nurse");
    const kids = steps.filter((s) => s.step === p.step && (s.parentId || s.agent === "nurse"));
    const all = top.length ? top : kids;
    if (!all.length) { if (p.step !== "read_document" && p.step !== "ask_nurse") phases.push({ step: p.step, label: p.label, status: "pending", costUsd: 0 }); continue; }
    const status: Phase["status"] = all.some((s) => s.status === "running") ? "running" : all.some((s) => s.status === "error") && all.every((s) => s.status !== "done") ? "error" : "done";
    const start = Math.min(...all.map((s) => s.startedMs));
    const end = Math.max(...all.map((s) => s.endedMs ?? s.startedMs));
    phases.push({
      step: p.step,
      label: p.label,
      status,
      ms: status === "running" ? undefined : end - start,
      costUsd: (top.length ? top : kids).reduce((a, s) => a + s.costUsd, 0),
      count: kids.length || undefined,
      summary: top[top.length - 1]?.summary,
    });
  }

  const plan = steps.find((s) => s.step === "plan");
  const answer = steps.find((s) => s.step === "answer");
  const totalCostUsd = steps.filter((s) => !s.parentId).reduce((a, s) => a + s.costUsd, 0);
  const running = !finished;
  return {
    rows: ordered,
    phases,
    orchestrator: { status: plan?.status === "error" && !answer ? "error" : running ? "running" : "done", plan: plan?.summary, answer: answer?.summary },
    totalCostUsd,
    elapsedMs: Math.max(0, ...steps.map((s) => s.endedMs ?? s.startedMs)),
    running,
    advisory,
  };
}

export const durMs = dur;

/** True when a specialist step ran on the Nemotron stand-in, not on a fine-tuned endpoint. */
export const isStandin = (model?: string) => !model || /nemotron|lightning/i.test(model);

/** Honest name of a specialist from the model that actually ran (mirrors engine specialistLabel). */
export function specialistName(kind: "triage" | "judge", model?: string): string {
  const role = kind === "triage" ? "Triage" : "Eligibility judge";
  return `${role} (${isStandin(model) ? "Nemotron 3.5 Lightning" : kind === "triage" ? "fine-tuned Qwen3-8B" : "fine-tuned Qwen3-32B"})`;
}

/** Which specialist models ran in this trace, for the card's subtitle ("" when none yet). */
export function specialistModelsLine(rows: TrialRow[]): string {
  const names = new Set<string>();
  for (const r of rows) {
    if (r.triage) names.add(isStandin(r.triage.model) ? "Nemotron 3.5 Lightning" : "fine-tuned Qwen3-8B");
    if (r.judge) names.add(isStandin(r.judge.model) ? "Nemotron 3.5 Lightning" : "fine-tuned Qwen3-32B");
  }
  return [...names].join(" and ");
}
