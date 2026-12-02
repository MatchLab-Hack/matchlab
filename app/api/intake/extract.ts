/**
 * Vision intake: NVIDIA Nemotron 3.5 Super VL reads scanned or photographed hospital documents
 * (referral letters, discharge summaries, lab printouts, faxes) directly from the page images, no OCR step.
 * Shared by app/api/intake/route.ts and the benchmark in eval/vision/bench.ts.
 */
import { z } from "zod";
import { chatJSON } from "@/engine/llm";

export const VL_MODEL = "nvidia/Nemotron-3.5-Super-VL";
// USD per 1M tokens, Token Factory catalogue (https://tokenfactory.nebius.com/api/public/models_info, checked 2026-12-02). Served from us-north1.
export const VL_PRICE = { inputPer1M: 0.3, outputPer1M: 0.9 };

const FIELDS = ["age", "sex", "diagnosis", "stage_biomarker", "medication", "lab", "ecog", "prior_treatment", "other"] as const;

export const intakeSchema = z.object({
  summary: z.object({
    age: z.number().nullable(),
    sex: z.enum(["female", "male", "unknown"]),
    diagnoses: z.array(z.string()),
    stage_biomarkers: z.array(z.string()),
    medications: z.array(z.string()),
    labs: z.array(z.object({ name: z.string(), value: z.string(), unit: z.string() })),
    ecog: z.string().nullable(),
    prior_treatments: z.array(z.string()),
  }),
  note: z.string(),
  source_spans: z.array(z.object({
    field: z.enum(FIELDS),
    text: z.string(),
    page: z.number(),
    bbox: z.array(z.number()),
    confidence: z.enum(["high", "medium", "low"]),
  })),
  unreadable: z.array(z.object({ page: z.number(), text: z.string(), reason: z.string() })),
});
export type Intake = z.infer<typeof intakeSchema>;

export const INTAKE_SYSTEM = `You read hospital documents for a clinical trial study nurse: referral letters, discharge summaries, lab printouts and faxes, often scanned, faxed or photographed with a phone. The images are pages 1..N of one patient's record, in order.
Read the pages directly and reply ONLY with JSON:
- "note": the clinical content transcribed verbatim in reading order as plain English text. Start at the clinical text: leave out letterhead, document title, reference and date lines, fax header lines, addresses, phone and fax numbers, patient names, dates of birth, record numbers, greeting, closing and signature. Do not summarize, reorder or add anything.
- "summary": age (number of years), sex, diagnoses, stage_biomarkers (stage, grade, receptor or mutation status, scores), medications (current), labs (name, value, unit exactly as printed), ecog (ECOG or Karnofsky performance status as printed, else null), prior_treatments (surgery, chemotherapy, radiation, other past therapies). Only what the document states; null or [] when absent.
- "source_spans": one entry per extracted fact: field (age, sex, diagnosis, stage_biomarker, medication, lab, ecog, prior_treatment, other), text (the words as printed), page (1-based), bbox [x0, y0, x1, y1] of those words on that page in 0-1000 coordinates of the image width and height, confidence: "high", "medium", or "low" when the print is blurred, faint or you are not sure.
- "unreadable": every part you could not read with certainty (page, approximate text, reason). Never guess silently: an illegible value goes here and stays out of "summary".`;

/** pages: image data URLs (data:image/png|jpeg|webp;base64,...) or, for the text baseline in the benchmark, one plain text string. */
export async function extractIntake(pages: string[] | string) {
  const content = typeof pages === "string"
    ? [{ type: "text", text: `The document text (no images):\n\n${pages}` }]
    : [{ type: "text", text: `${pages.length} page image(s) follow.` }, ...pages.map((url) => ({ type: "image_url", image_url: { url } }))];
  const t0 = Date.now();
  let r;
  for (let i = 0; ; i++) {
    try {
      r = await chatJSON([{ role: "system", content: INTAKE_SYSTEM }, { role: "user", content }], intakeSchema, {
        model: VL_MODEL, temperature: 0, maxTokens: 6000, timeoutMs: 100_000, thinking: false,
      });
      break;
    } catch (e) {
      // Token Factory answers 429/503/529 under load: one backed-off retry (engine call() already tries twice), within the 120 s route budget.
      if (i >= 1 || Date.now() - t0 > 60_000 || !/\b(429|503|529)\b|overloaded|rate limit/i.test(String(e))) throw e;
      await new Promise((ok) => setTimeout(ok, 2000 * 2 ** i));
    }
  }
  const costUsd = (r.usage.inputTokens * VL_PRICE.inputPer1M + r.usage.outputTokens * VL_PRICE.outputPer1M) / 1_000_000;
  return { intake: r.output, usage: r.usage, latencyMs: r.latencyMs, costUsd, model: VL_MODEL, stub: r.stub };
}
