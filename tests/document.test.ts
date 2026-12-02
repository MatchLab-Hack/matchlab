import { afterEach, describe, expect, it } from "vitest";

import {
  DOC_FALLBACK,
  __setDocumentTransport,
  DOC_MODEL,
  DocumentInputError,
  STUB_DOCUMENT,
  documentCostUsd,
  parseDocumentOutput,
  readDocument,
  scrubDocumentOutput,
  validateImages,
} from "@/engine/document";

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const good = {
  summary: "A 69-year-old man with heart failure with reduced ejection fraction (LVEF 30%).",
  extracted: { age: 69, sex: "male", diagnoses: ["HFrEF"], labs: [{ name: "NT-proBNP", value: "1,920", unit: "pg/mL" }], medications: ["Bisoprolol 5 mg once daily"], key_findings: [] },
  confidence: 0.92,
  unreadable_parts: [],
};

afterEach(() => __setDocumentTransport(null));

describe("document output parsing", () => {
  it("parses plain and fenced JSON", () => {
    expect(parseDocumentOutput(JSON.stringify(good)).extracted.age).toBe(69);
    expect(parseDocumentOutput("```json\n" + JSON.stringify(good) + "\n```").summary).toMatch(/^A 69-year-old/);
  });
  it("clamps confidence and accepts null age", () => {
    const r = parseDocumentOutput(JSON.stringify({ ...good, confidence: 1.4, extracted: { ...good.extracted, age: null } }));
    expect(r.confidence).toBe(1);
    expect(r.extracted.age).toBeNull();
  });
  it("rejects missing fields and bad enums", () => {
    expect(() => parseDocumentOutput(JSON.stringify({ summary: "x" }))).toThrow();
    expect(() => parseDocumentOutput(JSON.stringify({ ...good, extracted: { ...good.extracted, sex: "m" } }))).toThrow();
    expect(() => parseDocumentOutput("I could not read it")).toThrow();
  });
});

describe("document PII scrubber step", () => {
  it("scrubs names, dates, ids in every free-text field but keeps lab values", () => {
    const leaky = {
      ...good,
      summary: "Mr John Sample, DOB: 01.01.1957, MRN: DEMO-00417, admitted 03.11.2026 with heart failure.",
      extracted: { ...good.extracted, key_findings: ["Seen by Dr Placeholder on 12.11.2026"], labs: [{ name: "Creatinine", value: "1.38", unit: "mg/dL" }] },
    };
    const { output, redactions } = scrubDocumentOutput(parseDocumentOutput(JSON.stringify(leaky)));
    expect(output.summary).not.toMatch(/John|Sample|1957|DEMO-00417|03\.11\.2026/);
    expect(output.summary).toMatch(/heart failure/);
    expect(output.extracted.key_findings[0]).not.toMatch(/Placeholder|12\.11\.2026/);
    expect(output.extracted.labs[0].value).toBe("1.38");
    expect(redactions).toBeGreaterThanOrEqual(4);
  });
  it("leaves a clean clinical summary unchanged", () => {
    const { output, redactions } = scrubDocumentOutput(parseDocumentOutput(JSON.stringify(good)));
    expect(output.summary).toBe(good.summary);
    expect(redactions).toBe(0);
  });
});

describe("document input validation", () => {
  const status = (imgs: string[]) => {
    try {
      validateImages(imgs);
      return 200;
    } catch (e) {
      return e instanceof DocumentInputError ? e.status : 500;
    }
  };
  it("accepts PNG, JPEG and WebP data URLs", () => {
    expect(status([PNG, PNG.replace("image/png", "image/jpeg"), PNG.replace("image/png", "image/webp")])).toBe(200);
  });
  it("rejects empty, PDF, other types, too many pages and oversized uploads", () => {
    expect(status([])).toBe(400);
    expect(status(["data:application/pdf;base64,JVBERi0="])).toBe(415);
    expect(status([PNG.replace("image/png", "image/gif")])).toBe(415);
    expect(status(["not a data url"])).toBe(400);
    expect(status([PNG, PNG, PNG, PNG, PNG])).toBe(400);
    expect(status(["data:image/png;base64," + "A".repeat(12 * 1024 * 1024)])).toBe(413);
  });
});

describe("readDocument", () => {
  it("returns the contract shape in stub mode", async () => {
    const r = await readDocument([PNG]);
    expect(r.stub).toBe(true);
    expect(r.summary).toBe(STUB_DOCUMENT.summary);
    expect(r.model).toBe(DOC_MODEL);
    expect(r.pages).toBe(1);
    for (const k of ["summary", "extracted", "confidence", "unreadable_parts", "costUsd", "latencyMs", "model"]) expect(r).toHaveProperty(k);
  });
  it("sends the image to Super VL with a timeout and a generous token budget, and prices it", async () => {
    const seen: { model: string; opts: { timeoutMs: number; maxTokens: number }; parts: unknown[] }[] = [];
    __setDocumentTransport(async (model, messages, opts) => {
      seen.push({ model, opts, parts: messages[0].content as unknown[] });
      return { text: JSON.stringify(good), usage: { inputTokens: 2_000_000, outputTokens: 1_000_000 }, stub: false };
    });
    const r = await readDocument([PNG]);
    expect(seen).toHaveLength(1);
    expect(seen[0].model).toBe(DOC_MODEL);
    expect(seen[0].opts.timeoutMs).toBeGreaterThan(0);
    expect(seen[0].opts.maxTokens).toBeGreaterThanOrEqual(8000);
    expect(seen[0].parts).toContainEqual({ type: "image_url", image_url: { url: PNG } });
    expect(r.costUsd).toBeCloseTo(2 * 0.3 + 0.9, 6);
    expect(r.fallbackUsed).toBe(false);
  });
  it("retries once, then falls back to the second vision model", async () => {
    const calls: string[] = [];
    __setDocumentTransport(async (model) => {
      calls.push(model);
      if (model === DOC_MODEL) throw new Error("503");
      return { text: JSON.stringify(good), usage: { inputTokens: 10, outputTokens: 10 }, stub: false };
    });
    const r = await readDocument([PNG]);
    expect(calls).toEqual([DOC_MODEL, DOC_MODEL, DOC_FALLBACK]);
    expect(r.model).toBe(DOC_FALLBACK);
    expect(r.fallbackUsed).toBe(true);
    expect(r.attempts.map((a) => [a.model, a.error])).toEqual([[DOC_MODEL, "503"], [DOC_MODEL, "503"]]);
  });
  it("falls back on unparseable output and fails cleanly when every model fails", async () => {
    __setDocumentTransport(async (model) => ({ text: model === DOC_MODEL ? "no json" : JSON.stringify(good), usage: { inputTokens: 1, outputTokens: 1 }, stub: false }));
    expect((await readDocument([PNG])).model).toBe(DOC_FALLBACK);
    __setDocumentTransport(async () => ({ text: "no json", usage: { inputTokens: 1, outputTokens: 1 }, stub: false }));
    await expect(readDocument([PNG])).rejects.toThrow(/Could not read the document/);
  });
  it("never sends the image to a text-only model, even when every vision model fails", async () => {
    const calls: string[] = [];
    __setDocumentTransport(async (model) => {
      calls.push(model);
      throw new Error("timeout");
    });
    await expect(readDocument([PNG])).rejects.toThrow();
    expect(calls).toEqual([DOC_MODEL, DOC_MODEL, DOC_FALLBACK, DOC_FALLBACK]);
  });
  it("prices unknown models at zero", () => {
    expect(documentCostUsd("unknown/model", { inputTokens: 100, outputTokens: 100 })).toBe(0);
  });
});
