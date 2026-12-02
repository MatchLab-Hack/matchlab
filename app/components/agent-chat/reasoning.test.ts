import { describe, expect, it } from "vitest";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { phases, workSummary } from "./reasoning";

const st = (o: Partial<AgentStep> & Pick<AgentStep, "id" | "step" | "agent">): AgentStep => ({ model: "m", startedMs: 0, costUsd: 0, status: "done", summary: "", ...o });

describe("reasoning block phases", () => {
  const steps: AgentStep[] = [
    st({ id: "p", step: "plan", agent: "orchestrator", mode: "advisory" }),
    st({ id: "s", step: "search_trials", agent: "retrieval", summary: "Found 3 candidate trials", startedMs: 1 }),
    st({ id: "t1", step: "screen_trial", agent: "triage", nctId: "NCT1", startedMs: 2, status: "running" }),
    st({ id: "t1", step: "screen_trial", agent: "triage", nctId: "NCT1", startedMs: 2, verdict: "eligible", costUsd: 0.0001 }),
    st({ id: "t2", step: "screen_trial", agent: "triage", nctId: "NCT2", startedMs: 2, verdict: "not_relevant", costUsd: 0.0001 }),
    st({ id: "j1", step: "judge_trial", agent: "judge", nctId: "NCT1", startedMs: 3 }),
    st({ id: "d1", step: "deep_check", agent: "nemotron", nctId: "NCT1", startedMs: 4, costUsd: 0.0003, status: "running" }),
  ];

  it("folds the stream into readable phases, latest state per step", () => {
    const p = phases(steps);
    expect(p.map((x) => x.key)).toEqual(["plan", "search", "triage", "judge", "deep"]);
    expect(p[1].label).toBe("Found 3 candidate trials");
    expect(p[2]).toMatchObject({ label: "Ran 2 triage subagents", status: "done" });
    expect(p[2].fan?.map((d) => d.verdict)).toEqual(["eligible", "not_relevant"]);
    expect(p[4]).toMatchObject({ status: "running", label: "Nemotron checks the top 1 trial criterion by criterion" });
  });

  it("summarises the work in one line", () => {
    expect(workSummary(steps, 5700)).toEqual({ seconds: 5.7, agents: 5, costUsd: expect.closeTo(0.0005, 6) });
  });
});
