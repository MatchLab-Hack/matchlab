import { describe, expect, it, vi } from "vitest";
import type { MatchResult } from "@/engine";
import { agentChatAsker, createVoiceToolRouter, diffResults, type VoiceContext } from "./tools";

const NOTE = "A 58-year-old woman with type 2 diabetes. Her HbA1c is 8.1%. She takes metformin.";

function result(verdict: MatchResult["trials"][number]["verdict"], hba1c: "met" | "violated" | "unclear" = "violated"): MatchResult {
  return {
    trials: [
      {
        nctId: "NCT00000001",
        title: "Diabetes trial",
        score: 0.82,
        verdict,
        criteria: [
          { text: "HbA1c between 7% and 8%", kind: "inclusion", status: hba1c, evidence: "Her HbA1c is 8.1%." },
          { text: "Type 2 diabetes", kind: "inclusion", status: "met", evidence: "A 58-year-old woman with type 2 diabetes." },
          { text: "Prior insulin use", kind: "exclusion", status: "unclear", question: "Has she ever used insulin?" },
        ],
      },
      { nctId: "NCT00000002", title: "Other trial", score: 0.3, verdict: "not_relevant", criteria: [] },
    ],
    costUsd: 0.0123,
    latencyMs: 4200,
    models: ["nvidia/Nemotron-3.5-Super-VL"],
  };
}

function api(routes: Record<string, (body: any) => unknown>) {
  return vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const h = routes[String(url)];
    if (!h) return new Response(JSON.stringify({ error: "nope" }), { status: 404 });
    return new Response(JSON.stringify(h(init?.body ? JSON.parse(String(init.body)) : undefined)), { status: 200 });
  });
}

function router(fetchMock: ReturnType<typeof api>, ctx: VoiceContext = {}) {
  const state = { ctx };
  const run = createVoiceToolRouter({ fetch: fetchMock as unknown as typeof fetch, getContext: () => state.ctx, setContext: (c) => { state.ctx = c; } });
  return { run, state };
}

describe("voice function-call router", () => {
  it("screen_patient runs the Nemotron match on a demo patient and stores the baseline", async () => {
    const f = api({ "/api/match": () => result("excluded"), "/api/patients": () => ({ patients: [{ id: "7", text: NOTE }] }) });
    const { run, state } = router(f);
    const o = await run("screen_patient", JSON.stringify({ patient_id: "patient 7" }));
    expect(o.ok).toBe(true);
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).toEqual({ patientId: "7" });
    const t = (o.output.trials as any[])[0];
    expect(t).toMatchObject({ nct_id: "NCT00000001", verdict: "excluded", criteria_met: 1 });
    expect(t.red_flags[0].evidence).toBe("Her HbA1c is 8.1%.");
    expect(t.open_questions[0].question).toBe("Has she ever used insulin?");
    expect(o.output.models).toEqual(["nvidia/Nemotron-3.5-Super-VL"]);
    expect(state.ctx.note).toBe(NOTE);
    expect(state.ctx.result?.trials[0].nctId).toBe("NCT00000001");
  });

  it("screen_patient uses the note on screen when no patient id is given, and asks otherwise", async () => {
    const f = api({ "/api/match": () => result("eligible") });
    expect((await router(f).run("screen_patient", '{"patient_id":""}')).output.error).toMatch(/Ask which synthetic demo patient/);
    expect(f).not.toHaveBeenCalled();
    const o = await router(f, { note: NOTE }).run("screen_patient", '{"patient_id":""}');
    expect(o.ok).toBe(true);
    expect(JSON.parse(String(f.mock.calls[0][1]!.body))).toEqual({ text: NOTE });
  });

  it("ask_matchlab sends the chosen trial's criteria and the note to /api/ask and returns only grounded fields", async () => {
    const f = api({ "/api/ask": () => ({ answer: "The HbA1c of 8.1% is above the 8% limit.", grounded: true, citations: [{ criterion: 0, text: "HbA1c between 7% and 8%", evidence: "Her HbA1c is 8.1%." }], model: "nvidia/Nemotron-3.5-Super-VL", costUsd: 0.001 }) });
    const { run } = router(f, { note: NOTE, result: result("excluded") });
    const o = await run("ask_matchlab", JSON.stringify({ question: "Why excluded?", nct_id: "nct00000001" }));
    expect(o.ok).toBe(true);
    const sent = JSON.parse(String(f.mock.calls[0][1]!.body));
    expect(sent).toMatchObject({ nctId: "NCT00000001", question: "Why excluded?", note: NOTE });
    expect(sent.result.criteria).toHaveLength(3);
    expect(o.output).toMatchObject({ nct_id: "NCT00000001", grounded: true, citations: [{ criterion: "HbA1c between 7% and 8%", evidence: "Her HbA1c is 8.1%." }] });
  });

  it("ask_matchlab defaults to the top trial and refuses unknown trials or no screening", async () => {
    const f = api({ "/api/ask": (b) => ({ answer: `about ${b.nctId}`, grounded: true, citations: [], model: "m", costUsd: 0 }) });
    expect((await router(f).run("ask_matchlab", '{"question":"why?","nct_id":""}')).output.error).toMatch(/Screen a patient first/);
    const { run } = router(f, { note: NOTE, result: result("excluded") });
    expect((await run("ask_matchlab", '{"question":"why?","nct_id":""}')).output.nct_id).toBe("NCT00000001");
    const bad = await run("ask_matchlab", '{"question":"why?","nct_id":"NCT99999999"}');
    expect(bad.ok).toBe(false);
    expect(bad.output.trials).toEqual(["NCT00000001", "NCT00000002"]);
  });

  it("what_if re-screens with the hypothetical change and reports verdict and criterion changes", async () => {
    const f = api({ "/api/match": () => result("eligible", "met") });
    const { run, state } = router(f, { note: NOTE, result: result("excluded") });
    const o = await run("what_if", JSON.stringify({ change: "Her HbA1c is 7.2%.", nct_id: "" }));
    expect(o.ok).toBe(true);
    expect(JSON.parse(String(f.mock.calls[0][1]!.body)).text).toContain("Hypothetical update for a what-if check: Her HbA1c is 7.2%.");
    expect(o.output.changes).toEqual([
      { nct_id: "NCT00000001", title: "Diabetes trial", verdict_before: "excluded", verdict_after: "eligible", criteria_changed: [{ criterion: "HbA1c between 7% and 8%", before: "violated", after: "met", evidence: "Her HbA1c is 8.1%." }] },
    ]);
    expect(String(o.output.rule)).toMatch(/hypothetical/);
    expect(state.ctx.result?.trials[0].verdict).toBe("excluded"); // baseline untouched
  });

  it("diffResults reports unchanged when nothing moved", () => {
    expect(diffResults(result("excluded"), result("excluded"))).toEqual({ changes: [], unchanged: true });
  });

  it("never throws: API errors, bad JSON and unknown tools come back as speakable errors", async () => {
    const f = vi.fn(async () => new Response(JSON.stringify({ error: "Nebius timeout" }), { status: 500 }));
    const { run } = router(f as any, { note: NOTE, result: result("excluded") });
    const o = await run("what_if", '{"change":"x","nct_id":""}');
    expect(o).toMatchObject({ ok: false, output: { error: "MatchLab could not answer: Nebius timeout" } });
    expect((await run("ask_matchlab", "{not json")).output.error).toBe("No question given.");
    expect((await run("delete_everything", "{}")).output.error).toBe("Unknown tool delete_everything.");
  });

  it("screen_patient reads back the result already on screen instead of re-running", async () => {
    const f = api({});
    const o = await router(f, { note: NOTE, result: result("excluded") }).run("screen_patient", '{"patient_id":""}');
    expect(o.ok).toBe(true);
    expect((o.output.trials as any[])[0].verdict).toBe("excluded");
    expect(f).not.toHaveBeenCalled();
  });

  describe("agent chat mode", () => {
    const reply = { text: "The HbA1c of 8.1% is above the limit.", grounded: true, citations: [{ nctId: "NCT00000001", criterion: 0, text: "HbA1c between 7% and 8%", evidence: "Her HbA1c is 8.1%." }], model: "nvidia/Nemotron-3.5-Super-VL", cards: [] };

    it("ask_matchlab and what_if become chat turns to the orchestrator and speak its grounded reply", async () => {
      const f = api({});
      const askAgent = vi.fn(async () => reply);
      const run = createVoiceToolRouter({ fetch: f as unknown as typeof fetch, getContext: () => ({ note: NOTE, result: result("excluded") }), askAgent });
      const a = await run("ask_matchlab", '{"question":"Why is she excluded?","nct_id":"NCT00000001"}');
      expect(askAgent).toHaveBeenLastCalledWith("Why is she excluded? (trial NCT00000001)");
      expect(a.output).toMatchObject({ answer: reply.text, grounded: true, model: "nvidia/Nemotron-3.5-Super-VL", citations: [{ nct_id: "NCT00000001", criterion: "HbA1c between 7% and 8%", evidence: "Her HbA1c is 8.1%." }] });
      const w = await run("what_if", '{"change":"Her HbA1c is 7.2%.","nct_id":""}');
      expect(askAgent).toHaveBeenLastCalledWith("What if Her HbA1c is 7.2%?");
      expect(w.output).toMatchObject({ change: "Her HbA1c is 7.2%.", answer: reply.text });
      expect(String(w.output.rule)).toMatch(/hypothetical/);
      expect(f).not.toHaveBeenCalled();
    });

    it("agentChatAsker posts the screening on screen to /api/agent-chat and reads the NDJSON reply", async () => {
      const f = vi.fn(async (_u: string | URL | Request, _i?: RequestInit) => new Response(
        `${JSON.stringify({ type: "trace", step: { step: "plan" } })}\n${JSON.stringify({ type: "reply", reply })}\n`,
        { status: 200, headers: { "content-type": "application/x-ndjson" } },
      ));
      const ctx = { note: NOTE, result: result("excluded") };
      const ask = agentChatAsker(f as unknown as typeof fetch, () => ctx);
      expect(await ask("Why is she excluded?")).toMatchObject({ text: reply.text, grounded: true });
      const [url, init] = f.mock.calls[0];
      expect(url).toBe("/api/agent-chat");
      const body = JSON.parse(String(init!.body));
      expect(body).toMatchObject({ messages: [{ role: "user", content: "Why is she excluded?" }], note: NOTE });
      expect(body.result.trials).toHaveLength(2);
      expect(await agentChatAsker(f as unknown as typeof fetch, () => ({}))("x")).toBeNull();
      const bad = vi.fn(async () => new Response("{}", { status: 404 }));
      expect(await agentChatAsker(bad as unknown as typeof fetch, () => ctx)("x")).toBeNull();
    });

    it("falls back to the direct Nemotron routes when the chat gives no reply or throws", async () => {
      const f = api({ "/api/ask": () => ({ answer: "direct", grounded: true, citations: [], model: "m", costUsd: 0 }) });
      for (const askAgent of [vi.fn(() => undefined), vi.fn(async () => { throw new Error("busy"); })]) {
        const run = createVoiceToolRouter({ fetch: f as unknown as typeof fetch, getContext: () => ({ note: NOTE, result: result("excluded") }), askAgent });
        const o = await run("ask_matchlab", '{"question":"why?","nct_id":""}');
        expect(o.output.answer).toBe("direct");
      }
    });
  });

  it("uses overridden endpoints (for the agent chat API)", async () => {
    const f = api({ "/api/agent-chat/match": () => result("excluded") });
    const run = createVoiceToolRouter({ fetch: f as unknown as typeof fetch, endpoints: { match: "/api/agent-chat/match" }, getContext: () => ({ note: NOTE }) });
    expect((await run("screen_patient", '{"patient_id":""}')).ok).toBe(true);
  });
});
