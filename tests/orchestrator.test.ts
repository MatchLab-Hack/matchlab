import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { __setTransport } from "@/engine/llm";
import { samplePatients } from "@/engine/cases";
import { getTrial } from "@/engine/trials";
import type { OrchestratedResult } from "@/engine/orchestrator/types";
import {
  __setPlanner,
  __setSpecialistLive,
  agentMode,
  combine,
  DEFAULT_COMBINE,
  orchestrate,
  parseVerdict,
  passesTriage,
  runPairOrchestrated,
  shapeVerdict,
  splitCriteria,
  specialistMessages,
  SPECIALIST_SYSTEM,
  UNCLEAR_PLEASE_CHECK,
  type PlannerReply,
  type SpecialistKind,
  type SpecialistVerdict,
  type TraceStep,
} from "@/engine/orchestrator";

const sv = (kind: SpecialistKind, verdict: SpecialistVerdict["verdict"], confidence: number): SpecialistVerdict => ({ kind, verdict, confidence, reason: "", model: `m-${kind}`, live: true, stub: false, costUsd: 0.0001, latencyMs: 5 });

/** Deep check transport: trials whose id ends in an even digit get a violated exclusion (Nemotron: excluded), others all met (eligible). */
function deepTransport() {
  __setTransport(async (_model, messages) => {
    const user = String(messages[messages.length - 1].content);
    const ids = [...user.matchAll(/^(\d+)\. \[/gm)].map((m) => Number(m[1]));
    const nct = user.match(/TRIAL (NCT\d+)/)?.[1] ?? user.match(/(NCT\d+):/)?.[1] ?? "";
    const bad = /[02468]$/.test(nct);
    // hybrid mode: the direct verdict call (engine/verdict.ts) gets the same answer as the criterion breakdown
    if (String(messages[0].content).includes("clinical trial recruiter")) return { text: JSON.stringify({ label: bad ? "excluded" : "eligible", reason: "r" }), usage: { inputTokens: 80, outputTokens: 10 }, stub: false };
    const crit = ids.map((id) => ({ id, status: bad && id === ids[ids.length - 1] ? "violated" : "met", evidence: "", reason: "r", question: "" }));
    const lines = user.split("\n").filter((l) => /^\d+\. \[exclusion\]/.test(l));
    if (bad && lines.length) crit[crit.length - 1] = { id: Number(lines[0].split(".")[0]), status: "violated", evidence: "", reason: "r", question: "" };
    return { text: JSON.stringify({ criteria: crit }), usage: { inputTokens: 100, outputTokens: 50 }, stub: false };
  });
}

describe("specialist format", () => {
  it("splits criteria like the training formatter", () => {
    const [inc, exc] = splitCriteria("Inclusion Criteria:\n\n* Adults 18 years or older\n* Diagnosed with type 2 diabetes\n\nExclusion Criteria:\n\n* Pregnancy");
    expect(inc).toEqual(["Adults 18 years or older", "Diagnosed with type 2 diabetes"]);
    expect(exc).toEqual(["Pregnancy"]);
  });
  it("renders the trained prompt layout", async () => {
    const t = (await getTrial(samplePatients().length ? "NCT00702650" : ""))!;
    const m = specialistMessages("A  58 year old\nwoman.", t);
    expect(m[0].content).toBe(SPECIALIST_SYSTEM);
    expect(m[1].content.startsWith("PATIENT NOTE:\nA 58 year old woman.\n\nTRIAL NCT00702650: ")).toBe(true);
    expect(m[1].content).toContain("\nINCLUSION CRITERIA:\nI1. ");
  });
});

describe("specialist verdict parsing", () => {
  it("reads JSON, digits and words", () => {
    expect(parseVerdict('{"verdict": "not_relevant"}')).toBe("not_relevant");
    expect(parseVerdict('{"verdict":"eligible","confidence":0.9}')).toBe("eligible");
    expect(parseVerdict("1")).toBe("excluded");
    expect(parseVerdict("Excluded.")).toBe("excluded");
    expect(parseVerdict("???")).toBeNull();
  });
  it("triage confidence is relevant-vs-not from the label probabilities", () => {
    expect(shapeVerdict("triage", "excluded", 0.4, { eligible: 0.35, excluded: 0.4, not_relevant: 0.25 })).toEqual({ verdict: "excluded", confidence: 0.75 });
    expect(shapeVerdict("triage", "not_relevant", 0.9, { eligible: 0.05, excluded: 0.05, not_relevant: 0.9 })).toEqual({ verdict: "not_relevant", confidence: 0.9 });
  });
  it("judge is two-class", () => {
    const j = shapeVerdict("judge", "not_relevant", 0.8, { eligible: 0.3, excluded: 0.1, not_relevant: 0.6 });
    expect(j.verdict).toBe("eligible");
    expect(j.confidence).toBeCloseTo(0.75);
    expect(shapeVerdict("judge", "not_relevant", 0.8).verdict).toBe("excluded");
  });
});

describe("combine", () => {
  const cfg = DEFAULT_COMBINE;
  it("triage drops only with enough confidence", () => {
    expect(passesTriage(sv("triage", "not_relevant", 0.95), cfg)).toBe(false);
    expect(passesTriage(sv("triage", "not_relevant", 0.6), cfg)).toBe(true);
    expect(passesTriage({ ...sv("triage", "not_relevant", 0), error: "x" }, cfg)).toBe(true);
  });
  it("agreement keeps Nemotron's verdict", () => {
    const c = combine(sv("triage", "eligible", 0.9), sv("judge", "eligible", 0.8), { verdict: "eligible", score: 0.9 }, cfg);
    expect(c).toMatchObject({ verdict: "eligible", score: 0.9, info: { agreement: "agree", status: "agreed" } });
  });
  it("excluded vs not relevant is not a disagreement", () => {
    expect(combine(sv("triage", "excluded", 0.9), sv("judge", "excluded", 0.8), { verdict: "not_relevant", score: 0 }, cfg).info.agreement).toBe("agree");
  });
  it("eligibility disagreement -> Nemotron wins, unclear, please check", () => {
    const c = combine(sv("triage", "eligible", 0.9), sv("judge", "eligible", 0.97), { verdict: "excluded", score: 0.1 }, cfg);
    expect(c.verdict).toBe("excluded");
    expect(c.info.status).toBe(UNCLEAR_PLEASE_CHECK);
    expect(combine(sv("triage", "eligible", 0.9), sv("judge", "eligible", 0.97), { verdict: "excluded", score: 0.1 }, { ...cfg, override: 0.95 }).verdict).toBe("eligible");
  });
  it("not deep-checked trials keep the specialists' view", () => {
    expect(combine(sv("triage", "not_relevant", 0.95), undefined, null, cfg)).toMatchObject({ verdict: "not_relevant", score: 0, info: { status: "screened out" } });
  });
});

describe("Ask MatchLab adapter", () => {
  afterEach(() => __setTransport(null));
  it("second opinion tool reads the agent info, and the grounding guard still applies", async () => {
    const { askMatchLab, secondOpinion, NOT_IN_DATA } = await import("@/engine/ask");
    const agent = combine(sv("triage", "eligible", 0.9), sv("judge", "eligible", 0.8), { verdict: "excluded", score: 0.1 }, DEFAULT_COMBINE).info;
    expect(secondOpinion(agent)).toMatchObject({ triage_specialist: { relevant: true, confidence: 0.9 }, eligibility_judge: { verdict: "eligible", confidence: 0.8 }, nemotron_criterion_check: "excluded", agreement: "disagree", status: UNCLEAR_PLEASE_CHECK });
    expect(secondOpinion(undefined)).toEqual({ error: "no specialist opinion in this result" });
    const saved = process.env.NEBIUS_API_KEY;
    process.env.NEBIUS_API_KEY = "test";
    const seen: string[] = [];
    let i = 0;
    __setTransport(async (_m, messages) => {
      seen.push(String(messages[0].content), String(messages[messages.length - 1].content));
      const steps = [{ action: "get_second_opinion", status: "", index: 0, answer: "", citations: [] }, { action: "answer", status: "", index: 0, answer: "The judge says eligible but Nemotron found a red flag.", citations: [] }];
      return { text: JSON.stringify(steps[i++]), usage: { inputTokens: 1, outputTokens: 1 }, stub: false };
    });
    const r = await askMatchLab({ nctId: "NCT1", question: "Why do they disagree?", note: "A note.", result: { criteria: [{ text: "Age over 18", kind: "inclusion", status: "met" }], agent } });
    if (saved) process.env.NEBIUS_API_KEY = saved; else delete process.env.NEBIUS_API_KEY;
    expect(seen[0]).toContain("get_second_opinion()");
    expect(seen.some((s) => s.includes('"agreement":"disagree"'))).toBe(true);
    expect(r.answer).toBe(NOT_IN_DATA); // no criterion citation -> replaced, guard intact
  });
});

describe("orchestrator", () => {
  const saved = process.env.NEBIUS_API_KEY;
  let inFlight = 0, maxInFlight = 0;
  const calls: Record<SpecialistKind, string[]> = { triage: [], judge: [] };
  beforeEach(() => {
    delete process.env.NEBIUS_API_KEY;
    inFlight = 0; maxInFlight = 0; calls.triage = []; calls.judge = [];
    deepTransport();
    __setSpecialistLive(async (kind, _p, t) => {
      const nth = calls[kind].push(t.nctId);
      inFlight++; maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight--;
      // triage: the first two candidates (by call order) are not relevant; judge: everything eligible
      if (kind === "triage" && nth <= 2) return sv("triage", "not_relevant", 0.97);
      return sv(kind, kind === "triage" ? "excluded" : "eligible", 0.9);
    });
  });
  afterEach(() => { __setTransport(null); __setSpecialistLive(null); __setPlanner(null); if (saved) process.env.NEBIUS_API_KEY = saved; });

  const note = () => samplePatients()[0].text;
  const scripted = (names: string[], final = "Done."): ((m: unknown) => Promise<PlannerReply>) => {
    let i = 0;
    return async () => {
      const name = names[i++];
      return name ? { content: i === 1 ? "Plan: search, triage, judge, check." : "", toolCalls: [{ id: `c${i}`, name, arguments: "{}" }], usage: { inputTokens: 10, outputTokens: 5 } } : { content: final, toolCalls: [], usage: { inputTokens: 10, outputTokens: 5 } };
    };
  };

  it("feature flag defaults to the pipeline", () => {
    const v = process.env.MATCHLAB_AGENT_MODE;
    delete process.env.MATCHLAB_AGENT_MODE;
    expect(agentMode()).toBe("pipeline");
    process.env.MATCHLAB_AGENT_MODE = "orchestrator";
    expect(agentMode()).toBe("orchestrator");
    if (v === undefined) delete process.env.MATCHLAB_AGENT_MODE; else process.env.MATCHLAB_AGENT_MODE = v;
  });

  it("routes tools in order, fans out per trial with bounded concurrency, flags disagreements", async () => {
    __setPlanner(scripted(["search_trials", "screen_trial", "judge_trial", "deep_check", "ask_nurse"], "Best match is the first trial."));
    const steps: TraceStep[] = [];
    const r = await orchestrate({ note: note() }, { cfg: { concurrency: 3 }, onStep: (s) => steps.push(s) });
    const n = r.meta!.candidates;
    expect(n).toBeGreaterThan(3);
    expect(calls.triage).toHaveLength(n); // one triage subagent per candidate
    expect(calls.judge).toHaveLength(n - 2); // judge only on the relevant ones
    expect(maxInFlight).toBeLessThanOrEqual(3);
    expect(r.agent.controllerCompleted).toEqual([]);
    expect(r.agent.turns).toBe(6);
    expect(r.agent.explanation).toBe("Best match is the first trial.");
    const top = r.trace.filter((t) => !t.parentId).map((t) => t.step);
    expect(top).toEqual(expect.arrayContaining(["plan", "search_trials", "screen_trial", "judge_trial", "deep_check", "answer"]));
    expect(r.trace.filter((t) => t.agent === "triage")).toHaveLength(n);
    expect(steps.some((s) => s.agent === "triage" && s.status === "running")).toBe(true); // streamed while running
    // contract: every trial has the MatchResult fields
    for (const t of r.trials) expect(t).toMatchObject({ nctId: expect.any(String), title: expect.any(String), score: expect.any(Number), verdict: expect.stringMatching(/eligible|excluded|not_relevant/), criteria: expect.any(Array) });
    // Nemotron says excluded for even NCT ids while the judge says eligible -> unclear, please check + question
    const flagged = r.trials.filter((t) => t.agent?.status === UNCLEAR_PLEASE_CHECK);
    expect(flagged.length).toBe(r.agent.disagreements);
    for (const t of flagged) { expect(t.agent?.question).toBeTruthy(); expect(t.verdict).not.toBe("eligible"); }
    expect(r.trace.filter((t) => t.step === "ask_nurse")).toHaveLength(flagged.length);
    expect(r.trials.filter((t) => t.agent?.status === "screened out")).toHaveLength(2);
    // hybrid (default, as in matchPatient): the direct verdict decides, the breakdown explains
    expect(r.meta!.verdictMode).toBe("hybrid");
    expect(r.trials.filter((t) => t.criteria.length).every((t) => t.check === "agree" && t.verdictReason === "r")).toBe(true);
    expect(r.costUsd).toBeGreaterThan(0);
  });

  it("controller completes the plan when the orchestrator stops early", async () => {
    __setPlanner(scripted(["search_trials"], ""));
    const r = await orchestrate({ note: note() });
    expect(r.agent.controllerCompleted).toEqual(expect.arrayContaining(["screen_trial", "judge_trial", "deep_check"]));
    expect(r.trials.some((t) => t.criteria.length > 0)).toBe(true);
    expect(r.agent.explanation.length).toBeGreaterThan(10);
  });

  it("controller runs everything when the orchestrator model fails", async () => {
    __setPlanner(async () => { throw new Error("503 upstream"); });
    const r = await orchestrate({ note: note() });
    expect(r.trace.find((t) => t.step === "plan")?.status).toBe("error");
    expect(r.agent.controllerCompleted).toEqual(["search_trials", "screen_trial", "judge_trial", "deep_check", ...(r.agent.disagreements ? ["ask_nurse"] : [])]);
    expect(r.trials.length).toBe(r.meta!.candidates);
  });

  it("tool calls out of order get an error result, not a crash", async () => {
    const seen: string[] = [];
    let i = 0;
    __setPlanner(async (msgs) => {
      const last = (msgs as { role: string; content: string }[]).at(-1)!;
      if (last.role === "tool") seen.push(last.content);
      const plan = ["deep_check", "judge_trial", "search_trials"];
      const name = plan[i++];
      return name ? { content: "", toolCalls: [{ id: `x${i}`, name, arguments: "{\"nct_ids\":[\"NCT_FAKE\"]}" }], usage: { inputTokens: 1, outputTokens: 1 } } : { content: "ok", toolCalls: [], usage: { inputTokens: 1, outputTokens: 1 } };
    });
    const r = await orchestrate({ note: note() });
    expect(seen[0]).toContain("Call screen_trial first");
    expect(seen[1]).toContain("Call screen_trial first");
    expect(r.agent.controllerCompleted).toEqual(expect.arrayContaining(["screen_trial", "deep_check"]));
  });

  it("pipeline stream (MATCHLAB_AGENT_MODE=pipeline): retrieve -> Nemotron checks -> done, no specialists, no orchestrator call", async () => {
    let plannerCalls = 0;
    __setPlanner(async () => { plannerCalls++; return { content: "", toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 } }; });
    const r = await orchestrate({ note: note() }, { pipeline: true });
    const { eventsFor } = await import("@/engine/orchestrator/events");
    expect(eventsFor(r.trace).map((e) => e.step)).toEqual(["retrieve", "deep_check", "done"]);
    expect(calls.triage).toHaveLength(0);
    expect(calls.judge).toHaveLength(0);
    expect(plannerCalls).toBe(0);
    expect(r.agent.mode).toBe("pipeline");
    expect(r.meta!.preFilter).toBe(false);
    expect(r.trials.length).toBeLessThanOrEqual(DEFAULT_COMBINE.maxDeep);
    expect(r.trials.every((t) => t.criteria.length > 0 && t.agent?.status === "agreed")).toBe(true);
    expect(r.agent.explanation).toMatch(/candidate trials retrieved/);
  });

  it("chat events: one phase event per step, honest model names, totals", async () => {
    __setPlanner(scripted([], ""));
    const r = await orchestrate({ note: note() }, { cfg: { gate: 1.01 } });
    const { eventsFor } = await import("@/engine/orchestrator/events");
    const ev = eventsFor(r.trace);
    expect(ev.map((e) => e.step)).toEqual(["retrieve", "triage_fanout", "judge_fanout", "deep_check", "done"]);
    expect(ev.every((e) => e.status === "done")).toBe(true);
    expect(ev[0].label).toMatch(/^Found \d+ candidate trials$/);
    const tri = ev[1];
    expect(tri.agents).toHaveLength(r.meta!.candidates);
    expect(tri.agents.every((a) => a.role === "triage" && a.nctId)).toBe(true);
    expect(ev[3].label).toMatch(/^Nemotron checked \d+ trials/);
    expect(ev[4].totals.costUsd).toBeGreaterThanOrEqual(0);
  });

  it("follow-up: rerunTrial runs only the asked agents for one trial", async () => {
    const nct = (await orchestrate({ note: note() }, { planner: false })).trials[0].nctId;
    const before = { t: calls.triage.length, j: calls.judge.length };
    const { rerunTrial } = await import("@/engine/orchestrator");
    const r = await rerunTrial({ note: note(), nctId: nct, kinds: ["judge", "deep"] });
    expect(r.trials).toHaveLength(1);
    expect(r.trials[0].nctId).toBe(nct);
    expect(calls.triage.length).toBe(before.t);
    expect(calls.judge.length).toBe(before.j + 1);
    expect(r.trials[0].criteria.length).toBeGreaterThan(0);
    expect(r.trace.some((s) => s.step === "screen_trial")).toBe(false);
  });

  it("advisory mode (gate > 1): nothing dropped, Nemotron decides, trace says so and still fans out / in", async () => {
    __setPlanner(scripted([], ""));
    const partials: OrchestratedResult[] = [];
    const r = await orchestrate({ note: note() }, { cfg: { gate: 1.01 }, onPartial: (p) => partials.push(p) });
    expect(r.agent.advisory).toBe(true);
    // Nemotron's result is handed out early, before the summary; only the trials Nemotron checks are shown
    expect(partials).toHaveLength(1);
    expect(partials[0].agent.partial).toBe(true);
    expect(partials[0].trace.some((t) => t.step === "answer")).toBe(false);
    expect(r.agent.partial).toBeUndefined();
    expect(r.trials.length).toBeLessThanOrEqual(DEFAULT_COMBINE.maxDeep);
    expect(r.trials.every((t) => t.criteria.length > 0)).toBe(true);
    expect(r.trace.find((t) => t.step === "plan")?.mode).toBe("advisory");
    expect(r.trials.some((t) => t.agent?.status === "screened out")).toBe(false);
    expect(calls.judge).toHaveLength(r.meta!.candidates); // judges run on every candidate, triage only ranks
    for (const t of r.trials.filter((x) => x.criteria.length)) expect(t.verdict).toBe(t.agent?.nemotron); // Nemotron decides
    const { buildTraceModel } = await import("@/app/components/agent-trace/model");
    const m = buildTraceModel(r.trace, { done: true });
    expect(m.advisory).toBe(true);
    expect(m.rows).toHaveLength(r.meta!.candidates);
    expect(m.rows.every((row) => row.triage && row.judge)).toBe(true); // every trial got its fan-out orbs
    expect(m.rows.filter((row) => row.deep)).toHaveLength(Math.min(DEFAULT_COMBINE.maxDeep, r.meta!.candidates));
    expect(m.rows.filter((row) => !row.deep).every((row) => row.outcome === "unchecked")).toBe(true);
    expect(m.rows.some((row) => row.outcome === "dropped")).toBe(false);
  });

  it("judge stage can be switched off", async () => {
    __setPlanner(scripted([], ""));
    const r = await orchestrate({ note: note() }, { cfg: { judge: false } });
    expect(calls.judge).toHaveLength(0);
    expect(r.trace.some((t) => t.step === "judge_trial")).toBe(false);
  });

  it("eval hooks: triage only, judge only, full system", async () => {
    const t = (await getTrial("NCT00702650"))!;
    const tri = await runPairOrchestrated("triage", note(), t);
    expect(tri.label).toBe(0); // first triage call -> not relevant
    const jud = await runPairOrchestrated("judge", note(), t);
    expect(jud.label).toBe(2);
    calls.triage = ["a", "b"]; // next triage call says relevant
    const full = await runPairOrchestrated("orchestrated", note(), t);
    expect(full.deepChecked).toBe(true);
    expect(full.label).toBe(1); // NCT00702650 ends in 0 -> Nemotron excluded wins over the judge
    expect(full.agreement).toBe("disagree");
    expect(full.costUsd).toBeGreaterThan(0);
  });
});
