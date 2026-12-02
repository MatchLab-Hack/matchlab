/**
 * Nemotron 3.5 Super VL pipeline: the core reasoning step of MatchLab. No weights are changed.
 * One patient x one trial:
 *   1. retrieval few-shot: k labelled TREC CT 2021 cases (other patients, balanced per label, BM25) from data/supervl_pool.json
 *   2. criterion decomposition: Super VL states relevance, then met / violated / unclear per criterion with verbatim evidence
 *   3. deterministic verdict: not relevant -> 0; any violated criterion -> 1 (excluded); else 2 (eligible)
 *   4. self-consistency: n sampled votes, vote shares + per-class bias offsets fitted on the balanced 2021 calibration split
 * Everything tunable lives in engine/supervl.json, frozen from the 2021 search (eval/supervl/run.ts); 2022 is test only.
 */
import { z } from "zod";
import { chatJSON } from "./llm";
import { SUPER_VL_MODEL } from "./models";
import { pool } from "./pool";
import { clip } from "./text";
import { bundle, parseCriteria, tokens, type Trial } from "./trials";
import frozen from "./supervl.json";

export type Label = 0 | 1 | 2;
export type Prompt = "decomp" | "direct";
/** Settings for one group of votes (one prompt). */
export interface VoteCfg {
  model: string;
  prompt: Prompt;
  fewShotK: number; // 0, 3 or 6 (balanced per label)
  votes: number;
  temperature: number; // used when votes > 1
  minViolated: number; // violated criteria needed for "excluded" (decomp)
  thinking: boolean; // Super VL reasoning trace on/off (chat_template_kwargs.enable_thinking)
  fallback?: boolean; // false in evals: Super VL only, never a fallback model
}
export interface Member { prompt: Prompt; fewShotK: number; votes: number; thinking: boolean; weight: number }
/** Self-consistency over one or more members; every member's vote shares are weighted, summed, then bias is added. */
export interface SuperVLConfig {
  model: string;
  members: Member[];
  temperature: number;
  bias: [number, number, number]; // added to vote shares of (not_relevant, excluded, eligible)
  minViolated: number;
}
export const SUPERVL_CONFIG: SuperVLConfig = (frozen as unknown as { config: SuperVLConfig }).config;
export const memberCfg = (c: SuperVLConfig, m: Member): VoteCfg => ({ model: c.model, prompt: m.prompt, fewShotK: m.fewShotK, votes: m.votes, temperature: c.temperature, minViolated: c.minViolated, thinking: m.thinking });

// ---------- retrieval few-shot pool (TREC CT 2021, calibration patients and 2022 test trials removed) ----------
interface PoolCase { patient: string; nct: string; label: Label }
interface PoolFile { patients: Record<string, string>; trials: Record<string, { title: string; conditions: string; criteria: string }>; cases: PoolCase[] }
let index: { file: PoolFile; docs: string[][]; df: Map<string, number>; avgdl: number } | null = null;
function poolIndex() {
  if (index) return index;
  const file = ((bundle as unknown as { supervlPool?: PoolFile }).supervlPool ?? { patients: {}, trials: {}, cases: [] }) as PoolFile;
  const docs = file.cases.map((c) => { const t = file.trials[c.nct]; return tokens(`${t.title} ${t.conditions} ${t.conditions} ${file.patients[c.patient].slice(0, 400)}`); });
  const df = new Map<string, number>();
  for (const d of docs) for (const w of new Set(d)) df.set(w, (df.get(w) ?? 0) + 1);
  index = { file, docs, df, avgdl: docs.reduce((a, d) => a + d.length, 0) / Math.max(1, docs.length) };
  return index;
}

export interface Shot { label: Label; patient: string; trial: string }
/** Top-k similar labelled cases, balanced: k/3 per label, best BM25 first. Deterministic, no network. */
export function retrieveShots(patient: string, t: Trial, k: number): Shot[] {
  if (k <= 0) return [];
  const ix = poolIndex();
  if (!ix.docs.length) return [];
  const q = new Set(tokens(`${t.title} ${t.conditions.join(" ")} ${t.conditions.join(" ")} ${patient}`));
  const N = ix.docs.length;
  const score = (d: string[]) => {
    const tf = new Map<string, number>();
    for (const w of d) tf.set(w, (tf.get(w) ?? 0) + 1);
    let s = 0;
    for (const w of q) { const f = tf.get(w); if (!f) continue; const n = ix.df.get(w) ?? 0; s += Math.log(1 + (N - n + 0.5) / (n + 0.5)) * (f * 2.5) / (f + 1.5 * (0.25 + 0.75 * d.length / ix.avgdl)); }
    return s;
  };
  const ranked = ix.file.cases.map((c, i) => ({ c, s: score(ix.docs[i]) })).sort((a, b) => b.s - a.s || a.c.nct.localeCompare(b.c.nct));
  const per = Math.ceil(k / 3);
  const picked: PoolCase[][] = [[], [], []];
  for (const r of ranked) if (picked[r.c.label].length < per) picked[r.c.label].push(r.c);
  const out: PoolCase[] = [];
  for (let i = 0; i < per; i++) for (const l of [2, 1, 0]) if (picked[l][i] && out.length < k) out.push(picked[l][i]);
  return out.map((c) => { const tr = ix.file.trials[c.nct]; return { label: c.label, patient: clip(ix.file.patients[c.patient], 500), trial: `${tr.title}. Conditions: ${tr.conditions}.\n${tr.criteria}` }; });
}

// ---------- prompts ----------
const LABEL_DESC = ["not relevant", "excluded", "eligible"];
export const DECOMP_SYSTEM = `You are a clinical research coordinator screening ONE patient for ONE clinical trial, judged like TREC Clinical Trials experts.
Step 1, relevance: does the patient have the condition, or belong to the population, that this trial studies, so a coordinator would consider referring them at all? Answer "no" when the trial targets a different disease or problem, a different population (for example healthy volunteers, the other sex, children vs adults), or the patient's problem is only loosely related.
Step 2, criteria: give every numbered criterion a status.
- "met": an inclusion criterion the patient satisfies; or an exclusion criterion that does NOT apply to the patient.
- "violated": an inclusion criterion the patient clearly fails (age, sex, diagnosis, stage, required history); or an exclusion criterion the patient clearly HAS.
- "unclear": the note does not say enough. A patient note is a short summary, not a full chart: if an exclusion concerns something the note never mentions and nothing in it suggests it, use "met".
"evidence": the exact phrase copied verbatim from the patient note ("" if none). Never invent or paraphrase evidence.
Reply ONLY with JSON: {"relevant":"yes"|"no","relevance_reason":"<one sentence>","criteria":[{"id":<number>,"status":"met"|"violated"|"unclear","evidence":"..."}]} covering every id.`;
export const DIRECT_SYSTEM = `You are a clinical trial recruiter. Given a patient note and a clinical trial (with eligibility criteria), classify the pair:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": the trial is relevant to the patient's condition, but the patient meets an exclusion criterion or fails an inclusion criterion.
- "not_relevant": the trial targets a condition or population the patient does not belong to.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;

export const decompSchema = z.object({
  relevant: z.enum(["yes", "no"]),
  relevance_reason: z.string(),
  criteria: z.array(z.object({ id: z.number(), status: z.enum(["met", "violated", "unclear"]), evidence: z.string() })),
});
const directSchema = z.object({ label: z.enum(["not_relevant", "excluded", "eligible"]), reason: z.string() });

export const MAX_ITEMS = 24;
export function criteriaItems(t: Trial) {
  const items = parseCriteria(t.eligibilityCriteria).slice(0, MAX_ITEMS);
  const demo = [t.minAge && t.minAge !== "N/A" ? `age >= ${t.minAge}` : "", t.maxAge && t.maxAge !== "N/A" ? `age <= ${t.maxAge}` : "", t.sex && !/^all$/i.test(t.sex) ? `sex: ${t.sex}` : ""].filter(Boolean);
  return demo.length ? [{ type: "inclusion" as const, text: `Demographics: ${demo.join(", ")}` }, ...items] : items;
}

function shotBlock(shots: Shot[], prompt: Prompt): string {
  if (!shots.length) return "";
  const how = prompt === "decomp" ? "not relevant = relevant \"no\"; excluded = relevant \"yes\" but a criterion is violated; eligible = relevant \"yes\" and nothing violated" : "labels as defined above";
  return `LABELLED EXAMPLES: TREC CT 2021 expert judgments for OTHER patients and trials (${how}). Use them only to calibrate how strictly experts judge relevance and exclusion.\n${shots.map((s, i) => `EXAMPLE ${i + 1}, expert label: ${LABEL_DESC[s.label]}\nPatient: ${s.patient}\nTrial: ${s.trial}`).join("\n\n")}\n\n`;
}

export function buildMessages(prompt: Prompt, patient: string, t: Trial, shots: Shot[]) {
  const head = `TRIAL ${t.nctId}: ${t.title}\nConditions: ${t.conditions.join(", ")}\nSummary: ${clip(t.summary, 600)}`;
  if (prompt === "direct") {
    const user = `${shotBlock(shots, prompt)}PATIENT:\n${patient}\n\n${head}\nSex: ${t.sex ?? "ALL"}; Age: ${t.minAge ?? "?"} - ${t.maxAge ?? "?"}\nCriteria:\n${t.eligibilityCriteria.slice(0, 5000)}`;
    return [{ role: "system" as const, content: DIRECT_SYSTEM }, { role: "user" as const, content: user }];
  }
  const list = criteriaItems(t).map((c, i) => `${i}. [${c.type}] ${c.text.slice(0, 400)}`).join("\n");
  const user = `${shotBlock(shots, prompt)}PATIENT:\n${patient}\n\n${head}\nCRITERIA:\n${list}`;
  return [{ role: "system" as const, content: DECOMP_SYSTEM }, { role: "user" as const, content: user }];
}

// ---------- one vote ----------
export interface CritVote { type: "inclusion" | "exclusion"; text: string; status: "met" | "violated" | "unclear"; evidence: string }
export interface Vote { label: Label; relevant?: boolean; relevanceReason?: string; criteria?: CritVote[]; costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; model: string; fallbackUsed: boolean; stub: boolean }

/** Deterministic aggregation of criterion statuses into a TREC label. */
export function verdictOf(relevant: boolean, criteria: { status: string }[], minViolated = 1): Label {
  if (!relevant) return 0;
  return criteria.filter((c) => c.status === "violated").length >= minViolated ? 1 : 2;
}

const norm = (x: string) => x.toLowerCase().replace(/\s+/g, " ").trim();
export async function voteOnce(patient: string, t: Trial, cfg: VoteCfg, shots: Shot[], seed: number): Promise<Vote> {
  const temperature = cfg.votes > 1 ? cfg.temperature : 0;
  const msgs = buildMessages(cfg.prompt, patient, t, shots);
  const base = { model: cfg.model, temperature, seed, maxTokens: 16000, timeoutMs: 180_000, thinking: cfg.thinking, fallback: cfg.fallback }; // cache key includes the seed, so repeated requests reuse votes
  if (cfg.prompt === "direct") {
    const r = await chatJSON(msgs, directSchema, { ...base, stubJson: () => ({ label: "excluded", reason: "stub" }) });
    const label = (["not_relevant", "excluded", "eligible"] as const).indexOf(r.output.label) as Label;
    return { label, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, model: r.model, fallbackUsed: !!r.fallbackUsed, stub: r.stub };
  }
  const items = criteriaItems(t);
  const r = await chatJSON(msgs, decompSchema, { ...base, stubJson: () => ({ relevant: "yes", relevance_reason: "stub", criteria: items.map((_, id) => ({ id, status: "unclear", evidence: "" })) }) });
  const byId = new Map(r.output.criteria.map((c) => [c.id, c]));
  const np = norm(patient);
  const criteria: CritVote[] = items.map((c, i) => {
    const m = byId.get(i);
    return { type: c.type, text: c.text, status: m?.status ?? "unclear", evidence: m?.evidence && np.includes(norm(m.evidence)) ? m.evidence.trim() : "" };
  });
  const relevant = r.output.relevant === "yes";
  return { label: verdictOf(relevant, criteria, cfg.minViolated), relevant, relevanceReason: r.output.relevance_reason, criteria, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, model: r.model, fallbackUsed: !!r.fallbackUsed, stub: r.stub };
}

/** Weighted vote shares + bias offsets -> label. groups = one label list per member. Ties break toward eligible, then excluded. */
export function decideVotes(groups: Label[][], bias: [number, number, number], weights: number[] = groups.map(() => 1)): { label: Label; shares: [number, number, number] } {
  const shares: [number, number, number] = [0, 0, 0];
  const wsum = groups.reduce((a, g, i) => a + (g.length ? weights[i] : 0), 0) || 1;
  groups.forEach((g, i) => { for (const l of g) shares[l] += weights[i] / wsum / g.length; });
  const s = shares.map((v, i) => v + bias[i]);
  let best: Label = 2;
  for (const l of [1, 0] as Label[]) if (s[l] > s[best] + 1e-9) best = l;
  return { label: best, shares };
}

export interface SuperVLResult { label: Label; shares: [number, number, number]; votes: Vote[]; shots: number; costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; errors: number; stub: boolean }

/** Full pipeline for one pair. All votes of all members run in parallel; failed votes are dropped (all failed -> throws). */
export async function classifyPair(patient: string, t: Trial, cfg: SuperVLConfig = SUPERVL_CONFIG): Promise<SuperVLResult> {
  const t0 = performance.now();
  let errors = 0, shots = 0;
  let lastErr: unknown;
  const groups = await Promise.all(cfg.members.map(async (m) => {
    const vc = memberCfg(cfg, m);
    const ex = retrieveShots(patient, t, m.fewShotK);
    shots = Math.max(shots, ex.length);
    const raw = await pool([...Array(Math.max(1, m.votes)).keys()], m.votes, async (i) => {
      try { return await voteOnce(patient, t, vc, ex, i); } catch (e) { errors++; lastErr = e; return null; }
    });
    return raw.filter((v): v is Vote => !!v);
  }));
  const votes = groups.flat();
  if (!votes.length) throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
  const d = decideVotes(groups.map((g) => g.map((v) => v.label)), cfg.bias, cfg.members.map((m) => m.weight));
  const sum = (f: (v: Vote) => number) => votes.reduce((a, v) => a + f(v), 0);
  return { label: d.label, shares: d.shares, votes, shots, costUsd: sum((v) => v.costUsd), latencyMs: Math.round(performance.now() - t0), inputTokens: sum((v) => v.inputTokens), outputTokens: sum((v) => v.outputTokens), errors, stub: votes.some((v) => v.stub) };
}

/** The vote whose label matches the final label (first one), for showing criteria and evidence in the UI. */
export function representativeVote(r: SuperVLResult): Vote {
  return r.votes.find((v) => v.label === r.label && v.criteria) ?? r.votes.find((v) => v.criteria) ?? r.votes[0];
}

export { SUPER_VL_MODEL };
