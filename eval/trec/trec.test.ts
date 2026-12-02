import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { accuracy, bootstrapCI, macroF1, percentile, prf, summarize, type Sample } from "@/eval/trec/metrics";
import { Bm25, bm25Predict } from "@/eval/trec/bm25";
import { costUsd, getModel } from "@/lib/models";
import { cascadeDecide, DEFAULT_CASCADE } from "@/eval/trec/pipeline";

describe("metrics", () => {
  it("accuracy and macro-F1", () => {
    const y = [0, 1, 2, 2], p = [0, 1, 2, 0];
    expect(accuracy(y, p)).toBe(0.75);
    expect(prf(y, p, 2)).toEqual({ precision: 1, recall: 0.5, f1: 2 / 3 });
    expect(macroF1(y, p)).toBeCloseTo((2 / 3 + 1 + 2 / 3) / 3, 10);
  });
  it("errors (pred -1) count as wrong", () => {
    expect(accuracy([2, 2], [2, -1])).toBe(0.5);
  });
  it("percentiles", () => {
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
  });
});

describe("bootstrap CI", () => {
  const y = Array.from({ length: 60 }, (_, i) => i % 3), g = Array.from({ length: 60 }, (_, i) => String(Math.floor(i / 6)));
  const p = y.map((v, i) => (i % 5 === 0 ? (v + 1) % 3 : v));
  it("brackets the point estimate and is deterministic", () => {
    const a = bootstrapCI(y, p, g, accuracy, 500), b = bootstrapCI(y, p, g, accuracy, 500);
    expect(a).toEqual(b);
    expect(a.lo).toBeLessThanOrEqual(a.value);
    expect(a.hi).toBeGreaterThanOrEqual(a.value);
    expect(a.hi - a.lo).toBeGreaterThan(0);
  });
  it("collapses for perfect predictions", () => {
    const c = bootstrapCI(y, y, g, accuracy, 200);
    expect([c.lo, c.value, c.hi]).toEqual([1, 1, 1]);
  });
});

describe("cost and summary", () => {
  it("cost from registry prices", () => {
    const m = getModel("openai/gpt-oss-120b")!;
    expect(costUsd(m, { inputTokens: 1_000_000, outputTokens: 1_000_000 })).toBeCloseTo(m.inputPer1M + m.outputPer1M, 10);
  });
  it("cost per patient sums the patient's pairs", () => {
    const mk = (pid: string, cost: number): Sample => ({ patientId: pid, nctId: "N", label: 2, pred: 2, latencyMs: 10, costUsd: cost, inputTokens: 0, outputTokens: 0, stub: false });
    const s = summarize([mk("a", 0.01), mk("a", 0.01), mk("b", 0.02)], 50);
    expect(s.costPerPairUsd).toBeCloseTo(0.04 / 3, 10);
    expect(s.costPerPatientUsd).toBeCloseTo(0.02, 10);
  });
});

describe("BM25", () => {
  const docs = [["diabetes", "insulin", "glucose"], ["asthma", "inhaler"], ["diabetes", "kidney"], ["fracture"]];
  const idx = new Bm25(docs);
  it("ranks the matching doc first and rare terms weigh more", () => {
    const q = ["insulin", "glucose"];
    expect(idx.score(q, docs[0])).toBeGreaterThan(idx.score(q, docs[1]));
    expect(idx.idf("insulin")).toBeGreaterThan(idx.idf("diabetes"));
    expect(idx.score(q, docs[0])).toBeLessThanOrEqual(idx.maxScore(q));
  });
  it("thresholds map to the three classes", () => {
    expect(bm25Predict({ rel: 0.1, exc: 0 }, { relMin: 0.2, excMin: 0.5 })).toBe(0);
    expect(bm25Predict({ rel: 0.4, exc: 0.6 }, { relMin: 0.2, excMin: 0.5 })).toBe(1);
    expect(bm25Predict({ rel: 0.4, exc: 0.1 }, { relMin: 0.2, excMin: 0.5 })).toBe(2);
  });
});

describe("cascade decision rule", () => {
  it("gates, flags exclusions, calls eligible", () => {
    const ok = [{ type: "inclusion" as const, status: "met" as const }];
    expect(cascadeDecide(DEFAULT_CASCADE, 0.9, "unlikely", ok)).toBe(0);
    expect(cascadeDecide({ ...DEFAULT_CASCADE, embedTau: 0.5 }, 0.2, "likely", ok)).toBe(0);
    expect(cascadeDecide(DEFAULT_CASCADE, 0.9, "likely", [...ok, { type: "exclusion", status: "violated" }])).toBe(1);
    expect(cascadeDecide(DEFAULT_CASCADE, 0.9, "likely", ok)).toBe(2);
  });
});

describe("smoke: stub mode, 18 pairs", () => {
  it("runs end to end and writes downloadable files", async () => {
    delete process.env.NEBIUS_API_KEY;
    delete process.env.ANTHROPIC_API_KEY;
    const { runEval } = await import("@/eval/trec/run");
    const out = fs.mkdtempSync(path.join(os.tmpdir(), "eligo-eval-"));
    const { report, samples } = await runEval({ outDir: out, cacheFile: null, limitPatients: 3, concurrency: 4, recalibrate: true, bootstrap: 100 });
    expect(report.stub).toBe(true);
    expect(samples.cascade).toHaveLength(18);
    const ids = report.configs.map((c) => c.id);
    expect(ids).toEqual(expect.arrayContaining(["bm25", "nemotron-lightning", "nemotron-super", "gpt-oss-120b", "cascade", "claude", "trialgpt", "student-ft", "super-fewshot", "teacher-ultra", "teacher-deepseek", "embed-only", "cascade-nothink"]));
    for (const f of ["trec.json", "trec-pairs.csv", "trec-pairs.jsonl", "trec-summary.csv", "calibration.json"]) expect(fs.existsSync(path.join(out, f))).toBe(true);
    // deterministic: second run gives identical predictions
    const again = await runEval({ outDir: out, cacheFile: null, limitPatients: 3, concurrency: 4, recalibrate: true, bootstrap: 100 });
    expect(again.samples.cascade.map((s) => s.pred)).toEqual(samples.cascade.map((s) => s.pred));
    fs.rmSync(out, { recursive: true });
  }, 60_000); // two full stub runs incl. calibration: ~3 s idle, but well over vitest's 5 s default on a loaded machine
});
