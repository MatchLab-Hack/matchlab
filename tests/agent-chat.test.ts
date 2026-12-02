import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __setTransport } from "@/engine/llm";
import { NOT_IN_DATA } from "@/engine/ask";
import { agentChatEnabled, guardAgentCitations, resolveTrial, routeIntent, runAgentTurn, runTool, specialistAgrees, tidy, type Step, type ToolContext } from "@/engine/agent-chat";
import type { MatchTrial } from "@/engine";

const NOTE = "A 58-year-old man with type 2 diabetes. His latest HbA1c is 8.1%. He has no history of stroke. Contact: john@example.com.";
const TRIALS: MatchTrial[] = [
  {
    nctId: "NCT00000001",
    title: "Diabetes drug A",
    score: 0.8,
    verdict: "eligible",
    criteria: [
      { text: "Type 2 diabetes", kind: "inclusion", status: "met", evidence: "A 58-year-old man with type 2 diabetes." },
      { text: "HbA1c between 7% and 10%", kind: "inclusion", status: "met", evidence: "His latest HbA1c is 8.1%." },
      { text: "Pregnancy", kind: "exclusion", status: "unclear", question: "Is the patient pregnant?" },
    ],
  },
  {
    nctId: "NCT00000002",
    title: "Stroke prevention B",
    score: 0.1,
    verdict: "excluded",
    criteria: [{ text: "Prior stroke", kind: "exclusion", status: "violated", evidence: "He has no history of stroke." }],
  },
];
const base: Step = { action: "get_criteria", trial: "", specialist: "", status: "", index: 0, change: "", answer: "", citations: [] };

const KEY = process.env.NEBIUS_API_KEY;
// The model path (not the stub router) runs only with a key; the transport hook keeps tests offline.
beforeEach(() => { process.env.NEBIUS_API_KEY = "test-key"; });
afterEach(() => { __setTransport(null); if (KEY === undefined) delete process.env.NEBIUS_API_KEY; else process.env.NEBIUS_API_KEY = KEY; });

describe("agent chat tool routing", () => {
  it("routes what-if, specialist, recheck, list and criteria questions", () => {
    expect(routeIntent("What if her HbA1c is 7.2?", TRIALS)[0]).toMatchObject({ action: "what_if", change: "her HbA1c is 7.2", trial: "NCT00000001" });
    expect(routeIntent('For "Is the patient pregnant?": no', TRIALS)[0]).toMatchObject({ action: "what_if", change: "Is the patient pregnant? no" });
    expect(routeIntent("Re-run the eligibility judge on NCT00000002", TRIALS)[0]).toMatchObject({ action: "rerun_specialist", trial: "NCT00000002", specialist: "" });
    expect(routeIntent("Ask the triage specialist about trial 2", TRIALS)[0]).toMatchObject({ action: "rerun_specialist", trial: "NCT00000002", specialist: "triage" });
    expect(routeIntent("Please re-check the criteria", TRIALS)[0].action).toBe("recheck_criteria");
    expect(routeIntent("Which trials are on the shortlist?", TRIALS)[0].action).toBe("list_trials");
    expect(routeIntent("Why is NCT00000002 excluded?", TRIALS)[0]).toMatchObject({ action: "get_criteria", status: "violated", trial: "NCT00000002" });
    expect(routeIntent("What is missing to qualify?", TRIALS)[0]).toMatchObject({ status: "unclear" });
  });

  it("resolves NCT ids, ranks and the focus trial", () => {
    expect(resolveTrial("nct00000002", TRIALS)?.nctId).toBe("NCT00000002");
    expect(resolveTrial("#2", TRIALS)?.nctId).toBe("NCT00000002");
    expect(resolveTrial("", TRIALS, "NCT00000002")?.nctId).toBe("NCT00000002");
    expect(resolveTrial("NCT99999999", TRIALS)).toBeUndefined();
  });

  it("read tools return cards from the result only", async () => {
    const ctx: ToolContext = { trials: TRIALS, note: NOTE, now: () => 0, emit: () => {} };
    const crit = await runTool({ ...base, status: "unclear" }, ctx);
    expect(crit.card).toMatchObject({ type: "criteria", nctId: "NCT00000001", items: [{ index: 2, question: "Is the patient pregnant?" }] });
    expect(crit.grounds).toBe(false);
    const list = await runTool({ ...base, action: "list_trials" }, ctx);
    expect(list.card).toMatchObject({ type: "trials", rows: [{ nctId: "NCT00000001", met: 2, unclear: 1 }, { nctId: "NCT00000002", violated: 1 }] });
  });

  it("what_if is hypothetical and never updates the result; recheck does", async () => {
    const steps: string[] = [];
    const ctx: ToolContext = {
      trials: TRIALS, note: NOTE, now: () => 0, emit: (s) => steps.push(`${s.step}:${s.status}`),
      runCheck: async (note) => ({ costUsd: 0.001, model: "m", criteria: [
        { type: "inclusion", text: "Type 2 diabetes", status: "met", reason: "", evidence: "A 58-year-old man with type 2 diabetes.", question: "" },
        { type: "inclusion", text: "HbA1c between 7% and 10%", status: note.includes("6.5") ? "violated" : "met", reason: "", evidence: "", question: "" },
        { type: "exclusion", text: "Pregnancy", status: "met", reason: "", evidence: "", question: "" },
      ] }),
    };
    const wi = await runTool({ ...base, action: "what_if", change: "latest HbA1c is 6.5%" }, ctx);
    expect(wi.updatedTrial).toBeUndefined();
    expect(wi.card).toMatchObject({ type: "whatif", hypothetical: true, verdictBefore: "eligible", verdictAfter: "not_relevant" });
    expect(wi.hypotheticalNote).toContain("Hypothetical update for this check only: latest HbA1c is 6.5%.");
    const rc = await runTool({ ...base, action: "recheck_criteria" }, ctx);
    expect(rc.updatedTrial?.criteria[2].status).toBe("met");
    expect(steps).toEqual(["what_if:running", "what_if:done", "recheck_criteria:running", "recheck_criteria:done"]);
  });

  it("specialist disagreement marks the trial unclear", async () => {
    expect(specialistAgrees("triage", "relevant", "excluded")).toBe(true);
    expect(specialistAgrees("triage", "not relevant", "eligible")).toBe(false);
    expect(specialistAgrees("judge", "excluded", "eligible")).toBe(false);
    const ctx: ToolContext = { trials: TRIALS, note: NOTE, now: () => 0, emit: () => {}, runSpecialist: async (id) => ({ says: id === "judge" ? "excluded" : "relevant", reason: "r", costUsd: 0, model: "s" }) };
    const out = await runTool({ ...base, action: "rerun_specialist" }, ctx);
    expect(out.card).toMatchObject({ type: "specialist", specialist: "judge", agrees: false });
  });
});

describe("agent chat grounding guard", () => {
  it("keeps only citations of real criteria with verbatim evidence", () => {
    const cites = guardAgentCitations([
      { trial: "NCT00000001", criterion: 1, evidence: "His latest HbA1c is 8.1%." },
      { trial: "NCT00000001", criterion: 0, evidence: "The patient has a rare gene." },
      { trial: "NCT00000001", criterion: 9, evidence: "His latest HbA1c is 8.1%." },
      { trial: "NCT12345678", criterion: 0, evidence: "x" },
      { trial: "NCT00000001", criterion: 2, evidence: "" },
    ], TRIALS, NOTE);
    expect(cites.map((c) => c.criterion)).toEqual([1, 2]);
  });

  it("replaces an answer without valid citations by 'not in the data'", async () => {
    let call = 0;
    __setTransport(async () => {
      call++;
      const out = call === 1
        ? { ...base, action: "answer", answer: "The patient is 2 metres tall.", citations: [{ trial: "NCT00000001", criterion: 0, evidence: "He is 2 metres tall." }] }
        : base;
      return { text: JSON.stringify(out), usage: { inputTokens: 1, outputTokens: 1 }, stub: false };
    });
    const r = await runAgentTurn({ messages: [{ role: "user", content: "How tall is he?" }], result: { trials: TRIALS }, note: NOTE });
    expect(r.grounded).toBe(false);
    expect(r.text).toBe(NOT_IN_DATA);
  });

  it("scrubs PII from every turn before the model sees it and returns grounded cited answers", async () => {
    const seen: string[] = [];
    let call = 0;
    __setTransport(async (_m, msgs) => {
      seen.push(JSON.stringify(msgs));
      call++;
      const out = call === 1
        ? { ...base, action: "get_criteria", status: "met" }
        : { ...base, action: "answer", answer: "Two inclusion criteria are met — type 2 diabetes and HbA1c.", citations: [{ trial: "", criterion: 1, evidence: "His latest HbA1c is 8.1%." }] };
      return { text: JSON.stringify(out), usage: { inputTokens: 1, outputTokens: 1 }, stub: false };
    });
    const r = await runAgentTurn({
      messages: [{ role: "user", content: "Mr Smith asked, email jane@example.com" }, { role: "assistant", content: "Noted." }, { role: "user", content: "Which criteria are met?" }],
      result: { trials: TRIALS }, note: NOTE,
    });
    expect(seen.join("")).not.toContain("example.com");
    expect(seen.join("")).not.toContain("Smith");
    expect(r.grounded).toBe(true);
    expect(r.text).toBe("Two inclusion criteria are met - type 2 diabetes and HbA1c.");
    expect(r.citations).toMatchObject([{ nctId: "NCT00000001", criterion: 1 }]);
    expect(r.cards.map((c) => c.type)).toEqual(["criteria", "followups"]);
    expect(r.trace.at(-1)).toMatchObject({ step: "answer", status: "done" });
  });

  it("never runs an identical tool call twice in one turn", async () => {
    let call = 0;
    __setTransport(async () => {
      call++;
      const out = call <= 3 ? { ...base, action: "get_criteria", status: "met" } : { ...base, action: "answer", answer: "Type 2 diabetes is met.", citations: [{ trial: "", criterion: 0, evidence: "A 58-year-old man with type 2 diabetes." }] };
      return { text: JSON.stringify(out), usage: { inputTokens: 1, outputTokens: 1 }, stub: false };
    });
    const r = await runAgentTurn({ messages: [{ role: "user", content: "Which criteria are met?" }], result: { trials: TRIALS }, note: NOTE });
    expect(r.trace.filter((s) => s.step === "get_criteria")).toHaveLength(1);
    expect(r.grounded).toBe(true);
  });

  it("feature flag defaults on and can be turned off", () => {
    expect(agentChatEnabled({})).toBe(true);
    expect(agentChatEnabled({ MATCHLAB_AGENT_CHAT: "off" })).toBe(false);
    expect(tidy("a — b **c**.")).toBe("a - b c.");
    expect(tidy("It would change to excluded. The")).toBe("It would change to excluded.");
  });
});
