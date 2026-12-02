/**
 * The chat's "Thinking" block: orchestrator trace steps folded into a few readable phases
 * (read the document, search, triage fan-out, judges, Nemotron criterion check, answer).
 * Built on the streamed step contract of /api/agent (engine/orchestrator/types TraceStep).
 */
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";

export type Phase = {
  key: string;
  label: string;
  agent: "orchestrator" | "triage" | "judge" | "nemotron" | "reader" | "retrieval";
  status: "running" | "done" | "error";
  /** Fan-out phases: one dot per subagent (trial), coloured by its state. */
  fan?: { id: string; status: AgentStep["status"]; verdict?: AgentStep["verdict"]; title?: string }[];
};

const done = (s: AgentStep) => s.status !== "running";

function fan(steps: AgentStep[]) {
  const byTrial = new Map<string, AgentStep>();
  for (const s of steps) byTrial.set(s.nctId ?? s.id, s);
  return [...byTrial.entries()].map(([id, s]) => ({ id, status: s.status, verdict: s.verdict, title: s.title }));
}

function phaseStatus(steps: AgentStep[]): Phase["status"] {
  if (steps.some((s) => s.status === "running")) return "running";
  return steps.some((s) => s.status === "error") && steps.every((s) => s.status === "error") ? "error" : "done";
}

/** Latest version of every step (the stream re-sends a step when it finishes), in start order. */
export function latestSteps(steps: AgentStep[]): AgentStep[] {
  const m = new Map<string, AgentStep>();
  for (const s of steps) m.set(s.id, s);
  return [...m.values()].sort((a, b) => a.startedMs - b.startedMs);
}

export function phases(all: AgentStep[]): Phase[] {
  const steps = latestSteps(all);
  const of = (name: AgentStep["step"]) => steps.filter((s) => s.step === name);
  const out: Phase[] = [];
  const plan = of("plan")[0];
  if (plan) out.push({ key: "plan", label: done(plan) ? (plan.mode === "advisory" ? "Planned: specialists advise, Nemotron decides" : "Planned the screening") : "Planning the screening", agent: "orchestrator", status: plan.status === "error" ? "error" : done(plan) ? "done" : "running" });
  const read = of("read_document");
  if (read.length) out.push({ key: "read", label: phaseStatus(read) === "running" ? "Reading the document (Nemotron 3.5 Super VL)" : "Read the document (Nemotron 3.5 Super VL)", agent: "reader", status: phaseStatus(read) });
  const search = of("search_trials").filter((s) => !s.parentId);
  if (search.length) {
    const s = search[search.length - 1];
    out.push({ key: "search", label: done(s) ? s.summary || "Found the candidate trials" : "Searching candidate trials (Qwen3-Embedding-8B)", agent: "retrieval", status: phaseStatus(search) });
  }
  const triage = of("screen_trial").filter((s) => s.agent === "triage");
  if (triage.length) out.push({ key: "triage", label: `${phaseStatus(triage) === "running" ? "Running" : "Ran"} ${triage.length} triage subagent${triage.length === 1 ? "" : "s"}`, agent: "triage", status: phaseStatus(triage), fan: fan(triage) });
  const judge = of("judge_trial");
  if (judge.length) out.push({ key: "judge", label: `Eligibility judge on ${judge.length} relevant trial${judge.length === 1 ? "" : "s"}`, agent: "judge", status: phaseStatus(judge), fan: fan(judge) });
  const deep = of("deep_check");
  if (deep.length) out.push({ key: "deep", label: `Nemotron ${phaseStatus(deep) === "running" ? "checks" : "checked"} the top ${deep.length} trial${deep.length === 1 ? "" : "s"} criterion by criterion`, agent: "nemotron", status: phaseStatus(deep), fan: fan(deep) });
  const ans = of("answer")[0];
  if (ans) out.push({ key: "answer", label: done(ans) ? "Ranked the trials and wrote the answer" : "Writing the answer", agent: "orchestrator", status: ans.status === "error" ? "error" : done(ans) ? "done" : "running" });
  return out;
}

/** Collapsed one-liner numbers: wall time, agents that worked (orchestrator + every subagent and check), cost. */
export function workSummary(all: AgentStep[], elapsedMs: number) {
  const steps = latestSteps(all);
  const agents = 1 + steps.filter((s) => s.agent === "triage" || s.agent === "judge" || s.step === "deep_check" || s.step === "read_document").length;
  const costUsd = steps.reduce((a, s) => a + (s.costUsd || 0), 0);
  return { seconds: elapsedMs / 1000, agents, costUsd };
}
