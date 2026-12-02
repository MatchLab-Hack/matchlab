import { describe, expect, it } from "vitest";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { eventsFor } from "@/engine/orchestrator/events";
import { workSummary } from "./reasoning";

const st = (o: Partial<AgentStep> & Pick<AgentStep, "id" | "step" | "agent">): AgentStep => ({ model: "m", startedMs: 0, costUsd: 0, status: "done", summary: "", ...o });

describe("reasoning block", () => {
  const steps: AgentStep[] = [
    st({ id: "p", step: "plan", agent: "orchestrator", mode: "advisory" }),
    st({ id: "s", step: "search_trials", agent: "retrieval", summary: "3 candidate trials", startedMs: 1 }),
    st({ id: "t1", step: "screen_trial", agent: "triage", nctId: "NCT1", parentId: "tp", startedMs: 2, status: "running" }),
    st({ id: "t1", step: "screen_trial", agent: "triage", nctId: "NCT1", parentId: "tp", startedMs: 2, verdict: "eligible", costUsd: 0.0001 }),
    st({ id: "t2", step: "screen_trial", agent: "triage", nctId: "NCT2", parentId: "tp", startedMs: 2, verdict: "not_relevant", costUsd: 0.0001 }),
    st({ id: "d1", step: "deep_check", agent: "nemotron", nctId: "NCT1", parentId: "dp", startedMs: 4, costUsd: 0.0003, status: "running" }),
  ];

  it("phase lines come from the orchestrator's event contract (latest state per step)", () => {
    const ev = eventsFor(steps);
    expect(ev.map((e) => e.step)).toEqual(["retrieve", "triage_fanout", "deep_check"]);
    expect(ev[0].label).toBe("Found 3 candidate trials");
    expect(ev[1].agents).toHaveLength(2);
    expect(ev[2].status).toBe("running");
  });

  it("summarises the work in one line", () => {
    expect(workSummary(steps, 5700)).toEqual({ seconds: 5.7, agents: 4, costUsd: expect.closeTo(0.0005, 6) });
  });
});
