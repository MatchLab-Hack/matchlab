import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { fieldScore, normalize } from "@/eval/scoring";
import { labExtract } from "@/eval/tasks/labExtract";
import { costUsd, getModel } from "@/lib/models";
import { __setTransport, chat, chatJSON, isStubMode } from "@/lib/llm";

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
