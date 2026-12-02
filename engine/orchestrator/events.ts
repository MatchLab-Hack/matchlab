/**
 * Chat-friendly agent events, derived from the agent trace (pure, no server deps: the chat UI can import it too).
 * The agent chat renders these as a live "reasoning" block: one line per phase, updated in place by `step`.
 *
 * Contract (NDJSON line from POST /api/agent with stream=true): {"type":"event","event":AgentEvent}
 *   read_document -> retrieve -> triage_fanout -> judge_fanout -> deep_check -> done
 * A phase can be sent many times (each subagent update); the latest event for a `step` replaces the earlier one.
 */
import type { Verdict } from "../index";
import type { AgentRole, StepName, TraceStep } from "./types";

export type AgentEventStep = "read_document" | "retrieve" | "triage_fanout" | "judge_fanout" | "deep_check" | "done";

/** Model family, for colours: nemotron = NVIDIA green, qwen = Qwen violet / indigo. */
export type AgentFamily = "nemotron" | "qwen";

export interface AgentEventAgent {
  /** Trace step id (stable across updates). */
  id: string;
  role: AgentRole;
  model: string;
  family: AgentFamily;
  status: TraceStep["status"];
  nctId?: string;
  title?: string;
  verdict?: Verdict;
  confidence?: number;
  ms?: number;
  costUsd: number;
}

export interface AgentEvent {
  step: AgentEventStep;
  /** One line for the chat, e.g. "Started 6 triage subagents (Nemotron 3.5 Lightning)". */
  label: string;
  status: "running" | "done" | "error";
  /** The subagents of this phase (one per trial for the fan-outs), or the single agent of the phase. */
  agents: AgentEventAgent[];
  totals: { ms: number; costUsd: number; trials: number; relevant?: number; eligible?: number; checked?: number; unclear?: number };
}

const PHASE: Partial<Record<StepName, AgentEventStep>> = {
  read_document: "read_document",
  search_trials: "retrieve",
  screen_trial: "triage_fanout",
  judge_trial: "judge_fanout",
  deep_check: "deep_check",
  ask_nurse: "deep_check",
  answer: "done",
};

export const eventStepOf = (s: Pick<TraceStep, "step">): AgentEventStep | undefined => PHASE[s.step];

const standin = (model: string) => /nemotron|lightning/i.test(model);
export const familyOf = (role: AgentRole, model: string): AgentFamily =>
  role === "retrieval" || ((role === "triage" || role === "judge") && !standin(model)) ? "qwen" : "nemotron";

/** "Nemotron 3.5 Lightning" / "fine-tuned Qwen3-8B" etc.: what actually ran. */
export function modelName(role: AgentRole, model: string): string {
  if (role === "triage" || role === "judge") return standin(model) ? "Nemotron 3.5 Lightning" : role === "triage" ? "fine-tuned Qwen3-8B" : "fine-tuned Qwen3-32B";
  if (/super-vl/i.test(model)) return "Nemotron 3.5 Super VL";
  if (/120b/i.test(model)) return "Nemotron 3 Super 120B";
  if (/lightning/i.test(model)) return "Nemotron 3.5 Lightning";
  return model.split("/").pop() ?? model;
}

const agentOf = (s: TraceStep): AgentEventAgent => ({
  id: s.id, role: s.agent, model: s.model, family: familyOf(s.agent, s.model), status: s.status,
  ...(s.nctId ? { nctId: s.nctId, title: s.title } : {}),
  ...(s.verdict ? { verdict: s.verdict } : {}),
  ...(s.confidence !== undefined ? { confidence: s.confidence } : {}),
  ...(s.endedMs !== undefined ? { ms: Math.round(s.endedMs - s.startedMs) } : {}),
  costUsd: s.costUsd,
});

/** The latest version of every step (the stream sends updates with the same id). */
export function latestSteps(trace: TraceStep[]): TraceStep[] {
  const m = new Map<string, TraceStep>();
  for (const s of trace) m.set(s.id, s);
  return [...m.values()];
}

/** The chat event for one phase, from the trace so far (undefined while the phase has not started). */
export function eventFor(trace: TraceStep[], step: AgentEventStep): AgentEvent | undefined {
  const all = latestSteps(trace);
  const mine = all.filter((s) => PHASE[s.step] === step);
  if (!mine.length) return undefined;
  const parents = mine.filter((s) => !s.parentId && s.agent !== "nurse");
  const kids = mine.filter((s) => s.parentId);
  const nurse = all.filter((s) => s.step === "ask_nurse");
  const agents = (kids.length ? kids : parents).map(agentOf);
  const running = mine.some((s) => s.status === "running");
  const status: AgentEvent["status"] = running ? "running" : parents.length && parents.every((s) => s.status === "error") ? "error" : "done";
  const start = Math.min(...mine.map((s) => s.startedMs));
  const end = Math.max(...mine.map((s) => s.endedMs ?? s.startedMs));
  const costUsd = (parents.length ? parents : kids).reduce((a, s) => a + s.costUsd, 0);
  // fan-out parents announce their size ("Fan-out: 6 triage subagents ..."); children register one by one
  const n = Math.max(kids.length, ...parents.filter((s) => s.step === "screen_trial" || s.step === "judge_trial").map((s) => Number(/(\d+)/.exec(s.summary)?.[1] ?? 0)));
  const doneKids = kids.filter((s) => s.status !== "running");
  const model = modelName(kids[0]?.agent ?? parents[0].agent, kids[0]?.model ?? parents[0].model);
  const totals: AgentEvent["totals"] = { ms: Math.round(end - start), costUsd, trials: n };
  let label = "";
  switch (step) {
    case "read_document":
      label = running ? `Reading document (${model})` : `Read the document (${model})`;
      break;
    case "retrieve": {
      const found = Number(/^(\d+)/.exec(parents[0]?.summary ?? "")?.[1] ?? 0);
      totals.trials = found;
      label = running ? "Searching ClinicalTrials.gov" : `Found ${found} candidate trials`;
      break;
    }
    case "triage_fanout": {
      const rel = doneKids.filter((s) => s.verdict !== "not_relevant").length;
      totals.relevant = rel;
      label = running ? `Started ${n} triage subagents (${model})` : `${n} triage subagents: ${rel} relevant, ${doneKids.length - rel} not relevant`;
      break;
    }
    case "judge_fanout": {
      const el = doneKids.filter((s) => s.verdict === "eligible").length;
      totals.eligible = el;
      label = running ? `Judge subagents on ${n} trials (${model})` : `${n} judge subagents: ${el} eligible, ${doneKids.length - el} excluded`;
      break;
    }
    case "deep_check": {
      const checks = kids.filter((s) => s.agent === "nemotron");
      const el = checks.filter((s) => s.status === "done" && s.verdict === "eligible").length;
      // the parent announces the total up front ("Nemotron checks 6 trial(s)"); children register one by one
      const announced = Math.max(0, ...parents.filter((s) => s.agent === "nemotron").map((s) => Number(/checks (\d+)/.exec(s.summary)?.[1] ?? 0)));
      totals.trials = Math.max(announced, checks.length);
      totals.checked = checks.filter((s) => s.status !== "running").length;
      totals.eligible = el;
      totals.unclear = nurse.length;
      label = running ? `Nemotron checks top ${totals.trials} criterion by criterion` : `Nemotron checked ${totals.trials} trials: ${el} likely eligible${nurse.length ? `, ${nurse.length} unclear, please check` : ""}`;
      break;
    }
    case "done": {
      const checks = all.filter((s) => s.step === "deep_check" && s.parentId);
      totals.trials = checks.length;
      totals.eligible = checks.filter((s) => s.verdict === "eligible").length;
      totals.unclear = nurse.length;
      totals.ms = Math.round(Math.max(0, ...all.map((s) => s.endedMs ?? s.startedMs)));
      totals.costUsd = all.filter((s) => !s.parentId).reduce((a, s) => a + s.costUsd, 0);
      label = running ? "Writing the answer" : `Done: ${totals.eligible} likely eligible${totals.unclear ? `, ${totals.unclear} unclear, please check` : ""}`;
      break;
    }
  }
  return { step, label, status, agents, totals };
}

/** All phase events so far, in order (for a client that gets the whole trace at once). */
export function eventsFor(trace: TraceStep[]): AgentEvent[] {
  return (["read_document", "retrieve", "triage_fanout", "judge_fanout", "deep_check", "done"] as const)
    .map((st) => eventFor(trace, st))
    .filter((e): e is AgentEvent => !!e);
}
