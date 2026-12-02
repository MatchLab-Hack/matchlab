/**
 * Eval-only stand-in for POST /api/document (contract: DocResult in app/components/DocumentIntake.tsx).
 * Used by bench.ts until engine/document.ts and POST /api/document are on main; bench.ts --endpoint <url>/api/document measures the product route.
 * Same model (Nemotron 3.5 Super VL), same input (one page image) and same output shape. Not used by the app.
 */
import { z } from "zod";
import { chatJSON } from "../../../engine/llm";
import type { DocResult } from "../../../app/components/DocumentIntake";

export const VL_MODEL = "nvidia/Nemotron-3.5-Super-VL";
// USD per 1M tokens, Token Factory catalogue (https://tokenfactory.nebius.com/api/public/models_info, checked 2026-12-02); region us-north1.
export const VL_PRICE = { inputPer1M: 0.3, outputPer1M: 0.9 };
export const vlCost = (inT: number, outT: number) => (inT * VL_PRICE.inputPer1M + outT * VL_PRICE.outputPer1M) / 1_000_000;

const schema = z.object({
  summary: z.string(),
  extracted: z.object({
    age: z.number().nullable(),
    sex: z.string().nullable(),
    diagnoses: z.array(z.string()),
    labs: z.array(z.object({ name: z.string(), value: z.string(), unit: z.string() })),
    medications: z.array(z.string()),
    key_findings: z.array(z.string()),
  }),
  confidence: z.number(),
  unreadable_parts: z.array(z.string()),
});

const SYSTEM = `You read one page of a hospital document (doctor's letter, lab report, medication plan; scanned, faxed or photographed) for a clinical trial study nurse.
Reply ONLY with JSON:
- "summary": a pseudonymised English patient summary that keeps every clinical finding, value and history item from the page (no names, dates of birth, IDs, addresses or signatures).
- "extracted": age (years, number or null), sex, diagnoses, labs (name, value, unit as printed), medications, key_findings.
- "confidence": 0..1, how sure you are that you read the page correctly.
- "unreadable_parts": every part you could not read with certainty. Never guess silently.
Write every field in English: translate German or other languages, and use international generic drug names (for example Letrozol -> letrozole, ASS -> aspirin).`;

export async function readDocument(image: string): Promise<DocResult> {
  const r = await chatJSON([{ role: "system", content: SYSTEM }, { role: "user", content: [{ type: "image_url", image_url: { url: image } }] }], schema, {
    model: VL_MODEL, temperature: 0, maxTokens: 4000, timeoutMs: 100_000, thinking: false,
  });
  return { ...r.output, costUsd: vlCost(r.usage.inputTokens, r.usage.outputTokens), latencyMs: r.latencyMs, model: VL_MODEL, stub: r.stub };
}
