/* Eval runner: `npx tsx eval/trec/run.ts` (see README "Eval (TREC CT)"). */
import fs from "fs";
import path from "path";
import { Bm25, bm25Features, bm25Predict, trialDocs, type BmFeatures, type BmParams } from "./bm25";
import { loadSplit, type Pair, type Split } from "./data";
import { accuracy, macroF1, percentile, summarize, type Sample, type Summary } from "./metrics";
import { Cache, CASCADE_PROMPT_HASH, DEFAULT_CASCADE, cascadeDecide, makeCtx, sha, stages, type CascadeParams, type CritOut, type Ctx, type Variant } from "./pipeline";
import { CLAUDE_MODEL, GPT_OSS_MODEL, isStubMode, MODELS, pool, SCREEN_MODEL, SUPER_MODEL, getModel } from "./deps";

const ROOT = path.resolve(__dirname, "../..");

export interface Options {
  outDir: string;
  cacheFile: string | null;
  limitPatients?: number;
  concurrency: number;
  recalibrate: boolean;
  bootstrap: number;
  only?: string[];
}

export interface ConfigReport {
  id: string;
  label: string;
  kind: "no-model" | "open-model" | "open-cascade" | "closed-model" | "published" | "pending" | "skipped";
  models: string[];
  note: string;
  summary?: Summary;
  extra?: Record<string, unknown>;
}

// ---------- BM25 ----------
function bm25Index(split: Split) {
  const docs = [...split.trials.values()].map((t) => trialDocs(t).full);
  return new Bm25(docs);
}
function bm25Feats(split: Split, index: Bm25, pairs: Pair[]): BmFeatures[] {
  return pairs.map((p) => bm25Features(index, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!));
}
function tuneBm25(split: Split): { params: BmParams; macroF1: number; accuracy: number } {
  const feats = bm25Feats(split, bm25Index(split), split.pairs);
  const y = split.pairs.map((p) => p.label);
  const grid = (xs: number[]) => [...new Set([0, ...[...Array(21).keys()].map((i) => percentile(xs, i * 5))])];
  let best = { params: { relMin: 0, excMin: Infinity } as BmParams, macroF1: -1, accuracy: 0 };
  for (const relMin of grid(feats.map((f) => f.rel))) for (const excMin of [...grid(feats.map((f) => f.exc)), Infinity]) {
    const pred = feats.map((f) => bm25Predict(f, { relMin, excMin }));
    const m = macroF1(y, pred);
    if (m > best.macroF1 + 1e-9) best = { params: { relMin, excMin }, macroF1: m, accuracy: accuracy(y, pred) };
  }
  return best;
}

// ---------- cascade calibration ----------
interface Raw { label: number; cos: number; verdict: "likely" | "unlikely"; crit: Record<Variant, CritOut[]> }

export interface Calibration {
  split: "TREC CT 2021";
  testedOn: "TREC CT 2022";
  trainingUsed: false;
  startedAt: string;
  wallClockSeconds: number;
  wallClockMinutes: number;
  llmCostUsd: number;
  calibPairs: number;
  calibPatients: number;
  stub: boolean;
  cachedStageCalls: number;
  searchSpace: string;
  bm25: { params: { relMin: number; excMin: number | null }; macroF1: number; accuracy: number };
  cascade: { params: CascadeParams; macroF1: number; accuracy: number; defaultMacroF1: number; defaultAccuracy: number; variantMacroF1: Record<string, number> };
  topGrid: { params: CascadeParams; macroF1: number; accuracy: number }[];
}

export function candidateGrid(cosines: number[]): CascadeParams[] {
  const taus = [-1, ...[10, 20, 30, 40].map((q) => percentile(cosines, q))];
  const out: CascadeParams[] = [];
  for (const embedTau of taus) for (const useScreen of [true, false]) for (const variant of ["base", "absence"] as Variant[]) for (const minMetFrac of [0, 0.25, 0.5, 0.7]) for (const inclViolatedLabel of [0, 1] as const) out.push({ embedTau, useScreen, variant, minMetFrac, inclViolatedLabel });
  return out;
}

export function pickBest(raws: Raw[], grid: CascadeParams[]) {
  const y = raws.map((r) => r.label);
  const scored = grid.map((p) => {
    const pred = raws.map((r) => cascadeDecide(p, r.cos, r.verdict, r.crit[p.variant]));
    return { params: p, macroF1: macroF1(y, pred), accuracy: accuracy(y, pred) };
  });
  // best macro-F1; ties (within 0.005) prefer stronger gating (cheaper), then the screen on
  scored.sort((a, b) => (Math.abs(b.macroF1 - a.macroF1) > 0.005 ? b.macroF1 - a.macroF1 : b.params.embedTau - a.params.embedTau || Number(b.params.useScreen) - Number(a.params.useScreen)));
  return scored;
}

async function calibrate(opts: Options, ctx: Ctx): Promise<Calibration> {
  const t0 = performance.now();
  const split = loadSplit("trec2021", opts.limitPatients);
  const hits0 = ctx.cache.hits;
  let cost = 0;
  const raws: Raw[] = await pool(split.pairs, opts.concurrency, async (p) => {
    const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
    const [e, sc, cb, ca] = await Promise.all([s.embed(), s.screen(SCREEN_MODEL), s.criteria(SUPER_MODEL, "base"), s.criteria(SUPER_MODEL, "absence")]);
    cost += e.costUsd + sc.costUsd + cb.costUsd + ca.costUsd;
    return { label: p.label, cos: e.out, verdict: sc.out, crit: { base: cb.out, absence: ca.out } };
  });
  const bm = tuneBm25(split);
  const grid = candidateGrid(raws.map((r) => r.cos));
  const scored = pickBest(raws, grid);
  const best = scored[0];
  const y = raws.map((r) => r.label);
  const def = raws.map((r) => cascadeDecide(DEFAULT_CASCADE, r.cos, r.verdict, r.crit.base));
  const variantMacroF1: Record<string, number> = {};
  for (const v of ["base", "absence"] as Variant[]) variantMacroF1[v] = Math.max(...scored.filter((x) => x.params.variant === v).map((x) => x.macroF1));
  const secs = (performance.now() - t0) / 1000;
  return {
    split: "TREC CT 2021", testedOn: "TREC CT 2022", trainingUsed: false,
    startedAt: new Date().toISOString(),
    wallClockSeconds: Math.round(secs * 10) / 10, wallClockMinutes: Math.round((secs / 60) * 100) / 100,
    llmCostUsd: cost,
    calibPairs: split.pairs.length, calibPatients: split.patients.size,
    stub: [SCREEN_MODEL, SUPER_MODEL].some(isStubMode),
    cachedStageCalls: ctx.cache.hits - hits0,
    searchSpace: `${grid.length} cascade settings (embedding gate x pre-filter on/off x 2 criterion prompts x met-fraction x inclusion-fail label) + BM25 threshold grid; selection = macro-F1 on 2021 only`,
    bm25: { params: { relMin: bm.params.relMin, excMin: Number.isFinite(bm.params.excMin) ? bm.params.excMin : null }, macroF1: bm.macroF1, accuracy: bm.accuracy },
    cascade: { params: best.params, macroF1: best.macroF1, accuracy: best.accuracy, defaultMacroF1: macroF1(y, def), defaultAccuracy: accuracy(y, def), variantMacroF1 },
    topGrid: scored.slice(0, 5),
  };
}

// ---------- configs on the test split ----------
type PairRun = (p: Pair) => Promise<Omit<Sample, "patientId" | "nctId" | "label" | "stub"> & { stub: boolean }>;
const acc = () => ({ costUsd: 0, latencyMs: 0, inputTokens: 0, outputTokens: 0, stub: false });
const add = (a: ReturnType<typeof acc>, s: { costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; stub: boolean }) => {
  a.costUsd += s.costUsd; a.latencyMs += s.latencyMs; a.inputTokens += s.inputTokens; a.outputTokens += s.outputTokens; a.stub ||= s.stub;
};

async function runConfig(split: Split, opts: Options, run: PairRun): Promise<Sample[]> {
  return pool(split.pairs, opts.concurrency, async (p) => {
    try {
      const r = await run(p);
      return { patientId: p.patientId, nctId: p.nctId, label: p.label, ...r };
    } catch (e) {
      return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred: -1, latencyMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, stub: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
}

const directRun = (ctx: Ctx, split: Split, model: string): PairRun => async (p) => {
  const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
  const r = await s.direct(model);
  return { pred: r.out, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, stub: r.stub };
};

const cascadeRun = (ctx: Ctx, split: Split, prm: CascadeParams): PairRun => async (p) => {
  const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
  const a = acc();
  const e = await s.embed(); add(a, e);
  let verdict: "likely" | "unlikely" | undefined, crit: CritOut[] | undefined;
  if (e.out >= prm.embedTau) {
    if (prm.useScreen) { const sc = await s.screen(SCREEN_MODEL); add(a, sc); verdict = sc.out; }
    if (!(prm.useScreen && verdict === "unlikely")) { const c = await s.criteria(SUPER_MODEL, prm.variant); add(a, c); crit = c.out; }
  }
  return { pred: cascadeDecide(prm, e.out, verdict, crit), ...a };
};

function ensureClaudeModel(): string {
  const id = process.env.ANTHROPIC_MODEL || CLAUDE_MODEL;
  if (!getModel(id)) { const base = getModel(CLAUDE_MODEL)!; MODELS.push({ ...base, id, label: `${id} (closed baseline)` }); }
  return id;
}

export async function runEval(opts: Options) {
  fs.mkdirSync(opts.outDir, { recursive: true });
  const cache = new Cache(opts.cacheFile);
  const ctx = makeCtx(cache);
  const calFile = path.join(opts.outDir, "calibration.json");
  let calibration: Calibration;
  const liveStub = [SCREEN_MODEL, SUPER_MODEL].some(isStubMode);
  const prev: Calibration | null = fs.existsSync(calFile) ? JSON.parse(fs.readFileSync(calFile, "utf8")) : null;
  if (!opts.recalibrate && prev && !opts.limitPatients && prev.stub === liveStub) calibration = prev; // never reuse stub calibration for real runs
  else { calibration = await calibrate(opts, ctx); fs.writeFileSync(calFile, JSON.stringify(calibration, null, 2)); }
  console.log(`calibration (2021): ${calibration.wallClockMinutes} min, cascade macro-F1 ${calibration.cascade.macroF1.toFixed(3)} (default ${calibration.cascade.defaultMacroF1.toFixed(3)})`);

  const test = loadSplit("trec2022", opts.limitPatients);
  const bmIndex = bm25Index(test);
  const bmParams: BmParams = { relMin: calibration.bm25.params.relMin, excMin: calibration.bm25.params.excMin ?? Infinity };
  const claudeId = ensureClaudeModel();
  const hasClaude = !!process.env.ANTHROPIC_API_KEY;
  const frozen = calibration.cascade.params;

  type Def = { rep: ConfigReport; run?: PairRun };
  const defs: Def[] = [
    { rep: { id: "bm25", label: "No model: BM25 keyword match", kind: "no-model", models: [], note: "Okapi BM25 of the patient note against the trial text; two thresholds tuned on TREC 2021 (relevance, exclusion-section overlap)." }, run: async (p) => {
      const t0 = performance.now();
      const f = bm25Features(bmIndex, test.patients.get(p.patientId)!, test.trials.get(p.nctId)!);
      return { pred: bm25Predict(f, bmParams), latencyMs: performance.now() - t0, costUsd: 0, inputTokens: 0, outputTokens: 0, stub: false };
    } },
    { rep: { id: "nemotron-lightning", label: "Nemotron 3.5 Lightning alone", kind: "open-model", models: [SCREEN_MODEL], note: "One call, direct 3-class label, no criterion reasoning." }, run: directRun(ctx, test, SCREEN_MODEL) },
    { rep: { id: "nemotron-super", label: "Nemotron 3 Super 120B alone", kind: "open-model", models: [SUPER_MODEL], note: "One call, direct 3-class label, no criterion reasoning." }, run: directRun(ctx, test, SUPER_MODEL) },
    { rep: { id: "gpt-oss-120b", label: "gpt-oss-120b alone (open comparison)", kind: "open-model", models: [GPT_OSS_MODEL], note: "One call, direct 3-class label." }, run: directRun(ctx, test, GPT_OSS_MODEL) },
    { rep: { id: "cascade-default", label: "Nemotron cascade, before calibration", kind: "open-cascade", models: ["Qwen/Qwen3-Embedding-8B", SCREEN_MODEL, SUPER_MODEL], note: "Production defaults: pre-filter on, base criterion prompt, no embedding gate." }, run: cascadeRun(ctx, test, DEFAULT_CASCADE) },
    { rep: { id: "cascade", label: "Nemotron cascade (calibrated on TREC 2021)", kind: "open-cascade", models: ["Qwen/Qwen3-Embedding-8B", SCREEN_MODEL, SUPER_MODEL], note: "Embedding gate -> Lightning pre-filter -> Super per-criterion check, settings frozen from the 2021 search.", extra: { params: frozen } }, run: cascadeRun(ctx, test, frozen) },
    hasClaude
      ? { rep: { id: "claude", label: `${claudeId} alone (closed comparison)`, kind: "closed-model", models: [claudeId], note: "Closed model, disclosed. One call, direct 3-class label." }, run: directRun(ctx, test, claudeId) }
      : { rep: { id: "claude", label: "Claude (closed comparison)", kind: "skipped", models: [claudeId], note: "Skipped: ANTHROPIC_API_KEY not set." } },
    { rep: { id: "trialgpt", label: "TrialGPT (GPT-4), published", kind: "published", models: ["gpt-4-0613"], note: "Published reference, different task and metrics (see caveat). Not re-run by us." } },
    ...["T1: fine-tuned on TREC 2021 labels", "T2: fine-tuned on SIGIR 2016", "T3: fine-tuned on distilled criterion reasoning"].map((l, i) => ({ rep: { id: `t${i + 1}`, label: l, kind: "pending" as const, models: [], note: "Pending: offline eval of the trained adapter, filled in later." } })),
  ];

  const samples: Record<string, Sample[]> = {};
  const reports: ConfigReport[] = [];
  for (const d of defs) {
    if (d.run && (!opts.only || opts.only.includes(d.rep.id))) {
      const t0 = performance.now();
      const s = await runConfig(test, opts, d.run);
      samples[d.rep.id] = s;
      d.rep.summary = summarize(s, opts.bootstrap);
      console.log(`${d.rep.id.padEnd(20)} acc ${(d.rep.summary.accuracy.value * 100).toFixed(1)}% F1 ${d.rep.summary.macroF1.value.toFixed(3)} $${d.rep.summary.costPerPatientUsd.toFixed(5)}/patient p50 ${d.rep.summary.latencyP50Ms.toFixed(0)}ms err ${d.rep.summary.errors} (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
    }
    reports.push(d.rep);
  }

  // Zero-shot baselines with the fine-tune prompt (eval/baselines.py --report), full 300-pair set only.
  const zsFile = path.join(ROOT, "eval/baselines/app-configs.json");
  if (!opts.limitPatients && fs.existsSync(zsFile)) reports.splice(reports.findIndex((r) => r.id === "trialgpt"), 0, ...JSON.parse(fs.readFileSync(zsFile, "utf8")));

  const trialgpt = JSON.parse(fs.readFileSync(path.join(ROOT, "eval/datasets/trialgpt.json"), "utf8"));
  const report = {
    generatedAt: new Date().toISOString(),
    stub: Object.values(samples).some((s) => s.some((x) => x.stub)),
    dataset: { test: "TREC CT 2022", pairs: test.pairs.length, patients: test.patients.size, classes: ["not_relevant", "excluded", "eligible"], bootstrap: `${opts.bootstrap} patient-cluster resamples, seeded` },
    settings: { temperature: 0, seed: 0, output: "json_schema (zod), one retry", concurrency: opts.concurrency, cache: "results cached by (stage, model, pair, prompt hash, stub flag)", latencyNote: "Latency = sum of API call times per pair (retries included), measured with up to " + opts.concurrency + " pairs in flight." },
    calibration,
    configs: reports,
    published: { source: trialgpt.source, model: trialgpt.model, ranking: trialgpt.verified.ranking_and_excluding_table2, criterionLevel: trialgpt.verified.criterion_level_matching, caveat: trialgpt.comparability_with_our_300_pair_accuracy_setup },
  };
  fs.writeFileSync(path.join(opts.outDir, "trec.json"), JSON.stringify(report, null, 2));
  writeRaw(opts.outDir, samples);
  return { report, samples };
}

const csvCell = (v: unknown) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
function writeRaw(dir: string, samples: Record<string, Sample[]>) {
  const rows = Object.entries(samples).flatMap(([config, ss]) => ss.map((s) => ({ config, ...s })));
  const cols = ["config", "patientId", "nctId", "label", "pred", "latencyMs", "costUsd", "inputTokens", "outputTokens", "error", "stub"] as const;
  fs.writeFileSync(path.join(dir, "trec-pairs.jsonl"), rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "trec-pairs.csv"), [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell((r as Record<string, unknown>)[c])).join(","))].join("\n") + "\n");
  const rep = JSON.parse(fs.readFileSync(path.join(dir, "trec.json"), "utf8"));
  const sc = ["config", "kind", "n", "accuracy", "acc_lo", "acc_hi", "macro_f1", "f1_lo", "f1_hi", "eligible_precision", "eligible_recall", "cost_per_pair_usd", "cost_per_patient_usd", "latency_p50_ms", "latency_p95_ms", "errors"];
  const lines = rep.configs.filter((c: ConfigReport) => c.summary).map((c: ConfigReport) => { const s = c.summary!; return [c.id, c.kind, s.n, s.accuracy.value, s.accuracy.lo, s.accuracy.hi, s.macroF1.value, s.macroF1.lo, s.macroF1.hi, s.eligiblePrecision, s.eligibleRecall, s.costPerPairUsd, s.costPerPatientUsd, s.latencyP50Ms, s.latencyP95Ms, s.errors].map(csvCell).join(","); });
  fs.writeFileSync(path.join(dir, "trec-summary.csv"), [sc.join(","), ...lines].join("\n") + "\n");
}

function parseArgs(argv: string[]) {
  const a: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? "true" : argv[++i];
  return a;
}

if (require.main === module || process.argv[1]?.endsWith("eval/trec/run.ts")) {
  const a = parseArgs(process.argv.slice(2));
  runEval({
    outDir: path.resolve(ROOT, a.out ?? "public/eval"),
    cacheFile: a["no-cache"] ? null : path.resolve(ROOT, a.cache ?? "eval/results/trec-cache.jsonl"),
    limitPatients: a["limit-patients"] ? Number(a["limit-patients"]) : undefined,
    concurrency: Number(a.concurrency ?? 6),
    recalibrate: !!a.recalibrate,
    bootstrap: Number(a.bootstrap ?? 1000),
    only: a.only?.split(","),
  }).catch((e) => { console.error(e); process.exit(1); });
}
export { sha, CASCADE_PROMPT_HASH };
