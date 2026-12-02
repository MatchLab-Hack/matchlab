import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { z } from "zod";
import {
  chatJSON, costUsd, cosine, criteriaSchema, CRITERIA_SYSTEM, embed, EMBED_MODEL, getModel, isStubMode, MAX_CRITERIA, parseCriteria,
  SCREEN_MODEL, SCREEN_SYSTEM, screenSchema, stubCriteria, stubScreen, tokens, trialToPrompt, selectExamples, formatExamples, fewShotPool, type Example, type Trial,
} from "./deps";
import type { Label } from "./metrics";
import { addSpend, closedCall, isClosed } from "./closed";

export const sha = (...parts: unknown[]) => createHash("sha256").update(JSON.stringify(parts)).digest("hex").slice(0, 24);

// ---------- cache: JSONL on disk, keyed by (stage/config, pair, prompt hash, stub flag) ----------
export class Cache {
  private m = new Map<string, unknown>();
  hits = 0;
  misses = 0;
  constructor(private file: string | null) {
    if (file && fs.existsSync(file)) for (const l of fs.readFileSync(file, "utf8").split("\n")) if (l.trim()) { const [k, v] = JSON.parse(l); this.m.set(k, v); }
  }
  async get<T>(key: string, fn: () => Promise<T>): Promise<T> {
    if (this.m.has(key)) { this.hits++; return this.m.get(key) as T; }
    this.misses++;
    const v = await fn();
    this.m.set(key, v);
    if (this.file) { fs.mkdirSync(path.dirname(this.file), { recursive: true }); fs.appendFileSync(this.file, JSON.stringify([key, v]) + "\n"); }
    return v;
  }
}

export interface Stage<T> { out: T; costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; stub: boolean }
const zeroStage = <T>(out: T): Stage<T> => ({ out, costUsd: 0, latencyMs: 0, inputTokens: 0, outputTokens: 0, stub: false });

// ---------- direct 3-class classification (single model, no cascade) ----------
export const directSchema = z.object({ label: z.enum(["not_relevant", "excluded", "eligible"]), reason: z.string() });
export const DIRECT_SYSTEM = `You are a clinical trial recruiter. Given a patient note and a clinical trial (with eligibility criteria), classify the pair:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": the trial is relevant to the patient's condition, but the patient meets an exclusion criterion or fails an inclusion criterion.
- "not_relevant": the trial targets a condition or population the patient does not belong to.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;
const LABEL_OF: Record<string, Label> = { not_relevant: 0, excluded: 1, eligible: 2 };

function stubDirect(model: string, patient: string, t: Trial) {
  const pt = new Set(tokens(patient));
  const hits = tokens(`${t.title} ${t.conditions.join(" ")}`).filter((w) => pt.has(w)).length;
  const h = parseInt(sha(model, patient, t.nctId).slice(0, 4), 16) % 4;
  const label = hits === 0 ? "not_relevant" : h === 0 ? "excluded" : "eligible";
  return { label, reason: "stub" };
}

const FS_HEAD = (ex: Example[]) => (ex.length ? `SIMILAR LABELLED CASES (TREC CT 2021 expert judgments, use them to calibrate how strict to be; they are different patients):\n${formatExamples(ex)}\n\n` : "");

/** Ids of the k most similar labelled 2021 cases (dynamic few-shot). Cost = one embedding call. */
export async function shotsStage(patient: string, t: Trial, k = 3): Promise<Stage<string[]>> {
  const t0 = performance.now();
  const r = await selectExamples(patient, [t], k);
  return { out: (r.byTrial.get(t.nctId) ?? []).map((e) => e.id), costUsd: r.costUsd, latencyMs: Math.round(performance.now() - t0), inputTokens: 0, outputTokens: 0, stub: isStubMode(EMBED_MODEL) };
}
const exampleById = (ids: string[]) => { const m = new Map(fewShotPool().map((e) => [e.id, e])); return ids.map((i) => m.get(i)).filter((e): e is Example => !!e); };

export async function directStage(model: string, patient: string, t: Trial, shotIds: string[] = [], think = true): Promise<Stage<Label>> {
  const user = `${FS_HEAD(exampleById(shotIds))}PATIENT:\n${patient}\n\nTRIAL:\n${trialToPrompt(t, 5000)}`;
  if (isClosed(model)) {
    let total = { inputTokens: 0, outputTokens: 0, latencyMs: 0 };
    let lastErr = "";
    for (let attempt = 0; attempt < 2; attempt++) {
      const c = await closedCall(model, DIRECT_SYSTEM, attempt ? `${user}\n\nYour previous reply was not valid JSON (${lastErr}). Reply with only the JSON object.` : user);
      total = { inputTokens: total.inputTokens + c.inputTokens, outputTokens: total.outputTokens + c.outputTokens, latencyMs: total.latencyMs + c.latencyMs };
      const cost = costUsd(getModel(model), total);
      addSpend(model, costUsd(getModel(model), c));
      try {
        const t = c.text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
        const parsed = directSchema.parse(JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1)));
        return { out: LABEL_OF[parsed.label], costUsd: cost, latencyMs: total.latencyMs, inputTokens: total.inputTokens, outputTokens: total.outputTokens, stub: false };
      } catch (e) { lastErr = e instanceof Error ? e.message.slice(0, 120) : String(e); }
    }
    throw new Error(`closed model gave invalid JSON twice: ${lastErr}`);
  }
  const r = await chatJSON([{ role: "system", content: DIRECT_SYSTEM }, { role: "user", content: user }], directSchema, { model, temperature: 0, maxTokens: think ? 10000 : 1500, timeoutMs: 180_000, ...(think ? {} : { thinking: false }), noCache: true, stubJson: () => stubDirect(model, patient, t) });
  return { out: LABEL_OF[r.output.label], costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, stub: r.stub };
}

// ---------- cascade stages ----------
export type CritStatus = "met" | "violated" | "unknown";
export interface CritOut { type: "inclusion" | "exclusion"; status: CritStatus }
export type Variant = "base" | "absence";
export const VARIANT_SUFFIX: Record<Variant, string> = {
  base: "",
  absence: `\nAbsence rule: a patient note is a short summary, not a full chart. If an EXCLUSION criterion concerns something the note never mentions and nothing in the note suggests it, answer "met" (it does not apply). Answer "violated" on an exclusion only when the note states or clearly implies the excluded feature. For INCLUSION criteria about the trial's target condition, answer "violated" when the note describes a different condition.`,
};

export async function embedStage(patient: string, t: Trial): Promise<Stage<number>> {
  const text = `${t.title}. ${t.conditions.join(", ")}. ${t.summary.slice(0, 1200)}`;
  const t0 = performance.now();
  const r = await embed([patient, text]);
  const stub = r.stub;
  return { out: cosine(r.vectors[0], r.vectors[1]), costUsd: r.costUsd, latencyMs: Math.round(performance.now() - t0), inputTokens: 0, outputTokens: 0, stub };
}

export async function screenStage(patient: string, t: Trial, model = SCREEN_MODEL, think = true): Promise<Stage<"likely" | "unlikely">> {
  const user = `PATIENT:\n${patient}\n\nTRIAL:\n${trialToPrompt(t, 2500)}`;
  const r = await chatJSON([{ role: "system", content: SCREEN_SYSTEM }, { role: "user", content: user }], screenSchema, { model, temperature: 0, maxTokens: think ? 8000 : 800, timeoutMs: 120_000, ...(think ? {} : { thinking: false }), noCache: true, stubJson: () => stubScreen(patient, t) });
  return { out: r.output.verdict, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, stub: r.stub };
}

export async function criteriaStage(patient: string, t: Trial, model: string, variant: Variant, shotIds: string[] = [], think = true): Promise<Stage<CritOut[]>> {
  const items = parseCriteria(t.eligibilityCriteria).slice(0, MAX_CRITERIA);
  const list = items.map((c, i) => `${i}. [${c.type}] ${c.text.slice(0, 400)}`).join("\n");
  const user = `${FS_HEAD(exampleById(shotIds))}PATIENT:\n${patient}\n\nTRIAL ${t.nctId}: ${t.title}\nCRITERIA:\n${list}`;
  const stubJson = () => {
    const s = stubCriteria(patient, items);
    if (variant === "absence") s.criteria = s.criteria.map((c, i) => (items[i].type === "exclusion" && c.status === "unknown" ? { ...c, status: "met" } : c));
    return s;
  };
  const r = await chatJSON([{ role: "system", content: CRITERIA_SYSTEM + VARIANT_SUFFIX[variant] }, { role: "user", content: user }], criteriaSchema, { model, temperature: 0, maxTokens: think ? 16000 : 6000, timeoutMs: 240_000, ...(think ? {} : { thinking: false }), noCache: true, stubJson });
  const byId = new Map(r.output.criteria.map((c) => [c.id, c.status]));
  const out = items.map((c, i) => ({ type: c.type, status: (byId.get(i) ?? "unknown") as CritStatus }));
  return { out, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens, stub: r.stub };
}

export interface CascadeParams {
  embedTau: number; // cosine below this -> not relevant, no LLM call
  screen: "off" | "think" | "nothink"; // Lightning pre-filter: off, with reasoning, reasoning disabled
  variant: Variant; // criterion-check prompt variant
  minMetFrac: number; // fraction of inclusion criteria that must be "met" to call eligible
  inclViolatedLabel: 0 | 1; // label when an inclusion is violated / too few are met
}
/** What the app's production decision rule does today: no embedding gate, screen on, base prompt. */
export const DEFAULT_CASCADE: CascadeParams = { embedTau: -1, screen: "think", variant: "base", minMetFrac: 0, inclViolatedLabel: 0 };

export function cascadeDecide(p: CascadeParams, cos: number, verdict: "likely" | "unlikely" | undefined, crit: CritOut[] | undefined): Label {
  if (cos < p.embedTau) return 0;
  if (p.screen !== "off" && verdict === "unlikely") return 0;
  if (!crit) return 0;
  if (crit.some((c) => c.type === "exclusion" && c.status === "violated")) return 1;
  const inc = crit.filter((c) => c.type === "inclusion");
  if (inc.some((c) => c.status === "violated")) return p.inclViolatedLabel;
  const metFrac = inc.length ? inc.filter((c) => c.status === "met").length / inc.length : 1;
  return metFrac < p.minMetFrac ? p.inclViolatedLabel : 2;
}

export const CASCADE_PROMPT_HASH = sha(SCREEN_SYSTEM, CRITERIA_SYSTEM, VARIANT_SUFFIX, EMBED_MODEL);

export interface Ctx { cache: Cache; stubKey: (model: string) => string }
export const makeCtx = (cache: Cache): Ctx => ({ cache, stubKey: (m) => (isStubMode(m) ? "stub" : "live") });

/** Cached stage helpers; key = stage, model, prompt hash, pair, stub flag. */
export const stages = (ctx: Ctx, split: string, patientId: string, patient: string, t: Trial) => {
  const k = (stage: string, model: string, extra = "") => `${split}|${stage}|${model}|${extra}|${patientId}|${t.nctId}|${ctx.stubKey(model)}|${sha(stage === "direct" ? sha1(DIRECT_SYSTEM) : stage === "screen" ? sha1(SCREEN_SYSTEM) : stage === "criteria" ? sha1(CRITERIA_SYSTEM + VARIANT_SUFFIX[extra.split("+")[0] as Variant]) : "x")}`;
  return {
    direct: (model: string, shots: string[] = [], think = true) => ctx.cache.get(k("direct", model, (shots.length ? "fs" : "") + (think ? "" : "nt")), () => directStage(model, patient, t, shots, think)),
    embed: () => ctx.cache.get(k("embed", EMBED_MODEL), () => embedStage(patient, t)),
    shots: () => ctx.cache.get(k("shots", EMBED_MODEL), () => shotsStage(patient, t)),
    screen: (model: string, think = true) => ctx.cache.get(k("screen", model, think ? "think" : "nothink"), () => screenStage(patient, t, model, think)),
    criteria: (model: string, v: Variant, shots: string[] = [], think = true) => ctx.cache.get(k("criteria", model, v + (shots.length ? "+fs" : "") + (think ? "" : "+nt")), () => criteriaStage(patient, t, model, v, shots, think)),
  };
};
const sha1 = (s: string) => createHash("sha1").update(s).digest("hex").slice(0, 10);

export { zeroStage, costUsd, getModel };
