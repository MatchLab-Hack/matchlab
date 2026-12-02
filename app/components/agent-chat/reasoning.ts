/**
 * Numbers for the reasoning block's collapsed line ("Worked for 5.7 s · 13 agents · $0.0005").
 * The phase lines themselves come from the orchestrator's chat event contract (engine/orchestrator/events.ts).
 */
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { latestSteps } from "@/engine/orchestrator/events";

/** Wall time, agents that worked (orchestrator + every subagent, check and document reader), total cost. */
export function workSummary(all: AgentStep[], elapsedMs: number) {
  const steps = latestSteps(all);
  const agents = 1 + steps.filter((s) => s.agent === "triage" || s.agent === "judge" || s.step === "deep_check" || s.step === "read_document").length;
  const costUsd = steps.reduce((a, s) => a + (s.costUsd || 0), 0);
  return { seconds: elapsedMs / 1000, agents, costUsd };
}
