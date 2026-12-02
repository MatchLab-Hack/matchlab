/**
 * Document intake: NVIDIA Nemotron 3.5 Super VL reads a photo or scan of a clinical document
 * (doctor's letter, discharge letter, lab report, medication plan) and writes the pseudonymised
 * English patient summary that the normal screening flow (`matchPatient`) takes as input.
 *
 * HTTP contract (app/api/document/route.ts):
 *
 *   POST /api/document
 *     Body, either:
 *       multipart/form-data with one or more `file` fields (image/png, image/jpeg or image/webp), or
 *       application/json { image: "data:image/png;base64,..." } or { images: [dataUrl, ...] }.
 *     Up to 4 pages, at most 8 MB in total. PDFs are not accepted by Token Factory:
 *     rasterise each PDF page to PNG in the browser (for example with pdf.js) and send the pages as images.
 *     Nothing is stored: images and results live only for the duration of the request.
 *
 *   200 -> DocumentResult:
 *     {
 *       summary: string,                    // English, pseudonymised, TREC-topic style; PII scrubber applied
 *       extracted: {
 *         age: number | null,
 *         sex: "male" | "female" | "unknown",
 *         diagnoses: string[],
 *         labs: { name: string, value: string, unit: string }[],
 *         medications: string[],
 *         key_findings: string[],
 *       },
 *       confidence: number,                 // 0..1, the model's own legibility/completeness estimate
 *       unreadable_parts: string[],         // what the model could not read, never guessed
 *       costUsd: number,
 *       latencyMs: number,
 *       model: string,                      // model that answered (fallback on VL failure)
 *       fallbackUsed: boolean,
 *       redactions: number,                 // PII scrubber hits on the model output
 *       pages: number,
 *       stub: boolean,                      // true without NEBIUS_API_KEY (canned demo output)
 *     }
 *   400 bad input, 413 too large, 415 unsupported type (PDF), 500 model failure: { error: string }.
 *
 * Then: POST /api/match { text: summary } runs the usual flow.
 *
 * Model call: json_schema output, temperature 0, reasoning on with a generous token budget,
 * per-call timeout, one retry per model (engine/llm), then the fallback vision model.
 * The image necessarily shows identifiers, so this call is the pseudonymisation step itself
 * (Token Factory, zero data retention); the rule-based scrubber then runs on everything the model wrote.
 */
import { z } from "zod";
import { chat, type LLMResult, type Message } from "./llm";
import { scrubPII } from "./pii";

export const DOC_MODEL = "nvidia/Nemotron-3.5-Super-VL";
/** Vision-capable fallback on Token Factory (text+image->text). */
export const DOC_FALLBACK = "Qwen/Qwen3.8-27B";

/** USD per 1M tokens, Token Factory catalog (GET /v1/models?verbose=true), checked 2026-12-02. Images bill as prompt tokens. */
export const DOC_PRICES: Record<string, { inputPer1M: number; outputPer1M: number }> = {
  [DOC_MODEL]: { inputPer1M: 0.3, outputPer1M: 0.9 },
  [DOC_FALLBACK]: { inputPer1M: 0.45, outputPer1M: 3 },
};

export const MAX_PAGES = 4;
export const MAX_TOTAL_BYTES = 8 * 1024 * 1024;
export const ACCEPTED_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

const TIMEOUT_MS = 60_000;
const MAX_TOKENS = 16_000;

export const LabSchema = z.object({ name: z.string(), value: z.string(), unit: z.string() });

export const ExtractedSchema = z.object({
  age: z.number().int().min(0).max(130).nullable(),
  sex: z.enum(["male", "female", "unknown"]),
  diagnoses: z.array(z.string()),
  labs: z.array(LabSchema),
  medications: z.array(z.string()),
  key_findings: z.array(z.string()),
});

export const DocumentOutputSchema = z.object({
  summary: z.string().min(1),
  extracted: ExtractedSchema,
  confidence: z.number().min(0).max(1),
  unreadable_parts: z.array(z.string()),
});

export type DocumentExtracted = z.infer<typeof ExtractedSchema>;
export type DocumentOutput = z.infer<typeof DocumentOutputSchema>;

export type DocumentResult = DocumentOutput & {
  costUsd: number;
  latencyMs: number;
  model: string;
  fallbackUsed: boolean;
  redactions: number;
  pages: number;
  stub: boolean;
};

/** Strict JSON schema sent as response_format (written by hand so every field is required, as strict mode wants). */
const strArr = { type: "array", items: { type: "string" } };
export const DOCUMENT_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "extracted", "confidence", "unreadable_parts"],
  properties: {
    summary: { type: "string" },
    extracted: {
      type: "object",
      additionalProperties: false,
      required: ["age", "sex", "diagnoses", "labs", "medications", "key_findings"],
      properties: {
        age: { type: ["integer", "null"] },
        sex: { type: "string", enum: ["male", "female", "unknown"] },
        diagnoses: strArr,
        labs: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["name", "value", "unit"],
            properties: { name: { type: "string" }, value: { type: "string" }, unit: { type: "string" } },
          },
        },
        medications: strArr,
        key_findings: strArr,
      },
    },
    confidence: { type: "number" },
    unreadable_parts: strArr,
  },
};

export const DOCUMENT_PROMPT = `You read photos and scans of clinical documents (doctor's letters, discharge letters, lab reports, medication plans) for a clinical trial screening tool at a hospital trial site.
Return one JSON object with these fields:

summary: an English patient summary in the style of a TREC clinical trials topic, 3 to 8 sentences, plain prose.
Start with age and sex ("A 69-year-old man ..."), then the main diagnoses with stage or severity, relevant history, key findings and lab values with units, current medication, and the negatives the document states explicitly. Never add a negative or any fact the document does not state.
If the document is not in English, translate it.
Pseudonymise: never write names or initials, dates of birth, exact dates, addresses, phone numbers, e-mail addresses, record or lab numbers, or the names of hospitals, practices or doctors.
Use the age and relative time or the year only ("myocardial infarction in 2019", "two hospital admissions this year").

extracted:
- age: the patient's age in years; if only a date of birth is shown, compute it from the document date; null if unknown.
- sex: "male", "female" or "unknown".
- diagnoses: each diagnosis as written, translated to English, with stage or severity.
- labs: every lab or vital value shown, as { name, value, unit }; value as printed (for example "7.8", "< 34", "positive").
- medications: each current medication with dose and schedule. A crossed-out medication is stopped: list it as "<name> (stopped)".
- key_findings: other facts that matter for trial eligibility (imaging, function tests, devices, oxygen, allergies, smoking, pregnancy, handwritten notes).

confidence: from 0 to 1, how completely and reliably you could read the document.
unreadable_parts: every part you could not read with certainty; never guess a value, list it here instead.

Use only what is visible in the document. Handwritten notes count. Do not invent anything.`;

export class DocumentInputError extends Error {
  constructor(
    message: string,
    public status: 400 | 413 | 415,
  ) {
    super(message);
  }
}

/** Decoded byte length of a base64 data URL. */
export function dataUrlBytes(dataUrl: string): number {
  const b64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
  const pad = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.floor((b64.length * 3) / 4) - pad;
}

/** Checks page count, type and total size; throws DocumentInputError with the HTTP status to return. */
export function validateImages(images: string[]): void {
  if (!images.length) throw new DocumentInputError("Upload at least one page (PNG, JPEG or WebP).", 400);
  if (images.length > MAX_PAGES) throw new DocumentInputError(`Upload at most ${MAX_PAGES} pages at once.`, 400);
  let total = 0;
  for (const img of images) {
    const m = /^data:([\w/+.-]+);base64,/.exec(img);
    if (!m) throw new DocumentInputError("Each page must be a base64 data URL (data:image/png;base64,...).", 400);
    const type = m[1].toLowerCase() === "image/jpg" ? "image/jpeg" : m[1].toLowerCase();
    if (type === "application/pdf") throw new DocumentInputError("PDFs are not read directly: convert each page to PNG first.", 415);
    if (!(ACCEPTED_TYPES as readonly string[]).includes(type)) throw new DocumentInputError(`Unsupported file type ${m[1]}: upload PNG, JPEG or WebP.`, 415);
    total += dataUrlBytes(img);
  }
  if (total > MAX_TOTAL_BYTES) throw new DocumentInputError(`Upload is ${(total / 1024 / 1024).toFixed(1)} MB; the limit is 8 MB.`, 413);
}

function extractJSON(text: string): unknown {
  const t = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  try {
    return JSON.parse(t);
  } catch {
    const s = t.indexOf("{");
    const e = t.lastIndexOf("}");
    if (s >= 0 && e > s) return JSON.parse(t.slice(s, e + 1));
    throw new Error("no JSON found in model output");
  }
}

/** Parses raw model text into DocumentOutput. Clamps confidence into 0..1 and tolerates code fences. */
export function parseDocumentOutput(text: string): DocumentOutput {
  const raw = extractJSON(text) as Record<string, unknown>;
  if (raw && typeof raw.confidence === "number") raw.confidence = Math.min(1, Math.max(0, raw.confidence));
  return DocumentOutputSchema.parse(raw);
}

// Full dates go first: scrubPII's date-of-birth rule stops at the first "." and would leave "DOB: 01.01.1957" as "[DATE OF BIRTH].01.1957".
const FULL_DATE = /\b(?:\d{1,2}[./-]\d{1,2}[./-]\d{2,4}|\d{4}-\d{2}-\d{2})\b/g;

/** Runs the PII scrubber over every free-text field the model wrote. Lab values stay as printed. */
export function scrubDocumentOutput(out: DocumentOutput): { output: DocumentOutput; redactions: number } {
  let redactions = 0;
  const s = (t: string) => {
    const r = scrubPII(t.replace(FULL_DATE, () => (redactions++, "[DATE]")));
    redactions += r.redactions;
    return r.text;
  };
  const e = out.extracted;
  const output: DocumentOutput = {
    summary: s(out.summary),
    extracted: {
      age: e.age,
      sex: e.sex,
      diagnoses: e.diagnoses.map(s),
      labs: e.labs.map((l) => ({ name: s(l.name), value: l.value, unit: l.unit })),
      medications: e.medications.map(s),
      key_findings: e.key_findings.map(s),
    },
    confidence: out.confidence,
    unreadable_parts: out.unreadable_parts.map(s),
  };
  return { output, redactions };
}

export function documentCostUsd(model: string, usage: { inputTokens: number; outputTokens: number }): number {
  const p = DOC_PRICES[model];
  if (!p) return 0;
  return (usage.inputTokens * p.inputPer1M + usage.outputTokens * p.outputPer1M) / 1_000_000;
}

/** Canned output for stub mode (no key): lets the UI and tests run offline. */
export const STUB_DOCUMENT: DocumentOutput = {
  summary:
    "[stub mode] A 69-year-old man with chronic heart failure with reduced ejection fraction (LVEF 30%, NYHA class III) after a recent hospital admission for acute decompensation. He has ischaemic cardiomyopathy after a myocardial infarction in 2019, type 2 diabetes and chronic kidney disease stage 3a. Labs show iron deficiency without anaemia (ferritin 62 µg/L, transferrin saturation 14%) and NT-proBNP 1,920 pg/mL at discharge.",
  extracted: {
    age: 69,
    sex: "male",
    diagnoses: ["Chronic heart failure with reduced ejection fraction, NYHA III", "Iron deficiency without anaemia"],
    labs: [{ name: "NT-proBNP", value: "1,920", unit: "pg/mL" }],
    medications: ["Sacubitril/valsartan 49/51 mg twice daily"],
    key_findings: ["LVEF 30%"],
  },
  confidence: 0.5,
  unreadable_parts: [],
};

function messages(images: string[]): Message[] {
  return [
    {
      role: "user",
      content: [
        { type: "text", text: DOCUMENT_PROMPT + (images.length > 1 ? `\n\nThe document has ${images.length} pages, in order.` : "") },
        ...images.map((url) => ({ type: "image_url", image_url: { url } })),
      ],
    },
  ];
}

export interface ReadDocumentOptions {
  /** Model chain, first to last. Default: Nemotron 3.5 Super VL, then the fallback vision model. */
  models?: string[];
  timeoutMs?: number;
}

/**
 * Reads 1..4 page images (base64 data URLs) and returns the pseudonymised summary plus structured extraction.
 * Each model gets one retry on transport errors (engine/llm); an unparseable answer moves on to the next model.
 * Cost and latency are summed over every attempt, including failed ones.
 */
export async function readDocument(images: string[], opts: ReadDocumentOptions = {}): Promise<DocumentResult> {
  validateImages(images);
  const chain = opts.models ?? [DOC_MODEL, DOC_FALLBACK];
  const start = performance.now();
  let costUsd = 0;
  let lastErr: unknown;
  for (let i = 0; i < chain.length; i++) {
    const model = chain[i];
    let r: LLMResult;
    try {
      r = await chat(messages(images), {
        model,
        temperature: 0,
        maxTokens: MAX_TOKENS,
        timeoutMs: opts.timeoutMs ?? TIMEOUT_MS,
        json: true,
        jsonSchema: DOCUMENT_JSON_SCHEMA,
        noCache: true, // nothing stored, not even in memory
        stubJson: () => STUB_DOCUMENT,
      });
    } catch (e) {
      lastErr = e;
      continue;
    }
    costUsd += documentCostUsd(model, r.usage);
    try {
      const { output, redactions } = scrubDocumentOutput(parseDocumentOutput(r.output));
      return {
        ...output,
        costUsd,
        latencyMs: Math.round(performance.now() - start),
        model,
        fallbackUsed: i > 0,
        redactions,
        pages: images.length,
        stub: r.stub,
      };
    } catch (e) {
      lastErr = e;
    }
  }
  const why = lastErr instanceof Error ? lastErr.message : String(lastErr);
  throw new Error(`Could not read the document (${chain.join(", ")}): ${why.slice(0, 300)}`);
}
