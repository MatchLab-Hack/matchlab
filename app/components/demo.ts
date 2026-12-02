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

/** The agent chat's "Try: Doctor's letter" example (fictional clinic letter for patient 12); recorded for safe mode too. */
export const AGENT_LETTER = { file: "/demo-docs/clinic-letter-patient12.png", label: "Clinic letter (patient 12)" } as const;

/**
 * Stage demo patients, in button order (ids from /api/patients). Empty: the first patients in list order.
 * The Screen example buttons show these first, and demo safe mode records them.
 */
export const DEMO_PATIENT_IDS: string[] = ["50", "12", "30", "44"]; // memory loss, chronic cough, knee osteoarthritis, heartburn (agent-chat worker, 2026-12-02)

/** How many example patients demo safe mode covers when DEMO_PATIENT_IDS is empty. */
export const DEMO_PATIENT_COUNT = 3;

/** Patients reordered so the stage demo set comes first (unknown ids are ignored). */
export function demoOrder<T extends { id: string }>(all: T[]): T[] {
  if (!DEMO_PATIENT_IDS.length) return all;
  const picked = DEMO_PATIENT_IDS.map((id) => all.find((p) => p.id === id)).filter((p): p is T => !!p);
  return [...picked, ...all.filter((p) => !DEMO_PATIENT_IDS.includes(p.id))];
}

/** The patients demo safe mode records. */
export function demoRecorded<T extends { id: string }>(all: T[]): T[] {
  return DEMO_PATIENT_IDS.length ? demoOrder(all).slice(0, DEMO_PATIENT_IDS.length) : all.slice(0, DEMO_PATIENT_COUNT);
}

/**
 * Time-saved line on the result page. MatchLab figure: measured production batch run, 2026-12-02
 * (hybrid demo config, 50/50 patients, 145 s wall, $0.247 total). Manual figures from the pitch worker.
 */
export const TIME_SAVED = {
  claim: "50 patients screened in under 2.5 minutes for 25 cents - instead of about an hour of manual chart review",
  source: "Beck et al. 2020",
  url: "https://doi.org/10.1200/CCI.19.00079",
  note: "MatchLab: full 50-patient batch on production, 145 s, $0.25. Manual review can take up to 12-17 hours at 15-20 min per chart (vendor estimate).",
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
  // Agent chat screening stream (pipeline or orchestrator mode); follow-up re-runs keep the generic key.
  if (path === "/api/agent" && !b.followUp) return b.patientId ? `agentrun:p:${b.patientId}` : `agentrun:t:${hash(String(b.text ?? "").trim())}`;
  if (path === "/api/agent-chat") {
    const msgs = Array.isArray(b.messages) ? (b.messages as { role?: string; content?: string }[]) : [];
    const last = [...msgs].reverse().find((x) => x.role === "user")?.content ?? "";
    return `agent:${hash(String(b.note ?? ""))}:${b.focusNctId ?? ""}:${normQ(String(last))}`;
  }
  return `${m} ${path}:${hash(stable(body))}`;
}

/** One recorded response. Streamed responses (agent chat, NDJSON) keep their chunks with arrival times. */
export type DemoEntry = { key: string; method: string; path: string; status: number; latencyMs: number; body: unknown; stream?: { contentType: string; chunks: { t: number; text: string }[] } };

/** Which demo patient's agent chat is recorded, and how many of its prepared questions. */
export const DEMO_AGENT = { patientIndex: 0, questions: 3 } as const;

/**
 * The agent chat's prepared questions for a screening result: the first options of its intro
 * choice card (mirrors introMessages in app/components/agent-chat/AgentChat.tsx), and the trial it focuses.
 */
export function agentPrepared(trials: { nctId: string; verdict: string }[]): { focus?: string; questions: string[] } {
  const elig = trials.filter((t) => t.verdict === "eligible");
  const excl = trials.filter((t) => t.verdict === "excluded");
  const best = elig[0] ?? trials[0];
  if (!best) return { questions: [] };
  const q = [
    `Why is ${best.nctId} ${best.verdict === "eligible" ? "the best match" : "ranked first"}?`,
    `What is missing to qualify for ${best.nctId}?`,
    ...(excl[0] ? [`Why is ${excl[0].nctId} excluded?`] : []),
    `Re-run the eligibility judge specialist on ${best.nctId}`,
  ];
  return { focus: best.nctId, questions: q.slice(0, DEMO_AGENT.questions) };
}
/** public/demo-cache/<scenario>.json */
export type DemoFixture = { scenario: string; label: string; recordedAt: string; base: string; entries: DemoEntry[] };
/** public/demo-cache/index.json */
export type DemoIndex = { recordedAt: string; base: string; files: string[] };
