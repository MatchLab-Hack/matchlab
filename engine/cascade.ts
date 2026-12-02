import { z } from "zod";
import { chatJSON, isStubMode } from "./llm";
import { CRITERIA_FALLBACK, CRITERIA_FALLBACK_2, CRITERIA_MODEL, SCREEN_MODEL, SUPER_120B, SUPER_VL } from "./models";
import { pool } from "./pool";
import { scrubPII } from "./pii";
import { clip } from "./text";
import { formatExamples, selectExamples, type Example } from "./fewshot";
import { decide, type CriterionResult, type DecideParams, type Label } from "./ranking";
import { parseCriteria, tokens, trialToPrompt, type Trial } from "./trials";

export const screenSchema = z.object({ verdict: z.enum(["likely", "unlikely"]), reason: z.string() });
export const criteriaSchema = z.object({
  criteria: z.array(z.object({ id: z.number(), status: z.enum(["met", "violated", "unclear"]), evidence: z.string(), reason: z.string(), question: z.string() })),
});

export const SCREEN_SYSTEM = `You screen clinical trials for a patient. Decide if the patient plausibly has the condition the trial targets and could be a candidate. Reply ONLY with JSON: {"verdict":"likely"|"unlikely","reason":"<one short sentence>"}. Use "unlikely" when the trial targets a condition the patient does not have.`;

export const CRITERIA_SYSTEM = `You check a patient against each numbered eligibility criterion of a clinical trial.
Status values:
- "met": inclusion criterion satisfied by the patient; for an exclusion criterion, it does NOT apply to the patient.
- "violated": inclusion criterion failed by the patient; for an exclusion criterion, the patient HAS the excluded feature (red flag).
- "unclear": the patient text does not say enough.
"evidence": the exact sentence or phrase copied VERBATIM from the patient text that supports the status ("" if the text says nothing relevant). Never invent or paraphrase evidence.
"reason": one short sentence explaining the decision.
"question": only for "unclear": ONE short, specific question the study nurse can ask or check in the chart, written as a question (e.g. "Is the patient pregnant?", "What is the latest HbA1c value?"). Never copy the criterion text. Otherwise "".
Never guess: when the patient text does not say enough, answer "unclear".
Reply ONLY with JSON: {"criteria":[{"id":<number>,"status":"met"|"violated"|"unclear","evidence":"...","reason":"...","question":"..."}]} covering every id.`;

/**
 * Product criterion check (v2). The model only judges whether the criterion's STATEMENT is true of the patient ("holds");
 * code maps that to met / violated, so exclusion polarity can never be confused
 * (v1 asked for met/violated directly and Super 120B marked "Under 18 years of age" as violated for a 47-year-old).
 */
export const criteriaSchemaV2 = z.object({
  criteria: z.array(z.object({ id: z.number(), holds: z.enum(["yes", "no", "unclear"]), evidence: z.string(), reason: z.string(), question: z.string() })),
});
export const CRITERIA_SYSTEM_V2 = `You check a patient against each numbered eligibility criterion of a clinical trial.
For every criterion decide ONLY whether the statement of the criterion, read literally, is TRUE for this patient. Ignore whether it is an inclusion or exclusion criterion.
"holds": "yes" if the statement is true for the patient, "no" if it is false for the patient, "unclear" if the patient text does not say enough.
Example: the criterion "Under 18 years of age" for a 47-year-old patient is "no". The criterion "18 years of age or older" for the same patient is "yes".
"evidence": the exact sentence or phrase copied VERBATIM from the patient text that supports the decision ("" if the text says nothing relevant). Never invent or paraphrase evidence.
"reason": one short sentence explaining the decision, consistent with "holds".
"question": only for "unclear": ONE short, specific question the study nurse can ask or check in the chart, written as a question (e.g. "Is the patient pregnant?", "What is the latest HbA1c value?"). Never copy the criterion text. Otherwise "".
Never guess: when the patient text does not say enough, answer "unclear".
Reply ONLY with JSON: {"criteria":[{"id":<number>,"holds":"yes"|"no"|"unclear","evidence":"...","reason":"...","question":"..."}]} covering every id.`;

/** inclusion: true -> met, false -> violated; exclusion: true -> violated (it applies, red flag), false -> met. */
export function statusFromHolds(type: "inclusion" | "exclusion", holds: "yes" | "no" | "unclear"): "met" | "violated" | "unclear" {
  if (holds === "unclear") return "unclear";
  const truth = holds === "yes";
  return type === "inclusion" ? (truth ? "met" : "violated") : truth ? "violated" : "met";
}
const holdsFromStatus = (type: string, status: string): "yes" | "no" | "unclear" => (status === "unclear" ? "unclear" : (status === "met") === (type === "inclusion") ? "yes" : "no");

export interface TrialResult {
  nctId: string;
  title: string;
  conditions: string[];
  screen: { verdict: "likely" | "unlikely"; reason: string };
  criteria: CriterionResult[];
  label: Label;
  score: number;
  redFlags: CriterionResult[];
}

export interface CascadeResult {
  results: TrialResult[]; // ranked, best first; screened-out trials at the end
  stats: {
    candidates: number;
    survivors: number;
    costUsd: number;
    stage1CostUsd: number;
    stage2CostUsd: number;
    latencyMs: number; // wall clock
    inputTokens: number;
    outputTokens: number;
    errors: number;
    fewShotCostUsd: number;
    fewShotCases: number; // distinct labelled cases shown to the criterion check
  };
  stub: boolean;
  patient: string; // scrubbed text actually sent to models
  redactions: number;
  models: { screen: string; criteria: string; prefilter: boolean; used: string[]; fallbacksUsed: string[] };
}

function sentenceWith(patient: string, words: string[]): string {
  const s = patient.split(/(?<=[.!?])\s+/).find((x) => words.some((w) => x.toLowerCase().includes(w)));
  return s ? s.trim() : "";
}

export function stubScreen(patient: string, t: Trial) {
  const pt = new Set(tokens(patient));
  const hits = tokens(`${t.title} ${t.conditions.join(" ")}`).filter((w) => pt.has(w));
  return hits.length
    ? { verdict: "likely" as const, reason: `Trial condition overlaps the patient text (${[...new Set(hits)].slice(0, 3).join(", ")}).` }
    : { verdict: "unlikely" as const, reason: "No overlap between the trial condition and the patient text." };
}

export function stubCriteria(patient: string, items: { type: string; text: string }[]) {
  const pt = new Set(tokens(patient));
  return {
    criteria: items.map((c, i) => {
      const hits = [...new Set(tokens(c.text).filter((w) => pt.has(w)))];
      const quote = hits.length ? sentenceWith(patient, hits) : "";
      const ask = `Does the patient meet this: "${clip(c.text, 80)}"?`;
      if (c.type === "exclusion") {
        if (hits.length >= 3 && quote) return { id: i, status: "violated", evidence: quote, reason: "The patient note matches this exclusion.", question: "" };
        if (hits.length) return { id: i, status: "met", evidence: "", reason: "Exclusion does not appear to apply.", question: "" };
        return { id: i, status: "unclear", evidence: "", reason: "Not mentioned in the patient note.", question: ask };
      }
      if (hits.length && quote) return { id: i, status: "met", evidence: quote, reason: "The patient note supports this criterion.", question: "" };
      return { id: i, status: "unclear", evidence: "", reason: "Not mentioned in the patient note.", question: ask };
    }),
  };
}

export async function screenTrial(patient: string, t: Trial, model = SCREEN_MODEL) {
  const user = `PATIENT:\n${patient}\n\nTRIAL:\n${trialToPrompt(t, 2500)}`;
  return chatJSON([{ role: "system", content: SCREEN_SYSTEM }, { role: "user", content: user }], screenSchema, { model, maxTokens: 1500, timeoutMs: 45_000, thinking: false, stubJson: () => stubScreen(patient, t) });
}

export const MAX_CRITERIA = 24;

export async function checkCriteria(patient: string, t: Trial, model = CRITERIA_MODEL, examples: Example[] = []) {
  const items = parseCriteria(t.eligibilityCriteria).slice(0, MAX_CRITERIA);
  const list = items.map((c, i) => `${i}. [${c.type}] ${c.text.slice(0, 400)}`).join("\n");
  const shots = examples.length ? `SIMILAR LABELLED CASES (TREC CT 2021 expert judgments, use them to calibrate how strict to be; they are different patients):\n${formatExamples(examples)}\n\n` : "";
  const user = `${shots}PATIENT:\n${patient}\n\nTRIAL ${t.nctId}: ${t.title}\nCRITERIA:\n${list}`;
  const r = await chatJSON([{ role: "system", content: CRITERIA_SYSTEM_V2 }, { role: "user", content: user }], criteriaSchemaV2, { model, maxTokens: 12000, timeoutMs: 120_000, thinking: process.env.MATCHLAB_CRITERIA_THINKING === "on" ? undefined : false, fallbacks: model === SUPER_VL ? [SUPER_120B, CRITERIA_FALLBACK, CRITERIA_FALLBACK_2] : undefined, stubJson: () => { const st = stubCriteria(patient, items); return { criteria: st.criteria.map((c, i) => ({ id: c.id, holds: holdsFromStatus(items[i].type, c.status), evidence: c.evidence, reason: c.reason, question: c.question })) }; } });
  const byId = new Map(r.output.criteria.map((c) => [c.id, c]));
  const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
  const np = norm(patient);
  const criteria: CriterionResult[] = items.map((c, i) => {
    const m = byId.get(i);
    const evidence = m && m.evidence && np.includes(norm(m.evidence)) ? m.evidence.trim() : ""; // reject non-verbatim evidence
    const status = m ? statusFromHolds(c.type, m.holds) : "unclear";
    return { type: c.type, text: c.text, status, reason: m?.reason || "No answer from model.", evidence, question: status === "unclear" ? m?.question?.trim() || `Does the patient meet this: "${clip(c.text, 80)}"?` : "" };
  });
  return { ...r, criteria, model: r.model, fallbackUsed: r.fallbackUsed };
}

export interface CascadeOptions {
  maxSurvivors?: number;
  concurrency?: number;
  screenModel?: string;
  criteriaModel?: string;
  params?: DecideParams;
  /** Dynamic few-shot from similar labelled TREC CT 2021 cases (default off here, on in matchPatient). */
  fewShot?: boolean;
  fewShotK?: number;
  /** Run the Lightning pre-filter (default true; the demo path skips it, see matchPatient). */
  prefilter?: boolean;
}

export async function runCascade(rawPatient: string, trials: Trial[], opts: CascadeOptions = {}): Promise<CascadeResult> {
  const scrubbed = scrubPII(rawPatient);
  const patient = scrubbed.text;
  const screenModel = opts.screenModel ?? SCREEN_MODEL;
  const criteriaModel = opts.criteriaModel ?? CRITERIA_MODEL;
  const conc = opts.concurrency ?? 8;
  const t0 = performance.now();
  let errors = 0;
  let c1 = 0, c2 = 0, tin = 0, tout = 0;
  const used = new Set<string>();
  const fallbacksUsed = new Set<string>();
  const note = (r: { model: string; fallbackUsed?: boolean }) => { used.add(r.model); if (r.fallbackUsed) fallbacksUsed.add(r.model); };

  const usePrefilter = opts.prefilter !== false;
  const screened = !usePrefilter
    ? trials.map((t) => ({ t, screen: { verdict: "likely" as const, reason: "" } }))
    :   await pool(trials, conc, async (t) => {
    try {
      const r = await screenTrial(patient, t, screenModel);
      note(r); c1 += r.costUsd; tin += r.usage.inputTokens; tout += r.usage.outputTokens;
      return { t, screen: r.output };
    } catch (e) {
      errors++;
      return { t, screen: { verdict: "unlikely" as const, reason: `Screening failed: ${e instanceof Error ? e.message : e}` } };
    }
  });

  const likely = screened.filter((s) => s.screen.verdict === "likely").slice(0, opts.maxSurvivors ?? 8);
  let fsCost = 0, fsCases = 0;
  let shots = new Map<string, Example[]>();
  if (opts.fewShot && likely.length) {
    try {
      const sel = await selectExamples(patient, likely.map((x) => x.t), opts.fewShotK ?? 3);
      shots = sel.byTrial; fsCost = sel.costUsd; fsCases = sel.distinct;
    } catch { /* few-shot is best effort */ }
  }
  const checked = await pool(likely, conc, async (s) => {
    try {
      const r = await checkCriteria(patient, s.t, criteriaModel, shots.get(s.t.nctId) ?? []);
      note(r); c2 += r.costUsd; tin += r.usage.inputTokens; tout += r.usage.outputTokens;
      return { ...s, criteria: r.criteria };
    } catch (e) {
      errors++;
      return { ...s, criteria: null as CriterionResult[] | null };
    }
  });
  const byNct = new Map(checked.filter((c) => c.criteria).map((c) => [c.t.nctId, c.criteria as CriterionResult[]]));

  const results: TrialResult[] = screened.map((s) => {
    const criteria = byNct.get(s.t.nctId) ?? [];
    const d = decide(s.screen.verdict === "likely" && byNct.has(s.t.nctId), criteria, opts.params);
    return { nctId: s.t.nctId, title: s.t.title, conditions: s.t.conditions, screen: s.screen, criteria, label: d.label, score: d.score, redFlags: d.redFlags };
  });
  results.sort((a, b) => b.score - a.score || a.nctId.localeCompare(b.nctId));

  return {
    results,
    stats: { candidates: trials.length, survivors: likely.length, costUsd: c1 + c2 + fsCost, stage1CostUsd: c1, stage2CostUsd: c2, latencyMs: Math.round(performance.now() - t0), inputTokens: tin, outputTokens: tout, errors, fewShotCostUsd: fsCost, fewShotCases: fsCases },
    patient,
    redactions: scrubbed.redactions,
    stub: (usePrefilter && isStubMode(screenModel)) || isStubMode(criteriaModel),
    models: { screen: screenModel, criteria: criteriaModel, used: [...used], fallbacksUsed: [...fallbacksUsed], prefilter: usePrefilter },
  };
}
