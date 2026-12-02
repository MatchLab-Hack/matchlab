import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldScore, normalize } from "@/eval/scoring";
import { labExtract } from "@/eval/tasks/labExtract";
import { costUsd, getModel } from "@/engine/models";
import { __setTransport, chat, chatJSON, isStubMode } from "@/engine/llm";

describe("scorer", () => {
  it("normalizes numbers and case", () => {
    expect(normalize("0,9")).toBe("0.9");
    expect(normalize(" Foo  Bar ")).toBe("foo bar");
  });
  it("scores field-level", () => {
    expect(fieldScore({ a: 1, B: "x" }, { a: "1.0", b: "X" })).toBe(1);
    expect(fieldScore({ a: 1 }, { a: 1, b: 2 })).toBe(0.5);
    expect(fieldScore("nope", { a: 1 })).toBe(0);
  });
  it("rule-based baseline extracts", () => {
    const out = labExtract.baseline({ id: "x", input: { text: "Glucose 5,4 mmol/L\nVitamin D 18 ng/mL" }, expected: {} });
    expect(out).toEqual({ glucose: 5.4, vitamin_d: 18 });
  });
});

describe("cost", () => {
  it("computes from registry prices", () => {
    const m = { ...getModel("claude-sonnet-5-5")!, inputPer1M: 1, outputPer1M: 2 };
    expect(costUsd(m, { inputTokens: 1_000_000, outputTokens: 500_000 })).toBeCloseTo(2);
    expect(costUsd(undefined, { inputTokens: 5, outputTokens: 5 })).toBe(0);
  });
});

describe("stub mode", () => {
  const saved = process.env.NEBIUS_API_KEY;
  beforeEach(() => { delete process.env.NEBIUS_API_KEY; __setTransport(null); });
  afterEach(() => { if (saved) process.env.NEBIUS_API_KEY = saved; });
  it("returns deterministic canned output without a key", async () => {
    expect(isStubMode()).toBe(true);
    const a = await chat([{ role: "user", content: "hi" }]);
    const b = await chat([{ role: "user", content: "hi" }]);
    expect(a.output).toBe(b.output);
    expect(a.stub).toBe(true);
    expect(a.costUsd).toBeGreaterThanOrEqual(0);
  });
  it("chatJSON works in stub mode", async () => {
    const r = await chatJSON([{ role: "user", content: "x" }], z.object({ stub: z.boolean() }));
    expect(r.output.stub).toBe(true);
  });
});

describe("chatJSON retry", () => {
  afterEach(() => __setTransport(null));
  it("retries once then succeeds, summing usage", async () => {
    let n = 0;
    __setTransport(async () => ({ text: n++ === 0 ? "not json" : '{"a":1}', usage: { inputTokens: 10, outputTokens: 5 }, stub: false }));
    const r = await chatJSON([{ role: "user", content: "x" }], z.object({ a: z.number() }));
    expect(r.output).toEqual({ a: 1 });
    expect(n).toBe(2);
    expect(r.usage.inputTokens).toBe(20);
  });
  it("throws after second failure", async () => {
    let n = 0;
    __setTransport(async () => { n++; return { text: "bad", usage: { inputTokens: 1, outputTokens: 1 }, stub: false }; });
    await expect(chatJSON([{ role: "user", content: "x" }], z.object({ a: z.number() }))).rejects.toThrow();
    expect(n).toBe(2);
  });
});

import { scrubPII } from "@/engine/pii";
import { parseCriteria } from "@/engine/trials";
import { decide } from "@/engine/ranking";
import { matchPatient } from "@/engine";

describe("pii", () => {
  it("scrubs names, dates, ids, contact data", () => {
    const r = scrubPII("Patient name is John Smith, DOB: 03/04/1980, MRN: AB123456, call +49 30 1234 5678 or john@x.org. Lives at 12 Main Street.");
    expect(r.text).not.toMatch(/John|1980|AB123456|1234|john@|Main Street/);
    expect(r.redactions).toBeGreaterThan(3);
  });
  it("keeps clinical text", () => {
    expect(scrubPII("A 61-year-old man with pleural effusion.").text).toBe("A 61-year-old man with pleural effusion.");
  });
});

describe("criteria parsing and decision", () => {
  it("splits inclusion and exclusion", () => {
    const c = parseCriteria("Inclusion Criteria:\n- Age > 18\n- Diagnosis of asthma\n\nExclusion Criteria:\n- Pregnancy");
    expect(c.map((x) => x.type)).toEqual(["inclusion", "inclusion", "exclusion"]);
  });
  it("labels excluded when an exclusion is violated", () => {
    const base = { text: "x", reason: "", evidence: "", question: "" };
    const d = decide(true, [{ ...base, type: "inclusion", status: "met" }, { ...base, type: "exclusion", status: "violated" }], { minExclViolated: 1, minInclViolated: 1 });
    expect(d.label).toBe(1);
    expect(d.redFlags).toHaveLength(1);
  });
});

describe("matchPatient (stub)", () => {
  it("returns the contract shape end to end", async () => {
    const r = await matchPatient("A 61-year-old man with nonproductive cough, pleural effusion and pleural mesothelioma on biopsy.");
    expect(r.trials.length).toBeGreaterThan(0);
    expect(r.models.length).toBeGreaterThan(0);
    expect(r.meta?.stub).toBe(true);
    for (const t of r.trials) expect(["eligible", "excluded", "not_relevant"]).toContain(t.verdict);
  });
});

describe("few-shot", () => {
  it("adds similar labelled cases and reports the count (stub)", async () => {
    const note = "A 61-year-old man with nonproductive cough, pleural effusion and pleural mesothelioma on biopsy.";
    const a = await matchPatient(note, { fewShot: true });
    const b = await matchPatient(note, { fewShot: false });
    expect(a.meta?.fewShot.enabled).toBe(true);
    expect(a.meta?.fewShot.cases).toBeGreaterThan(0);
    expect(b.meta?.fewShot.cases).toBe(0);
  });
});

import { askMatchLab, guardCitations, NOT_IN_DATA } from "@/engine/ask";

describe("ask citation guard", () => {
  const criteria = [
    { text: "Age over 18", kind: "inclusion" as const, status: "met" as const, evidence: "A 61-year-old man comes to the clinic." },
    { text: "No pregnancy", kind: "exclusion" as const, status: "unclear" as const },
  ];
  const note = "A 61-year-old man comes to the clinic. He smokes.";
  it("keeps real evidence, drops invented evidence and bad indexes", () => {
    const c = guardCitations([{ criterion: 0, evidence: "61-year-old man" }, { criterion: 0, evidence: "He has diabetes." }, { criterion: 9, evidence: "x" }], criteria, note);
    expect(c).toHaveLength(1);
    expect(c[0].criterion).toBe(0);
  });
  it("allows citing an evidence-less criterion by itself but not an evidenced one with empty quote", () => {
    expect(guardCitations([{ criterion: 1, evidence: "" }], criteria, note)).toHaveLength(1);
    expect(guardCitations([{ criterion: 0, evidence: "" }], criteria, note)[0].evidence).toBe("A 61-year-old man comes to the clinic.");
    expect(guardCitations([{ criterion: 1, evidence: "He has diabetes." }], criteria, note)).toHaveLength(0);
  });
  it("answers from data in stub mode and says so when absent", async () => {
    const a = await askMatchLab({ nctId: "N", question: "Which criteria are met?", result: { criteria }, note });
    expect(a.grounded).toBe(true);
    expect(a.citations.length).toBeGreaterThan(0);
    const b = await askMatchLab({ nctId: "N", question: "Which criteria are violated?", result: { criteria }, note });
    expect(b.answer).toBe(NOT_IN_DATA);
    expect(b.grounded).toBe(false);
  });
});

describe("pii dates of birth", () => {
  it("scrubs dotted, slashed and ISO dates of birth whole", () => {
    for (const t of ["DOB: 01.01.1957", "Born on 01.01.1957.", "Date of birth: 1957-01-01", "dob 01/01/1957"]) {
      const r = scrubPII(`Patient ${t} presents with cough.`).text;
      expect(r).not.toMatch(/1957|\.01\./);
    }
  });
});

import { conflict } from "@/engine";
describe("hybrid conflict rule", () => {
  const c = (s: string[]) => s.map((status) => ({ status }));
  it("flags eligible verdict with a red flag, and not-eligible verdict with all criteria met", () => {
    expect(conflict(2, { criteria: c(["met", "violated"]), redFlags: [1] })).toBe(true);
    expect(conflict(2, { criteria: c(["met", "unclear"]), redFlags: [] })).toBe(false);
    expect(conflict(0, { criteria: c(["met", "met"]), redFlags: [] })).toBe(true);
    expect(conflict(1, { criteria: c(["met", "unclear"]), redFlags: [] })).toBe(false);
    expect(conflict(0, { criteria: [], redFlags: [] })).toBe(false);
  });
});

import { statusFromHolds, checkCriteria } from "@/engine/cascade";
describe("criterion polarity", () => {
  it("maps statement truth to met/violated per criterion type", () => {
    expect(statusFromHolds("inclusion", "yes")).toBe("met");
    expect(statusFromHolds("inclusion", "no")).toBe("violated");
    expect(statusFromHolds("exclusion", "yes")).toBe("violated");
    expect(statusFromHolds("exclusion", "no")).toBe("met");
    expect(statusFromHolds("exclusion", "unclear")).toBe("unclear");
  });
  it("a 47-year-old is not violated by the exclusion 'Under 18 years of age' (NCT00258570 regression)", async () => {
    __setTransport(async () => ({ text: JSON.stringify({ criteria: [{ id: 0, holds: "yes", evidence: "", reason: "", question: "" }, { id: 1, holds: "no", evidence: "", reason: "47 is not under 18", question: "" }] }), usage: { inputTokens: 1, outputTokens: 1 }, stub: false }));
    try {
      const t = { nctId: "N", title: "t", summary: "", conditions: [], eligibilityCriteria: "Inclusion Criteria:\n- 18 years of age or older\n\nExclusion Criteria:\n- Under 18 years of age" };
      const r = await checkCriteria("A 47-year-old man.", t);
      expect(r.criteria.map((c) => c.status)).toEqual(["met", "met"]);
    } finally { __setTransport(null); }
  });
});

import { POST as runPOST } from "@/app/api/run/route";
describe("/api/run privacy", () => {
  afterEach(() => __setTransport(null));
  it("scrubs PII before the model sees the text and ignores files", async () => {
    let seen = "";
    __setTransport(async (_m, msgs) => { seen = JSON.stringify(msgs); return { text: "ok", usage: { inputTokens: 1, outputTokens: 1 }, stub: false }; });
    const res = await runPOST(new Request("http://x/api/run", { method: "POST", body: JSON.stringify({ text: "Herr Max Mustermann, DOB: 01.01.1957, tel +49 30 1234 5678, max@example.org hat Husten.", fileDataUrl: "data:image/png;base64,AAAA" }) }));
    expect(res.status).toBe(200);
    expect(seen).not.toMatch(/Mustermann|1957|1234|max@example/);
    expect(seen).toContain("Husten");
    expect(seen).not.toContain("base64");
  });
});
