import fs from "fs";
import path from "path";
import bundledData from "../lib/generated/data.json";

export interface Trial {
  nctId: string;
  title: string;
  summary: string;
  conditions: string[];
  status?: string;
  sex?: string;
  minAge?: string;
  maxAge?: string;
  eligibilityCriteria: string;
}

export interface Criterion {
  type: "inclusion" | "exclusion";
  text: string;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Normalize a ClinicalTrials.gov API v2 study object (or an already-normalized Trial). */
export function parseStudy(raw: Json): Trial {
  if (raw.nct_id) {
    return { nctId: raw.nct_id, title: raw.title ?? "", summary: raw.brief_summary ?? "", conditions: raw.conditions ?? [], status: raw.overall_status, sex: raw.sex, minAge: raw.min_age, maxAge: raw.max_age, eligibilityCriteria: raw.eligibility_criteria ?? "" };
  }
  if (raw.nctId && raw.eligibilityCriteria !== undefined && !raw.protocolSection) return raw as unknown as Trial;
  const p = raw.protocolSection ?? {};
  const el = p.eligibilityModule ?? {};
  return {
    nctId: p.identificationModule?.nctId ?? raw.nctId ?? "",
    title: p.identificationModule?.briefTitle ?? p.identificationModule?.officialTitle ?? "",
    summary: p.descriptionModule?.briefSummary ?? "",
    conditions: p.conditionsModule?.conditions ?? [],
    status: p.statusModule?.overallStatus,
    sex: el.sex,
    minAge: el.minimumAge,
    maxAge: el.maximumAge,
    eligibilityCriteria: el.eligibilityCriteria ?? "",
  };
}

/** Split free-text criteria into inclusion / exclusion items (bullets, numbered lines or wrapped lines). */
export function parseCriteria(rawText: string): Criterion[] {
  const text = rawText.replace(/\\([-.>()<+*_])/g, "$1").replace(/\s+(?=\d{1,2}\.\s+[A-Z(])/g, "\n");
  const out: Criterion[] = [];
  let mode: "inclusion" | "exclusion" = "inclusion";
  let cur = "";
  const flush = () => {
    const t = cur.replace(/\s+/g, " ").trim();
    if (t.length > 3) out.push({ type: mode, text: t });
    cur = "";
  };
  for (const line of text.replace(/\r/g, "").split("\n")) {
    const l = line.trim();
    if (!l) continue;
    if (/^\W*(key )?inclusion criteria\W*$/i.test(l)) { flush(); mode = "inclusion"; continue; }
    if (/^\W*(key )?exclusion criteria\W*$/i.test(l)) { flush(); mode = "exclusion"; continue; }
    const bullet = l.match(/^(?:[-*•]|\d+[.)]|[a-z][.)])\s+(.*)$/);
    if (bullet) { flush(); cur = bullet[1]; } else cur += (cur ? " " : "") + l;
  }
  flush();
  return out;
}

export function trialToPrompt(t: Trial, maxChars = 6000): string {
  const head = `${t.nctId}: ${t.title}\nConditions: ${t.conditions.join(", ")}\nSex: ${t.sex ?? "ALL"}; Age: ${t.minAge ?? "?"} - ${t.maxAge ?? "?"}`;
  return `${head}\nSummary: ${t.summary.slice(0, 800)}\nCriteria:\n${t.eligibilityCriteria.slice(0, maxChars)}`;
}

// ---- data access (local cache first, live API fallback) ----
// Data comes from the build-time bundle (scripts/bundle-data.mjs) so it works on Workers; ELIGO_DATA_DIR opts into live fs reads.
export const DATA_DIR = process.env.ELIGO_DATA_DIR || "";
export const bundle = bundledData as unknown as { trials: Record<string, Json>; patients: Json[]; pairs: Json[]; candidates: Json[]; evalReport: unknown; supervlReport?: unknown };
const trialCache = new Map<string, Trial>();

export function loadTrialLocal(nctId: string): Trial | null {
  if (trialCache.has(nctId)) return trialCache.get(nctId)!;
  try {
    const raw = DATA_DIR ? JSON.parse(fs.readFileSync(path.join(DATA_DIR, "trials", `${nctId}.json`), "utf8")) : bundle.trials[nctId];
    if (!raw) return null;
    const t = parseStudy(raw);
    trialCache.set(nctId, t);
    return t;
  } catch {
    return null;
  }
}

export async function fetchTrialLive(nctId: string): Promise<Trial | null> {
  try {
    const r = await fetch(`https://clinicaltrials.gov/api/v2/studies/${nctId}`, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return null;
    return parseStudy(await r.json());
  } catch {
    return null;
  }
}

export async function getTrial(nctId: string): Promise<Trial | null> {
  return loadTrialLocal(nctId) ?? (await fetchTrialLive(nctId));
}

export function listLocalTrials(): Trial[] {
  try {
    const ids = DATA_DIR ? fs.readdirSync(path.join(DATA_DIR, "trials")).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : Object.keys(bundle.trials);
    return ids.map((id) => loadTrialLocal(id)).filter((t): t is Trial => !!t);
  } catch {
    return [];
  }
}

const STOP = new Set("the and with for was were has have had his her she him that this from are but not who which patient year old man woman comes office clinic due".split(" "));
export function tokens(s: string): string[] {
  return s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3 && !STOP.has(w));
}

/** Rank local cache by token overlap with free text. Fallback for patients without a known candidate list. */
export function retrieveLocal(text: string, k = 12): Trial[] {
  const q = new Set(tokens(text));
  return listLocalTrials()
    .map((t) => {
      const doc = tokens(`${t.title} ${t.conditions.join(" ")} ${t.conditions.join(" ")} ${t.summary}`);
      return { t, s: doc.filter((w) => q.has(w)).length / Math.sqrt(doc.length + 1) };
    })
    .filter((x) => x.s > 0)
    .sort((a, b) => b.s - a.s)
    .slice(0, k)
    .map((x) => x.t);
}

/** Live fallback: search recruiting trials by distinctive terms from the text. */
export async function retrieveLive(text: string, k = 12): Promise<Trial[]> {
  const freq = new Map<string, number>();
  for (const w of tokens(text)) freq.set(w, (freq.get(w) ?? 0) + 1);
  const terms = [...freq.keys()].sort((a, b) => b.length - a.length).slice(0, 5).join(" OR ");
  try {
    const u = `https://clinicaltrials.gov/api/v2/studies?query.term=${encodeURIComponent(terms)}&filter.overallStatus=RECRUITING&pageSize=${k}`;
    const r = await fetch(u, { signal: AbortSignal.timeout(15_000) });
    if (!r.ok) return [];
    return ((await r.json()).studies ?? []).map(parseStudy);
  } catch {
    return [];
  }
}

export interface Patient {
  id: string;
  text: string;
}
export interface Pair {
  patientId: string;
  nctId: string;
  label: 0 | 1 | 2;
}

function readJsonl(file: string): Json[] {
  if (!DATA_DIR) return (bundle as unknown as Record<string, Json[]>)[file.replace(".jsonl", "")] ?? [];
  try {
    return fs.readFileSync(path.join(DATA_DIR, file), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  } catch {
    return [];
  }
}

/** Tolerant readers: accept a few field-name variants. */
export function loadPatients(file = "patients.jsonl"): Patient[] {
  return readJsonl(file).map((r) => ({ id: String(r.id ?? r.patient_id ?? r.topic ?? r.number), text: String(r.text ?? r.description ?? r.patient ?? "") }));
}
export function loadPairs(file = "pairs.jsonl"): Pair[] {
  return readJsonl(file).map((r) => ({ patientId: String(r.patientId ?? r.patient_id ?? r.topic), nctId: String(r.nctId ?? r.nct_id ?? r.trial_id ?? r.trialId), label: Number(r.label ?? r.relevance) as 0 | 1 | 2 }));
}
