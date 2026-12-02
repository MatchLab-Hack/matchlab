import { describe, expect, it, vi } from "vitest";
import type { MatchResult } from "@/engine";
import { createVoiceToolRouter } from "@/app/components/voice/tools";

const result = { trials: [{ nctId: "NCT1", title: "Diabetes trial", verdict: "eligible", score: 0.7, criteria: [] }], costUsd: 0.001, latencyMs: 1, models: [] } as unknown as MatchResult;

describe("voice screen_patient in the agent chat", () => {
  it("a described patient runs the chat's live screening, not a silent API call", async () => {
    const screenPatient = vi.fn(async () => ({ note: "58-year-old woman with type 2 diabetes, HbA1c 8.4%.", result }));
    const f = vi.fn();
    const setContext = vi.fn();
    const run = createVoiceToolRouter({ fetch: f as unknown as typeof fetch, getContext: () => ({}), setContext, screenPatient });
    const o = await run("screen_patient", JSON.stringify({ patient_id: "", patient_summary: "58-year-old woman with type 2 diabetes, HbA1c 8.4%." }));
    expect(screenPatient).toHaveBeenCalledWith({ text: "58-year-old woman with type 2 diabetes, HbA1c 8.4%." });
    expect(f).not.toHaveBeenCalled();
    expect(o.ok).toBe(true);
    expect(setContext).toHaveBeenCalled();
  });

  it("a described patient replaces the one on screen (no stale read-back)", async () => {
    const screenPatient = vi.fn(async () => ({ note: "n", result }));
    const run = createVoiceToolRouter({ fetch: vi.fn() as unknown as typeof fetch, getContext: () => ({ note: "old patient", result }), screenPatient });
    await run("screen_patient", JSON.stringify({ patient_id: "", patient_summary: "62-year-old man with idiopathic pulmonary fibrosis on nintedanib." }));
    expect(screenPatient).toHaveBeenCalledTimes(1);
  });

  it("without a description it reads back the patient on screen", async () => {
    const screenPatient = vi.fn();
    const run = createVoiceToolRouter({ fetch: vi.fn() as unknown as typeof fetch, getContext: () => ({ note: "n", result }), screenPatient });
    const o = await run("screen_patient", JSON.stringify({ patient_id: "", patient_summary: "" }));
    expect(screenPatient).not.toHaveBeenCalled();
    expect(o.output.patient).toBe("patient on screen");
  });
});
