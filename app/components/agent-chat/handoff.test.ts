import { describe, expect, it } from "vitest";
import type { MatchResult } from "@/engine";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { decodeSession, encodeSession } from "./open";
import { agentStepToChat, screeningBody, screenWithAgent } from "./screening";

const result = {
  trials: [{ nctId: "NCT00000001", title: "Fibrosis trial", verdict: "eligible", score: 0.8, criteria: [{ kind: "exclusion", text: "Non-fibrotic ILD", status: "met", evidence: "", reason: "", question: "" }] }],
  costUsd: 0.002,
  latencyMs: 9000,
  models: ["nvidia/Nemotron-3.5-Super-VL"],
} as unknown as MatchResult;

describe("Screen -> agent handoff", () => {
  it("round-trips the same patient note, result and label", () => {
    const s = decodeSession(encodeSession({ note: "62-year-old man with idiopathic pulmonary fibrosis.", result, patientLabel: "Typed patient" }));
    expect(s?.note).toBe("62-year-old man with idiopathic pulmonary fibrosis.");
    expect(s?.patientLabel).toBe("Typed patient");
    expect(s?.result.trials[0].nctId).toBe("NCT00000001");
    expect(s?.result.trials[0].criteria[0].status).toBe("met");
  });

  it("ignores missing, broken or empty sessions (the agent then shows its start screen)", () => {
    expect(decodeSession(null)).toBeNull();
    expect(decodeSession("{not json")).toBeNull();
    expect(decodeSession(JSON.stringify({ note: "x", result: { trials: [] }, patientLabel: "P" }))).toBeNull();
  });

  it("falls back to a neutral label", () => {
    expect(decodeSession(JSON.stringify({ note: "n", result }))?.patientLabel).toBe("Custom note");
  });
});

describe("agent chat screening input", () => {
  it("accepts a typed note of at least a sentence, or an example patient id", () => {
    expect(screeningBody({ text: "  58-year-old woman with type 2 diabetes, HbA1c 8.4%.  " })).toEqual({ body: { text: "58-year-old woman with type 2 diabetes, HbA1c 8.4%." } });
    expect(screeningBody({ patientId: "12" })).toEqual({ body: { patientId: "12" } });
    expect(screeningBody({ text: "cough" })).toHaveProperty("error");
  });

  it("maps orchestrator steps onto the live panel (specialists get their own lane)", () => {
    const step = { id: "s1", step: "screen_trial", agent: "triage", model: "m", startedMs: 10, endedMs: 40, costUsd: 0.0001, status: "done", summary: "Relevant", nctId: "NCT1", verdict: "eligible" } as AgentStep;
    expect(agentStepToChat(step)).toMatchObject({ step: "screen_trial:triage", agent: "specialist", trialId: "NCT1", status: "done", endedMs: 40 });
    expect(agentStepToChat({ ...step, agent: "nemotron", status: "unclear", endedMs: undefined })).toMatchObject({ agent: "orchestrator", status: "done", verdict: "unclear", endedMs: 10 });
  });

  it("streams orchestrator steps and resolves with the result", async () => {
    const lines = [JSON.stringify({ type: "step", step: { id: "a", step: "plan", agent: "orchestrator", model: "m", startedMs: 0, costUsd: 0, status: "running", summary: "Planning" } }), JSON.stringify({ type: "event", event: { step: "retrieve", label: "x", status: "done", agents: [], totals: { ms: 0, costUsd: 0, trials: 0 } } }), JSON.stringify({ type: "partial", result: { trials: [] } }), JSON.stringify({ type: "result", result })].join("\n") + "\n";
    const f = (async () => new Response(lines, { status: 200 })) as unknown as typeof fetch;
    const steps: string[] = [];
    const r = await screenWithAgent({ text: "62-year-old man with idiopathic pulmonary fibrosis." }, (s) => steps.push(s.summary), f);
    expect(steps).toEqual(["Planning"]);
    expect(r.trials).toHaveLength(1);
  });

  it("surfaces a stream error", async () => {
    const f = (async () => new Response(JSON.stringify({ type: "error", error: "boom" }) + "\n", { status: 200 })) as unknown as typeof fetch;
    await expect(screenWithAgent({ text: "x".repeat(30) }, () => {}, f)).rejects.toThrow("boom");
  });
});
