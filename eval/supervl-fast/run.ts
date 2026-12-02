/* Fast Super VL config: reasoning OFF, direct 3-class label, retrieved TREC 2021 examples, optional small self-consistency.
 * Tune on TREC CT 2021 calibration only, freeze, then run TREC CT 2022 once.
 *   npx tsx eval/supervl-fast/run.ts --phase dev --variants base:6:1,defs:6:1,defs:6:3
 *   npx tsx eval/supervl-fast/run.ts --phase freeze --id defs-k6-v1
 *   npx tsx eval/supervl-fast/run.ts --phase test
 * Reuses the shared harness: eval/trec (data, metrics, cache), eval/supervl (BM25 retrieval over pool.json, Token Factory client).
 * Few-shot pool = eval/supervl/pool.json (2021 patients outside the calibration split), so 2021 tuning has no label leakage.
 * Key: NEBIUS_API_KEY from the environment or ../.env (never printed).
 */
import fs from "fs";
import path from "path";
import { z } from "zod";
import { loadSplit, type Pair, type Split } from "../trec/data";
import { accuracy, macroF1, prf, percentile, summarize, type Sample } from "../trec/metrics";
import { Cache, sha } from "../trec/pipeline";
import { buildMessages, decideVotes, retrieveShots, DIRECT_SYSTEM, SUPER_VL_MODEL, type Label } from "../supervl/pipeline";
import { chatJSON } from "../supervl/llm";
import { pool } from "../../engine/pool";
import type { Trial } from "../../engine/trials";

const ROOT = path.resolve(__dirname, "../..");
const envFile = process.env.ENV_FILE || path.resolve(ROOT, "../.env");
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }

const a: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) a[process.argv[i].slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[++i] : "true";
const CONC = Number(a.concurrency ?? 32);
const TEMP = 0.7;
const cache = new Cache(path.resolve(ROOT, "eval/results/supervl-fast-cache.jsonl"));
const DIR = __dirname;
const CFG_FILE = path.join(DIR, "frozen.json");

// ---------- prompts (system only; user message = eval/supervl buildMessages("direct")) ----------
const DEFS_SYSTEM = `You are a clinical trial recruiter screening ONE patient for ONE trial, judged like TREC Clinical Trials experts. Decide in this order:
1. "not_relevant": the patient does not have the condition the trial studies, or is outside its population (a different disease or problem, a healthy-volunteer trial, the other sex, child vs adult), or the link is only loose. A coordinator would not refer this patient at all.
2. "excluded": the patient DOES have the trial's condition (a coordinator would look at them), but the note states or clearly implies something that fails an inclusion criterion (age, sex, stage, severity, required history or treatment) or matches an exclusion criterion. Check the exclusion criteria one by one before deciding.
3. "eligible": relevant, and nothing in the note fails an inclusion criterion or matches an exclusion criterion. A patient note is a short summary, not a full chart: do not exclude for facts the note never mentions.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;
const EXCL_SYSTEM = `${DIRECT_SYSTEM}\nBefore answering, check the exclusion criteria first: if the patient has the trial's condition and the note states or clearly implies an excluded feature, answer "excluded".`;
// Official TREC CT 2021/2022 judgment definitions (Overview_trials, TREC 31), quoted, plus the target-condition rule.
const TREC_SYSTEM = `You are a clinical trial recruiter. Classify ONE patient for ONE clinical trial exactly as the TREC Clinical Trials assessors did:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": "the patient has the condition that the trial is targeting, but the exclusion criteria make the patient ineligible" (this also covers failing an inclusion criterion such as age, sex or stage).
- "not_relevant": the patient is "not relevant for the trial in any way", including when there is insufficient information to qualify the patient for the trial.
Rule: if the trial's target condition is absent from the patient note or not documented, answer "not_relevant", never "excluded".
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.`;
// defs + a guard against over-calling "excluded" (2021 eligible recall was the weak class).
const DEFS2_SYSTEM = DEFS_SYSTEM.replace("Use only the patient note.", `Answer "excluded" only when you can point to a specific statement in the note that fails an inclusion criterion or matches an exclusion criterion; if you cannot, the relevant patient is "eligible".\nUse only the patient note.`);
const SYSTEMS: Record<string, string> = { base: DIRECT_SYSTEM, defs: DEFS_SYSTEM, excl: EXCL_SYSTEM, trec: TREC_SYSTEM, defs2: DEFS2_SYSTEM };
const schema = z.object({ label: z.enum(["not_relevant", "excluded", "eligible"]), reason: z.string() });
const NAMES = ["not_relevant", "excluded", "eligible"] as const;

export interface FastCfg { prompt: string; k: number; votes: number }
const idOf = (c: FastCfg) => `${c.prompt}-k${c.k}-v${c.votes}`;

interface V { label: number; costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; err?: string }
function messages(split: Split, p: Pair, c: FastCfg) {
  const t = split.trials.get(p.nctId) as Trial;
  const patient = split.patients.get(p.patientId)!;
  const msgs = buildMessages("direct", patient, t, retrieveShots(patient, t, c.k));
  return [{ role: "system" as const, content: SYSTEMS[c.prompt] }, msgs[1]];
}
async function vote(split: Split, p: Pair, c: FastCfg, i: number): Promise<V> {
  const msgs = messages(split, p, c);
  const temperature = c.votes > 1 ? TEMP : 0;
  const key = `${split.name}|fast|${c.prompt}|k${c.k}|T${temperature}|v${i}|${p.patientId}|${p.nctId}|${sha(msgs)}`;
  try {
    return await cache.get(key, async () => {
      for (let attempt = 0; ; attempt++) {
        try {
          const r = await chatJSON(msgs, schema, { model: SUPER_VL_MODEL, temperature, seed: i, maxTokens: 1500, timeoutMs: 120_000, thinking: false });
          return { label: NAMES.indexOf(r.output.label), costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.usage.inputTokens, outputTokens: r.usage.outputTokens };
        } catch (e) { if (attempt >= 2) throw e; await new Promise((r) => setTimeout(r, 4000 * 2 ** attempt)); }
      }
    });
  } catch (e) { return { label: -1, costUsd: 0, latencyMs: 0, inputTokens: 0, outputTokens: 0, err: e instanceof Error ? e.message.slice(0, 200) : String(e) }; }
}
/** votes[pair][i]; one flat task list so concurrency is global. */
async function runVotes(split: Split, c: FastCfg): Promise<V[][]> {
  const tasks = split.pairs.flatMap((p, pi) => [...Array(c.votes).keys()].map((i) => ({ p, pi, i })));
  const out: V[][] = split.pairs.map(() => []);
  await pool(tasks, CONC, async ({ p, pi, i }) => { out[pi][i] = await vote(split, p, c, i); });
  return out;
}
const predict = (vs: V[]) => { const ok = vs.filter((v) => !v.err); return ok.length ? decideVotes([ok.map((v) => v.label as Label)], [0, 0, 0]).label : -1; };
function samples(split: Split, votes: V[][]): (Sample & { votes: number[] })[] {
  return split.pairs.map((p, i) => {
    const vs = votes[i], ok = vs.filter((v) => !v.err), pred = predict(vs);
    return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred, latencyMs: Math.max(0, ...ok.map((v) => v.latencyMs)), costUsd: vs.reduce((s, v) => s + v.costUsd, 0), inputTokens: vs.reduce((s, v) => s + v.inputTokens, 0), outputTokens: vs.reduce((s, v) => s + v.outputTokens, 0), stub: false, votes: vs.map((v) => v.label), ...(ok.length ? {} : { error: vs[0]?.err }) };
  });
}
function brief(s: Sample[]) {
  const y = s.map((x) => x.label), p = s.map((x) => x.pred);
  return { n: s.length, accuracy: accuracy(y, p), macroF1: macroF1(y, p), recall: [0, 1, 2].map((c) => +prf(y, p, c).recall.toFixed(3)), costPerPatientUsd: s.reduce((t, x) => t + x.costUsd, 0) / new Set(s.map((x) => x.patientId)).size, latencyP50Ms: percentile(s.map((x) => x.latencyMs), 50), latencyP95Ms: percentile(s.map((x) => x.latencyMs), 95), errors: s.filter((x) => x.pred < 0).length };
}
const line = (id: string, b: ReturnType<typeof brief>) => `${id.padEnd(14)} acc ${(b.accuracy * 100).toFixed(1)}%  F1 ${b.macroF1.toFixed(3)}  rec NR/EX/EL ${b.recall.join("/")}  $${b.costPerPatientUsd.toFixed(4)}/pt  p50 ${b.latencyP50Ms}ms p95 ${b.latencyP95Ms}ms  err ${b.errors}`;

async function dev() {
  const split = loadSplit("trec2021");
  const file = path.join(DIR, "dev2021.json");
  const res: Record<string, unknown> = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const cfgs: FastCfg[] = (a.variants ?? "base:6:1").split(",").map((s) => s.split(":")).map(([prompt, k, v]) => ({ prompt, k: Number(k), votes: Number(v ?? 1) }));
  for (const c of cfgs) if (!SYSTEMS[c.prompt]) throw new Error(`unknown prompt ${c.prompt}`);
  await Promise.all(cfgs.map(async (c) => {
    const s = samples(split, await runVotes(split, c));
    const b = brief(s);
    res[idOf(c)] = { config: c, ...b };
    console.log(line(idOf(c), b));
  }));
  res._meta = { split: "TREC CT 2021 calibration (data/calib_*.jsonl)", pairs: split.pairs.length, patients: split.patients.size, model: SUPER_VL_MODEL, thinking: false, fewShotPool: "eval/supervl/pool.json (2021, calibration patients removed), BM25, balanced per label", updatedAt: new Date().toISOString() };
  fs.writeFileSync(file, JSON.stringify(res, null, 2) + "\n");
}

function freeze() {
  const res = JSON.parse(fs.readFileSync(path.join(DIR, "dev2021.json"), "utf8"));
  const r = res[a.id];
  if (!r) throw new Error(`unknown id ${a.id}`);
  fs.writeFileSync(CFG_FILE, JSON.stringify({ status: "frozen", frozenAt: new Date().toISOString(), selected: a.id, selectionRule: a.rule ?? "best 2021 macro-F1; TREC 2022 never used to choose", model: SUPER_VL_MODEL, thinking: false, temperature: r.config.votes > 1 ? TEMP : 0, config: r.config, system: SYSTEMS[r.config.prompt], dev2021: r }, null, 2) + "\n");
  console.log(`frozen ${a.id}`);
}

async function test() {
  const fz = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
  if (fz.status !== "frozen") throw new Error("frozen.json is not frozen");
  const c: FastCfg = fz.config;
  const split = loadSplit("trec2022");
  const s = samples(split, await runVotes(split, c));
  const summary = summarize(s);
  const b = brief(s);
  console.log(line(idOf(c), b), JSON.stringify(summary.accuracy), JSON.stringify(summary.macroF1));
  const row = {
    id: "supervl-fast", label: "Nemotron 3.5 Super VL, thinking off + retrieved 2021 examples", kind: "open-model", models: [SUPER_VL_MODEL],
    note: `Direct 3-class label, reasoning off (enable_thinking=false), ${c.k} retrieved TREC 2021 examples (BM25 over eval/supervl/pool.json, balanced per label), ${c.votes > 1 ? `${c.votes} votes at T=${TEMP}, majority` : "1 call at T=0"}, prompt "${c.prompt}". Selected on the 2021 calibration split (eval/supervl-fast/dev2021.json), frozen ${fz.frozenAt} before this single 2022 run.`,
    summary,
  };
  fs.writeFileSync(path.join(DIR, "config-row.json"), JSON.stringify(row, null, 2) + "\n");
  fs.writeFileSync(path.join(DIR, "results-2022.json"), JSON.stringify({ generatedAt: new Date().toISOString(), testedOnce: "TREC CT 2022, 300 balanced pairs", frozen: fz, row, recall: { not_relevant: b.recall[0], excluded: b.recall[1], eligible: b.recall[2] } }, null, 2) + "\n");
  const src = `eval/supervl-fast run.ts --phase test, ${new Date().toISOString().slice(0, 10)}`;
  fs.writeFileSync(path.join(DIR, "supervl-fast.jsonl"), s.map((x) => JSON.stringify({ patientId: x.patientId, nctId: x.nctId, label: x.label, pred: x.pred, verdict: x.pred >= 0 ? NAMES[x.pred] : "error", latencyMs: x.latencyMs, costUsd: x.costUsd, inputTokens: x.inputTokens, outputTokens: x.outputTokens, attempts: x.votes.length, votes: x.votes, promptSha: sha(fz.system).slice(0, 12), source: src, ...(x.error ? { error: x.error } : {}) })).join("\n") + "\n");
}

const phase = a.phase ?? "dev";
(phase === "dev" ? dev() : phase === "freeze" ? Promise.resolve(freeze()) : phase === "test" ? test() : Promise.reject(new Error(`unknown phase ${phase}`))).catch((e) => { console.error(e); process.exit(1); });
