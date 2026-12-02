/**
 * Demo configuration shared by the UI and `npm run demo:cache` (scripts/demo-cache.ts).
 * Keep request shapes here in one place so recorded fixtures always match what the UI sends.
 */

/** Prepared Ask MatchLab questions: shown as suggestions and recorded for demo safe mode. */
export const SUGGEST = ["Why could this patient be excluded?", "What is missing to qualify?", "Which criteria are already met?"] as const;

/** Demo documents served from public/; only the ones that exist are offered and recorded. */
export const DEMO_DOCS = [
  { file: "/demo-docs/doctor-letter.png", label: "Doctor's letter" },
  { file: "/demo-docs/lab-report.png", label: "Lab report" },
  { file: "/demo-docs/medication-plan.png", label: "Medication plan" },
] as const;

/** How many example patients (the first example buttons) demo safe mode covers. */
export const DEMO_PATIENT_COUNT = 3;

/**
 * Time-saved line on the result page. MatchLab figure: measured production batch run, 2026-12-02
 * (hybrid demo config, 50/50 patients, 145 s wall, $0.247 total). Manual figures from the pitch worker.
 */
export const TIME_SAVED = {
  claim: "50 patients screened in about 2.5 minutes for about 25 cents, instead of about 1 hour of manual chart review",
  manual: "Manual chart review: about 1 hour",
  source: "Beck et al. 2020, JCO Clinical Cancer Informatics",
  url: "https://doi.org/10.1200/CCI.19.00079",
  vendor: "up to 12-17 hours at 15-20 min per chart (vendor estimate)",
} as const;

/** Filename the UI sends for a demo document (basename of its path). */
export const demoDocName = (file: string) => file.split("/").pop() ?? file;

/** FNV-1a 32-bit hash, identical in Node and the browser. */
export function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
}

const normQ = (q: string) => q.toLowerCase().replace(/\s+/g, " ").replace(/[?.!\s]+$/, "").trim();

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v as object).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

/** Cache key of an API request: what makes two requests "the same" for replay. */
export function demoKey(method: string, path: string, body: unknown): string {
  const m = method.toUpperCase();
  const b = (body ?? {}) as Record<string, unknown>;
  if (m === "GET") return `GET ${path}`;
  if (path === "/api/match") return b.patientId ? `match:p:${b.patientId}` : `match:t:${hash(String(b.text ?? "").trim())}`;
  if (path === "/api/ask") return `ask:${b.nctId}:${hash(String(b.note ?? ""))}:${normQ(String(b.question ?? ""))}`;
  if (path === "/api/document") return `document:${b.filename}`;
  return `${m} ${path}:${hash(stable(body))}`;
}

/** One recorded response. */
export type DemoEntry = { key: string; method: string; path: string; status: number; latencyMs: number; body: unknown };
/** public/demo-cache/<scenario>.json */
export type DemoFixture = { scenario: string; label: string; recordedAt: string; base: string; entries: DemoEntry[] };
/** public/demo-cache/index.json */
export type DemoIndex = { recordedAt: string; base: string; files: string[] };
