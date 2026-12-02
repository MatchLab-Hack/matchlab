/**
 * The orchestrator's tools. Each executor works on one run's state, records itself in the trace and
 * returns a compact JSON summary for the orchestrator model. The same building blocks are exported as
 * standalone functions (rerunSpecialist, recheckCriteria) for the agent chat and Ask MatchLab.
 */
import { conflict, type MatchCriterion, type Verdict } from "../index";
import { checkCriteria } from "../cascade";
import { candidatesForText } from "../cases";
import { chat, type Message } from "../llm";
import { CRITERIA_MODEL, EMBED_MODEL, SUPER_120B, SUPER_VL } from "../models";
import { pool } from "../pool";
import { decide } from "../ranking";
import { getTrial, type Trial } from "../trials";
import { directVerdict, VERDICT_MODEL } from "../verdict";
import { conflicts, deepCheckOrder, nurseQuestion, passesTriage, specialistView } from "./reconcile";
import { runSpecialist, specialistModelId } from "./specialist";
import type { AgentRole, CombineConfig, SpecialistKind, SpecialistVerdict, StepName, TraceStep } from "./types";

export const VERDICT_OF = ["not_relevant", "excluded", "eligible"] as const satisfies readonly Verdict[];

export interface DeepResult {
  criteria: MatchCriterion[];
  verdict: Verdict;
  score: number;
  redFlags: number;
  costUsd: number;
  /** Criterion-check model (and the direct-verdict model in hybrid mode, see `verdictModel`). */
  model: string;
  verdictModel?: string;
  /** Hybrid mode: the direct verdict's one-line reason, and whether the criterion breakdown supports it. */
  verdictReason?: string;
  check?: "agree" | "disagree";
  fallbackUsed: boolean;
  error?: string;
}

/** Same switch as matchPatient (engine/index.ts): hybrid unless MATCHLAB_VERDICT_MODE=pipeline. */
export const verdictMode = (): "pipeline" | "hybrid" => (process.env.MATCHLAB_VERDICT_MODE === "pipeline" ? "pipeline" : "hybrid");

export interface DocumentReader {
  (images: string[]): Promise<{ summary: string; costUsd: number; model: string }>;
}

export interface RunState {
  t0: number;
  cfg: CombineConfig;
  patient: string; // PII-scrubbed text every model sees
  images: string[];
  trials: Map<string, Trial>;
  order: string[]; // retrieval order
  retrievalSource: "cache" | "live";
  embedCostUsd: number;
  embedded: boolean;
  triage: Map<string, SpecialistVerdict>;
  judge: Map<string, SpecialistVerdict>;
  deep: Map<string, DeepResult>;
  questions: Map<string, string>;
  trace: TraceStep[];
  used: Set<string>;
  fallbacks: Set<string>;
  errors: number;
  onStep?: (s: TraceStep) => void;
  readDocument?: DocumentReader;
  scrub: (s: string) => { text: string; redactions: number };
  redactions: number;
}

// ---- trace helpers ----
let seq = 0;
export function now(s: RunState) {
  return Math.round(performance.now() - s.t0);
}
export function startStep(s: RunState, p: { step: StepName; agent: AgentRole; model: string; summary: string; parentId?: string; nctId?: string; title?: string; mode?: TraceStep["mode"] }): TraceStep {
  const st: TraceStep = { id: `${p.step}-${++seq}`, costUsd: 0, status: "running", startedMs: now(s), ...p };
  s.trace.push(st);
  s.onStep?.({ ...st });
  return st;
}
export function endStep(s: RunState, st: TraceStep, patch: Partial<TraceStep>) {
  Object.assign(st, { endedMs: now(s), status: "done" }, patch);
  s.onStep?.({ ...st });
}

const valid = (s: RunState, ids: unknown): string[] => (Array.isArray(ids) ? [...new Set(ids.map(String).filter((id) => s.trials.has(id)))] : []);
export const viewOf = (s: RunState, id: string) => specialistView(s.triage.get(id), s.judge.get(id));

// ---- read_document ----
export const READ_PROMPT = `Read these clinical document images (doctor's letter, lab report or medication plan). Write a pseudonymized English patient summary for clinical trial screening: age, sex, diagnoses with stage, relevant history, current medications, key lab values, performance status. Leave out names, dates of birth, addresses and IDs. Only state what the documents say. Reply with the summary text only.`;

/** Thin Super VL reader; pass engine/document.ts readDocument as deps.readDocument once the intake branch lands. */
export const superVlReader: DocumentReader = async (images) => {
  const content = [{ type: "text", text: READ_PROMPT }, ...images.map((url) => ({ type: "image_url", image_url: { url } }))];
  const r = await chat([{ role: "user", content } as Message], { model: SUPER_VL, maxTokens: 1500, timeoutMs: 90_000, thinking: false });
  return { summary: r.output.trim(), costUsd: r.costUsd, model: r.model };
};

export async function toolReadDocument(s: RunState) {
  if (!s.images.length) return { error: "No document was uploaded; the patient summary is already available." };
  const st = startStep(s, { step: "read_document", agent: "reader", model: SUPER_VL, summary: `Reading ${s.images.length} document page(s)` });
  try {
    const r = await (s.readDocument ?? superVlReader)(s.images);
    const sc = s.scrub(r.summary);
    s.patient = sc.text;
    s.redactions += sc.redactions;
    s.used.add(r.model);
    endStep(s, st, { costUsd: r.costUsd, model: r.model, summary: `Read ${s.images.length} page(s) into a ${sc.text.split(/\s+/).length}-word summary` });
    return { summary: s.patient };
  } catch (e) {
    s.errors++;
    endStep(s, st, { status: "error", summary: `Document reading failed: ${e instanceof Error ? e.message : e}` });
    return { error: "Document reading failed." };
  }
}

// ---- search_trials ----
export async function toolSearchTrials(s: RunState, args: { k?: unknown }) {
  const k = Math.max(3, Math.min(12, Math.round(Number(args.k) || s.cfg.searchK)));
  const st = startStep(s, { step: "search_trials", agent: "retrieval", model: EMBED_MODEL, summary: `Retrieving ${k} candidate trials` });
  const cand = await candidatesForText(s.patient, k);
  for (const t of cand.trials) if (!s.trials.has(t.nctId)) { s.trials.set(t.nctId, t); s.order.push(t.nctId); }
  s.retrievalSource = cand.source;
  s.embedCostUsd += cand.embedCostUsd;
  s.embedded ||= cand.embedded;
  if (cand.embedded) s.used.add(EMBED_MODEL);
  endStep(s, st, { costUsd: cand.embedCostUsd, summary: `${cand.trials.length} candidate trials (${cand.source === "cache" ? "cached ClinicalTrials.gov records" : "live ClinicalTrials.gov"})`, ...(cand.trials.length ? {} : { status: "error" }) });
  return { trials: cand.trials.map((t) => ({ nct_id: t.nctId, title: t.title, conditions: t.conditions.slice(0, 3) })) };
}

// ---- fan-out: one specialist subagent per trial, in parallel ----
const FANOUT: Record<SpecialistKind, { step: StepName; label: string }> = {
  triage: { step: "screen_trial", label: "triage" },
  judge: { step: "judge_trial", label: "eligibility judge" },
};

export async function fanOut(s: RunState, kind: SpecialistKind, ids: string[]) {
  const store = kind === "triage" ? s.triage : s.judge;
  const model = specialistModelId(kind);
  const { step, label } = FANOUT[kind];
  const parent = startStep(s, { step, agent: "orchestrator", model, summary: `Fan-out: ${ids.length} ${label} subagents in parallel` });
  // Every child shows as running right away; the pool bounds how many calls are in flight.
  const kids = new Map(ids.map((id) => [id, startStep(s, { step, agent: kind, model, summary: kind === "triage" ? "Is this trial relevant?" : "Eligible or excluded?", parentId: parent.id, nctId: id, title: s.trials.get(id)!.title })]));
  await pool(ids, s.cfg.concurrency, async (id) => {
    const v = await runSpecialist(kind, s.patient, s.trials.get(id)!);
    store.set(id, v);
    s.used.add(v.model);
    if (v.error) s.errors++;
    endStep(s, kids.get(id)!, { model: v.model, costUsd: v.costUsd, verdict: v.verdict, confidence: v.confidence, summary: v.reason, status: v.confidence === 0 ? "error" : "done" });
  });
  const cost = ids.reduce((a, id) => a + (store.get(id)?.costUsd ?? 0), 0);
  return { parent, cost };
}

/** screen_trial: triage subagents (specialist A) on the candidates: relevant or not. */
export async function toolScreenTrial(s: RunState, args: { nct_ids?: unknown }) {
  let ids = valid(s, args.nct_ids);
  if (!ids.length) ids = s.order;
  ids = ids.filter((id) => !s.triage.has(id));
  if (!ids.length) return { error: "All candidates are already triaged." };
  const { parent, cost } = await fanOut(s, "triage", ids);
  const kept = ids.filter((id) => passesTriage(s.triage.get(id), s.cfg));
  endStep(s, parent, { costUsd: cost, summary: `${ids.length} triage subagents: ${kept.length} relevant, ${ids.length - kept.length} not relevant` });
  return {
    triage: ids.map((id) => ({ nct_id: id, relevant: s.triage.get(id)!.verdict !== "not_relevant", confidence: Number(s.triage.get(id)!.confidence.toFixed(2)) })),
    relevant: kept,
    next: s.cfg.judge ? "judge_trial on the relevant trials" : "deep_check on recommended_deep_check",
    recommended_deep_check: recommendedDeep(s),
  };
}

/** Trials the judge covers: triaged and kept. */
export const relevantTrials = (s: RunState) => s.order.filter((id) => s.triage.has(id) && passesTriage(s.triage.get(id), s.cfg));

/** judge_trial: eligibility-judge subagents (specialist B) on the relevant trials: eligible or excluded. */
export async function toolJudgeTrial(s: RunState, args: { nct_ids?: unknown }) {
  const rel = relevantTrials(s);
  let ids = valid(s, args.nct_ids).filter((id) => rel.includes(id));
  if (!ids.length) ids = rel;
  ids = ids.filter((id) => !s.judge.has(id));
  if (!ids.length) return { error: "No relevant trial left to judge." };
  const { parent, cost } = await fanOut(s, "judge", ids);
  const elig = ids.filter((id) => s.judge.get(id)!.verdict === "eligible").length;
  endStep(s, parent, { costUsd: cost, summary: `${ids.length} judge subagents: ${elig} eligible, ${ids.length - elig} excluded` });
  return {
    judgements: ids.map((id) => ({ nct_id: id, verdict: s.judge.get(id)!.verdict, confidence: Number(s.judge.get(id)!.confidence.toFixed(2)) })),
    recommended_deep_check: recommendedDeep(s),
  };
}

/** Trials the deep check should cover: kept by triage, most promising first, at most maxDeep. */
export function recommendedDeep(s: RunState): string[] {
  return relevantTrials(s)
    .sort((a, b) => deepCheckOrder(viewOf(s, b)) - deepCheckOrder(viewOf(s, a)) || s.order.indexOf(a) - s.order.indexOf(b))
    .slice(0, s.cfg.maxDeep);
}

// ---- deep_check: Nemotron criterion by criterion with the evidence sentence ----
/**
 * Nemotron on one trial, exactly as the product pipeline does it (matchPatient):
 * hybrid (default) = direct Super 120B verdict decides the class + criterion breakdown explains it and orders the score;
 * pipeline = the criterion breakdown decides via decide().
 */
export async function deepCheckTrial(patient: string, t: Trial, model?: string): Promise<DeepResult> {
  const hybrid = verdictMode() === "hybrid";
  const critModel = model ?? (hybrid ? SUPER_120B : CRITERIA_MODEL);
  const [cr, v] = await Promise.all([
    checkCriteria(patient, t, critModel).catch((e: unknown) => (e instanceof Error ? e : new Error(String(e)))),
    hybrid ? directVerdict(patient, t).catch(() => null) : Promise.resolve(null),
  ]);
  const crOk = cr instanceof Error ? null : cr;
  if (!crOk && !v) return { criteria: [], verdict: "not_relevant", score: 0, redFlags: 0, costUsd: 0, model: critModel, fallbackUsed: false, error: cr instanceof Error ? cr.message : "verdict failed" };
  const d = decide(true, crOk?.criteria ?? []);
  const criteria: MatchCriterion[] = (crOk?.criteria ?? []).map((c) => ({ text: c.text, kind: c.type, status: c.status, evidence: c.evidence || undefined, question: c.question || undefined, reason: c.reason }));
  const label = v ? v.label : d.label;
  // Hybrid ranking (as in matchPatient): the verdict decides the class, the criterion score orders within it.
  const score = v ? (label === 2 ? 0.4 + 0.6 * Math.max(0.2, d.score) : label === 1 ? 0.3 * Math.max(0.2, d.score) : 0) : d.score;
  return {
    criteria,
    verdict: VERDICT_OF[label],
    score: Math.max(0, Math.min(1, score)),
    redFlags: d.redFlags.length,
    costUsd: (crOk?.costUsd ?? 0) + (v?.costUsd ?? 0),
    model: crOk?.model ?? critModel,
    ...(v ? { verdictModel: v.model, verdictReason: v.reason, check: conflict(v.label, { criteria, redFlags: d.redFlags }) ? ("disagree" as const) : ("agree" as const) } : {}),
    fallbackUsed: !!crOk?.fallbackUsed || !!v?.fallbackUsed,
  };
}

/** Model label for the Nemotron check step in the trace. */
export const deepCheckModel = () => (verdictMode() === "hybrid" ? VERDICT_MODEL : CRITERIA_MODEL);

export async function toolDeepCheck(s: RunState, args: { nct_ids?: unknown }) {
  let ids = valid(s, args.nct_ids).filter((id) => !s.deep.has(id));
  if (!ids.length) ids = recommendedDeep(s).filter((id) => !s.deep.has(id));
  ids = ids.slice(0, Math.max(0, s.cfg.maxDeep - s.deep.size));
  if (!ids.length) return { error: "Nothing to deep-check (all recommended trials are done or the limit is reached)." };
  const model = deepCheckModel();
  const parent = startStep(s, { step: "deep_check", agent: "nemotron", model, summary: `Nemotron checks ${ids.length} trial(s) criterion by criterion` });
  const kids = new Map(ids.map((id) => [id, startStep(s, { step: "deep_check", agent: "nemotron", model, summary: "Checking every criterion", parentId: parent.id, nctId: id, title: s.trials.get(id)!.title })]));
  await pool(ids, s.cfg.concurrency, async (id) => {
    const r = await deepCheckTrial(s.patient, s.trials.get(id)!);
    s.deep.set(id, r);
    if (r.error) s.errors++;
    else { s.used.add(r.model); if (r.verdictModel) s.used.add(r.verdictModel); if (r.fallbackUsed) s.fallbacks.add(r.model); }
    const n = { met: 0, violated: 0, unclear: 0 };
    r.criteria.forEach((c) => n[c.status]++);
    const breakdown = r.criteria.length ? `${n.met} met, ${n.violated} violated, ${n.unclear} unclear` : "criterion breakdown unavailable";
    endStep(s, kids.get(id)!, r.error ? { status: "error", summary: `Criterion check failed: ${r.error}` } : { model: r.verdictModel ?? r.model, costUsd: r.costUsd, verdict: r.verdict, summary: r.verdictReason ? `${r.verdictReason} (${breakdown})` : breakdown });
  });
  const cost = ids.reduce((a, id) => a + (s.deep.get(id)?.costUsd ?? 0), 0);
  const disagree = disagreements(s);
  // advisory mode runs the specialists concurrently: only compare once their answers are in
  const specDone = ids.every((id) => s.triage.has(id) && (!s.cfg.judge || s.judge.has(id)));
  endStep(s, parent, { costUsd: cost, summary: `${ids.length} trial(s) checked${!specDone ? "" : disagree.length ? `, ${disagree.length} disagreement(s) with the specialists` : ", specialists and Nemotron agree"}` });
  return {
    results: ids.map((id) => ({ nct_id: id, nemotron: s.deep.get(id)!.verdict, specialists: viewOf(s, id)?.verdict ?? null, criteria: s.deep.get(id)!.criteria.length, red_flags: s.deep.get(id)!.redFlags })),
    disagreements: disagree,
  };
}

/** Deep-checked trials where the specialists and Nemotron disagree on eligibility. */
export function disagreements(s: RunState): string[] {
  return [...s.deep.keys()].filter((id) => {
    const v = viewOf(s, id), d = s.deep.get(id)!;
    return !d.error && !!v && conflicts(v.verdict, d.verdict);
  });
}

// ---- ask_nurse: follow-up question where specialists and Nemotron disagree ----
export async function toolAskNurse(s: RunState, args: { nct_ids?: unknown }) {
  const dis = disagreements(s);
  let ids = valid(s, args.nct_ids).filter((id) => dis.includes(id));
  if (!ids.length) ids = dis;
  ids = ids.filter((id) => !s.questions.has(id));
  if (!ids.length) return { questions: [] };
  for (const id of ids) {
    const st = startStep(s, { step: "ask_nurse", agent: "nurse", model: s.deep.get(id)!.model, summary: "Writing a follow-up question", nctId: id, title: s.trials.get(id)!.title });
    const q = nurseQuestion(viewOf(s, id)!.verdict, s.deep.get(id)!.verdict, s.deep.get(id)!.criteria);
    s.questions.set(id, q);
    endStep(s, st, { status: "unclear", summary: q, verdict: s.deep.get(id)!.verdict });
  }
  return { questions: ids.map((id) => ({ nct_id: id, status: "unclear, please check", question: s.questions.get(id) })) };
}

// ---- standalone tools for the agent chat and Ask MatchLab ----
/** Run one specialist subagent again on one trial ("second opinion"). */
export async function rerunSpecialist(patient: string, nctId: string, kind: SpecialistKind = "judge"): Promise<SpecialistVerdict & { nctId: string }> {
  const t = await getTrial(nctId);
  if (!t) throw new Error(`Unknown trial ${nctId}`);
  return { nctId, ...(await runSpecialist(kind, patient, t)) };
}

/** Nemotron criterion check of one trial again (e.g. after the nurse added a fact to the note). */
export async function recheckCriteria(patient: string, nctId: string): Promise<DeepResult & { nctId: string; title: string }> {
  const t = await getTrial(nctId);
  if (!t) throw new Error(`Unknown trial ${nctId}`);
  return { nctId, title: t.title, ...(await deepCheckTrial(patient, t)) };
}

// ---- OpenAI function-calling schemas ----
const ids = { type: "array", items: { type: "string" }, description: "NCT ids from search_trials; empty = the default set" };
export const TOOL_SCHEMAS = [
  { type: "function", function: { name: "read_document", description: "Read the uploaded document images (doctor's letter, lab report, medication plan) into the pseudonymized patient summary. Only when documents were uploaded.", parameters: { type: "object", properties: {}, required: [] } } },
  { type: "function", function: { name: "search_trials", description: "Retrieve candidate clinical trials for the patient (Qwen3-Embedding-8B over cached ClinicalTrials.gov records).", parameters: { type: "object", properties: { k: { type: "integer", description: "How many candidates, 3-12 (default 10)" } }, required: [] } } },
  { type: "function", function: { name: "screen_trial", description: "Fan-out: one TRIAGE specialist subagent per trial in parallel (fine-tuned, fast): relevant or not relevant, with confidence. Use it on all candidates.", parameters: { type: "object", properties: { nct_ids: ids }, required: [] } } },
  { type: "function", function: { name: "judge_trial", description: "Fan-out: one ELIGIBILITY JUDGE specialist subagent per relevant trial in parallel (fine-tuned): eligible or excluded, with confidence. Use it on the relevant trials from screen_trial.", parameters: { type: "object", properties: { nct_ids: ids }, required: [] } } },
  { type: "function", function: { name: "deep_check", description: "Nemotron checks every inclusion and exclusion criterion of the given trials with the quoted evidence sentence. Use it on recommended_deep_check (at most 6 trials).", parameters: { type: "object", properties: { nct_ids: ids }, required: [] } } },
  { type: "function", function: { name: "ask_nurse", description: "For trials where the specialists and Nemotron disagree: mark them 'unclear, please check' and write one follow-up question for the study nurse.", parameters: { type: "object", properties: { nct_ids: ids }, required: [] } } },
] as const;

export type ToolName = (typeof TOOL_SCHEMAS)[number]["function"]["name"];

export async function runTool(s: RunState, name: string, args: Record<string, unknown>): Promise<unknown> {
  if (name === "read_document") return toolReadDocument(s);
  if (name === "search_trials") return toolSearchTrials(s, args);
  if (name === "screen_trial") return s.order.length ? toolScreenTrial(s, args) : { error: "Call search_trials first." };
  if (name === "judge_trial") return !s.cfg.judge ? { error: "The judge stage is off; continue with deep_check." } : s.triage.size ? toolJudgeTrial(s, args) : { error: "Call screen_trial first." };
  if (name === "deep_check") return s.triage.size ? toolDeepCheck(s, args) : { error: "Call screen_trial first." };
  if (name === "ask_nurse") return toolAskNurse(s, args);
  return { error: `Unknown tool ${name}` };
}
