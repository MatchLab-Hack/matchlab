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
 *       attempts: { model, ms, error }[],   // failed attempts before the answer; empty on first-try success
 *     }
 *   400 bad input, 413 too large, 415 unsupported type (PDF), 500 model failure: { error: string }.
 *
 * Then: POST /api/match { text: summary } runs the usual flow.
 *
 * Model call: json_schema output, temperature 0, reasoning off by default (DOC_THINKING) with a generous token budget,
 * per-call timeout, one retry per model, then the fallback vision model. It has its own call path on purpose:
 * the shared engine/llm fallback chain for Super VL ends in text-only models, which cannot read an image.
 * The image necessarily shows identifiers, so this call is the pseudonymisation step itself
 * (Token Factory, zero data retention); the rule-based scrubber then runs on everything the model wrote.
 */
import OpenAI from "openai";
import { z } from "zod";
import { createClient, isStubMode, type Message } from "./llm";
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

// Time budget. Super VL takes 10-45 s per page under event load (it reasons first), so one attempt may run long,
// but the fallback always keeps FALLBACK_RESERVE_MS and the whole read ends within DEADLINE_MS (route maxDuration is 200 s).
const ATTEMPT_TIMEOUT_MS = 70_000;
const FALLBACK_RESERVE_MS = 50_000;
const MIN_ATTEMPT_MS = 15_000;
const DEADLINE_MS = 170_000;
const MAX_TOKENS = 16_000;
/**
 * Reasoning before the answer: off. Live comparison on the three demo documents (2026-12-02, Super VL):
 * reasoning off read 5.6-8.3 s and $0.0014-0.0019 per page, reasoning on 19.6-23.8 s and $0.0042-0.0051,
 * with the same extracted diagnoses, labs, medications and ages. Reading a page is transcription, not deliberation.
 */
export const DOC_THINKING = false;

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
  /** Failed attempts before the answer (empty on a first-try success): why a fallback happened. */
  attempts: { model: string; ms: number; error: string }[];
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

type Usage = { inputTokens: number; outputTokens: number };
type RawResult = { text: string; usage: Usage; stub: boolean };
export type DocumentTransport = (model: string, messages: Message[], opts: { timeoutMs: number; maxTokens: number; thinking: boolean }) => Promise<RawResult>;

/** Token Factory call: strict json_schema first, json_object if the model rejects it (400). No SDK-internal retries. */
const realTransport: DocumentTransport = async (model, messages, o) => {
  const client = createClient("nebius");
  const base = {
    model,
    messages: messages as OpenAI.Chat.ChatCompletionMessageParam[],
    temperature: 0,
    seed: 0,
    max_tokens: o.maxTokens,
    ...(o.thinking ? {} : { chat_template_kwargs: { enable_thinking: false } }),
  };
  const formats = [{ type: "json_schema", json_schema: { name: "document", schema: DOCUMENT_JSON_SCHEMA, strict: true } }, { type: "json_object" }];
  let lastErr: unknown;
  for (const response_format of formats) {
    try {
      const res = await client.chat.completions.create({ ...base, response_format } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming, { timeout: o.timeoutMs, maxRetries: 0 });
      return { text: res.choices[0]?.message?.content ?? "", usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 }, stub: false };
    } catch (e) {
      lastErr = e;
      if (!(e instanceof OpenAI.APIError && e.status === 400)) throw e;
    }
  }
  throw lastErr;
};

const stubTransport: DocumentTransport = async () => ({ text: JSON.stringify(STUB_DOCUMENT), usage: { inputTokens: 0, outputTokens: 0 }, stub: true });

let transportOverride: DocumentTransport | null = null;
/** Test hook. */
export function __setDocumentTransport(t: DocumentTransport | null) {
  transportOverride = t;
}

export interface ReadDocumentOptions {
  /** Vision model chain, first to last. Default: Nemotron 3.5 Super VL, then the fallback vision model. */
  models?: string[];
  /** Per-attempt timeout cap (default 70 s); the overall deadline and the fallback reserve still apply. */
  timeoutMs?: number;
  /** Let the model reason before answering (default DOC_THINKING). */
  thinking?: boolean;
}

/**
 * Reads 1..4 page images (base64 data URLs) and returns the pseudonymised summary plus structured extraction.
 * Each model gets up to two attempts (an error, a timeout or an unparseable answer each count as one), then the next model.
 * Only vision models are ever called. Cost and latency cover every attempt, including failed ones. Nothing is cached.
 */
export async function readDocument(images: string[], opts: ReadDocumentOptions = {}): Promise<DocumentResult> {
  validateImages(images);
  const chain = opts.models ?? [DOC_MODEL, DOC_FALLBACK];
  const msgs = messages(images);
  const start = performance.now();
  const elapsed = () => performance.now() - start;
  const attempts: DocumentResult["attempts"] = [];
  let costUsd = 0;
  for (let i = 0; i < chain.length; i++) {
    const model = chain[i];
    const send = transportOverride ?? (isStubMode(model) ? stubTransport : realTransport);
    const reserve = i < chain.length - 1 ? FALLBACK_RESERVE_MS : 0;
    for (let attempt = 0; attempt < 2; attempt++) {
      const timeoutMs = Math.floor(Math.min(opts.timeoutMs ?? ATTEMPT_TIMEOUT_MS, DEADLINE_MS - elapsed() - reserve));
      if (timeoutMs < MIN_ATTEMPT_MS) break;
      const t0 = elapsed();
      try {
        const r = await send(model, msgs, { timeoutMs, maxTokens: MAX_TOKENS, thinking: opts.thinking ?? DOC_THINKING });
        costUsd += documentCostUsd(model, r.usage);
        const { output, redactions } = scrubDocumentOutput(parseDocumentOutput(r.text));
        return { ...output, costUsd, latencyMs: Math.round(elapsed()), model, fallbackUsed: i > 0, redactions, pages: images.length, stub: r.stub, attempts };
      } catch (e) {
        attempts.push({ model, ms: Math.round(elapsed() - t0), error: (e instanceof Error ? e.message : String(e)).slice(0, 200) });
      }
    }
  }
  const last = attempts.at(-1);
  throw new Error(`Could not read the document (${chain.join(", ")})${last ? `: ${last.error}` : ""}`);
}
