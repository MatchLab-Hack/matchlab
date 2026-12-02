/**
 * The shared benchmark protocols. Every model row in one protocol gets the same request, the same parser and the same scorer.
 *
 * Protocol A "verdict" (the leaderboard): the product's verdict prompt (engine/verdict.ts VERDICT_SYSTEM, identical to
 * eval/trec/pipeline.ts DIRECT_SYSTEM) and the product's trial rendering (engine/trials.ts trialToPrompt, 5000 chars).
 * Free-text answer (no json_schema, which only some providers support), one regex reads the label, no retry on a bad
 * answer and no fallback model. Anything else (no label, truncated, refused, API error) is a wrong answer.
 *
 * Protocol B "criteria-first" (prompt ablation and evidence faithfulness): byte-identical port of
 * training/archive/common/matchlab_common.py (SYSTEM_PROMPT, user_prompt) and eval_adapter.py (verdict_of), the protocol of
 * the fine-tune eval and of PR #3. It asks for every criterion with a verbatim evidence quote before the verdict.
 * bench.test.ts checks both prompts against their sources.
 */
import fs from "fs";
import path from "path";
import { parseStudy, trialToPrompt } from "../../engine/trials";

export const ROOT = path.resolve(__dirname, "../..");

export type ProtocolId = "verdict" | "criteria";

export const VERDICT_SYSTEM = `You are a clinical trial recruiter. Given a patient note and a clinical trial (with eligibility criteria), classify the pair:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": the trial is relevant to the patient's condition, but the patient meets an exclusion criterion or fails an inclusion criterion.
- "not_relevant": the trial targets a condition or population the patient does not belong to.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;

export const verdictUserPrompt = (patientText: string, trial: TrialRecord) => `PATIENT:\n${patientText}\n\nTRIAL:\n${trialToPrompt(parseStudy(trial as never), 5000)}`;

/** Protocol A parser: first `"label": "<class>"` in the answer, else null. */
export function labelOf(text: string | null | undefined): Verdict | null {
  const m = /"label"\s*:\s*"(eligible|excluded|not_relevant)"/.exec(text ?? "");
  return m ? (m[1] as Verdict) : null;
}

export const SYSTEM_PROMPT = `You are a clinical trial matching assistant. Given a patient note and a clinical trial, decide whether the patient could be enrolled.

Split the trial's eligibility criteria into individual criteria. For each criterion output:
- "text": the criterion, short and self-contained
- "kind": "inclusion" or "exclusion"
- "status": "met" if the patient passes the criterion (inclusion satisfied, or exclusion NOT triggered), "violated" if the patient fails it (inclusion not satisfied, or exclusion triggered), "unclear" if the note does not contain enough information
- "evidence": the exact sentence quoted from the patient note that supports the status, or null
- "question": a short follow-up question for the clinician when status is "unclear", otherwise null

Then give the overall "verdict":
- "eligible": the patient is relevant to the trial and no criterion is violated
- "excluded": the trial is relevant to the patient's condition but at least one criterion is violated
- "not_relevant": the trial does not address the patient's condition

Answer with a single JSON object: {"criteria": [...], "verdict": "..."} and nothing else.`;

export interface TrialRecord {
  nct_id: string;
  title?: string | null;
  brief_summary?: string | null;
  conditions?: string[] | null;
  eligibility_criteria?: string | null;
  min_age?: string | null;
  max_age?: string | null;
  sex?: string | null;
  [k: string]: unknown;
}

/** Python str slicing counts code points; JS slice counts UTF-16 units. */
const cpSlice = (s: string, n: number) => Array.from(s).slice(0, n).join("");
const cpLen = (s: string) => Array.from(s).length;
const pyStrip = (s: string) => s.replace(/^\s+|\s+$/g, "");

function trialBlock(t: TrialRecord) {
  const g = (k: keyof TrialRecord) => {
    const v = t[k];
    return v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0) ? "n/a" : String(v);
  };
  const cond = (t.conditions ?? []).join(", ") || "n/a";
  return `Title: ${g("title")}\nConditions: ${cond}\nSex: ${g("sex")}; Age: ${g("min_age")} to ${g("max_age")}\n` +
    `Summary: ${g("brief_summary")}\n\nEligibility criteria:\n${g("eligibility_criteria")}`;
}

export function userPrompt(patientText: string, trial: TrialRecord, maxEligChars = 6000): string {
  const t = { ...trial };
  let e = pyStrip(t.eligibility_criteria ?? "");
  if (cpLen(e) > maxEligChars) e = cpSlice(e, maxEligChars) + "\n[truncated]";
  t.eligibility_criteria = e;
  t.brief_summary = cpSlice(pyStrip(t.brief_summary ?? ""), 1500);
  return `Patient note:\n${pyStrip(patientText)}\n\nClinical trial:\n${trialBlock(t)}`;
}

export type Verdict = "eligible" | "excluded" | "not_relevant";
export const VERDICTS: Verdict[] = ["not_relevant", "excluded", "eligible"]; // index = TREC label 0/1/2
export const LABEL_OF: Record<Verdict, 0 | 1 | 2> = { not_relevant: 0, excluded: 1, eligible: 2 };

/** eval_adapter.verdict_of: first `"verdict": "<label>"` in the raw answer, else null (counted as wrong). */
export function verdictOf(text: string | null | undefined): Verdict | null {
  const m = /"verdict"\s*:\s*"(eligible|excluded|not_relevant)"/.exec(text ?? "");
  return m ? (m[1] as Verdict) : null;
}

export interface Protocol { id: ProtocolId; name: string; system: string; user: (patient: string, t: TrialRecord) => string; parse: (text: string | null | undefined) => Verdict | null; parser: string }
export const PROTOCOLS: Record<ProtocolId, Protocol> = {
  verdict: { id: "verdict", name: "A: product verdict prompt", system: VERDICT_SYSTEM, user: verdictUserPrompt, parse: labelOf, parser: '/"label"\\s*:\\s*"(eligible|excluded|not_relevant)"/, first match' },
  criteria: { id: "criteria", name: "B: criteria-first prompt (fine-tune / PR #3)", system: SYSTEM_PROMPT, user: (p, t) => userPrompt(p, t), parse: verdictOf, parser: '/"verdict"\\s*:\\s*"(eligible|excluded|not_relevant)"/, first match' },
};

export interface CriterionOut { text?: string; kind?: string; status?: string; evidence?: string | null; question?: string | null }
/** Criterion list from the answer, for the evidence-faithfulness check. Best effort, never affects the score. */
export function criteriaOf(text: string | null | undefined): CriterionOut[] | null {
  if (!text) return null;
  const t = text.replace(/^[\s\S]*?<\/think>/, "").trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  for (const cand of [t, t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)]) {
    try {
      const j = JSON.parse(cand);
      if (Array.isArray(j?.criteria)) return j.criteria;
    } catch { /* try next */ }
  }
  return null;
}

// ---------- data ----------
const jsonl = <T>(f: string): T[] => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
export interface Pair { patientId: string; nctId: string; label: 0 | 1 | 2 }
export interface TestSet { pairs: Pair[]; patients: Map<string, string>; trials: Map<string, TrialRecord> }

export function loadTest(split: "trec2022" | "trec2021" = "trec2022"): TestSet {
  const pre = split === "trec2021" ? "calib_" : "";
  const dir = path.join(ROOT, "data");
  const patients = new Map(jsonl<{ id: string | number; text: string }>(path.join(dir, `${pre}patients.jsonl`)).map((r) => [String(r.id), r.text]));
  const pairs = jsonl<{ patient_id: string | number; nct_id: string; label: number }>(path.join(dir, `${pre}pairs.jsonl`))
    .map((r) => ({ patientId: String(r.patient_id), nctId: r.nct_id, label: r.label as 0 | 1 | 2 }));
  const trials = new Map<string, TrialRecord>();
  for (const p of pairs) if (!trials.has(p.nctId)) trials.set(p.nctId, JSON.parse(fs.readFileSync(path.join(dir, "trials", `${p.nctId}.json`), "utf8")));
  return { pairs, patients, trials };
}
