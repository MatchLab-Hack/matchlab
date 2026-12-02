/* Eval runner: `npx tsx eval/trec/run.ts` (see README "Eval (TREC CT)"). */
import fs from "fs";
import path from "path";
import { Bm25, bm25Features, bm25Predict, trialDocs, type BmFeatures, type BmParams } from "./bm25";
import { loadSplit, type Pair, type Split } from "./data";
import { accuracy, macroF1, percentile, summarize, type Sample, type Summary } from "./metrics";
import { Cache, CASCADE_PROMPT_HASH, DEFAULT_CASCADE, cascadeDecide, makeCtx, sha, stages, type CascadeParams, type CritOut, type Ctx, type Variant } from "./pipeline";
import { closedKeyPresent } from "./closed";
import { runPairOrchestrated, type OrchPairConfig } from "../../engine/orchestrator";
import { CLAUDE_MODEL, GPT_OSS_MODEL, isStubMode, MODELS, pool, SCREEN_MODEL, SUPER_MODEL, SUPER_VL, TEACHER_DEEPSEEK, TEACHER_ULTRA, getModel } from "./deps";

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
  kind: "no-model" | "teacher" | "open-model" | "open-cascade" | "closed-model" | "published" | "pending" | "skipped";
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
interface Raw { label: number; cos: number; verdict: Record<"think" | "nothink", "likely" | "unlikely">; crit: Record<Variant, CritOut[]> }
const verdictFor = (r: Raw, p: CascadeParams) => (p.screen === "off" ? undefined : r.verdict[p.screen]);

export interface Calibration {
  split: "TREC CT 2021";
  testedOn: "TREC CT 2022";
  trainingUsed: false;
  startedAt: string;
  wallClockSeconds: number;
  wallClockMinutes: number;
  llmCostUsd: number;
  calibPairs: number;
  calibFailedPairs: number;
  calibPatients: number;
  stub: boolean;
  cachedStageCalls: number;
  searchSpace: string;
  bm25: { params: { relMin: number; excMin: number | null }; macroF1: number; accuracy: number };
  embedOnly: { params: CascadeParams; macroF1: number; accuracy: number };
  noThink: { params: CascadeParams; macroF1: number; accuracy: number };
  cascade: { params: CascadeParams; macroF1: number; accuracy: number; defaultMacroF1: number; defaultAccuracy: number; variantMacroF1: Record<string, number> };
  topGrid: { params: CascadeParams; macroF1: number; accuracy: number }[];
}

export function candidateGrid(cosines: number[]): CascadeParams[] {
  const taus = [-1, ...[10, 20, 30, 40].map((q) => percentile(cosines, q))];
  const out: CascadeParams[] = [];
  for (const embedTau of taus) for (const screen of ["off", "think", "nothink"] as const) for (const variant of ["base", "absence"] as Variant[]) for (const minMetFrac of [0, 0.25, 0.5, 0.7]) for (const inclViolatedLabel of [0, 1] as const) out.push({ embedTau, screen, variant, minMetFrac, inclViolatedLabel });
  return out;
}

const rank = (x: string) => (x === "nothink" ? 0 : x === "off" ? 1 : 2);
export function pickBest(raws: Raw[], grid: CascadeParams[]) {
  const y = raws.map((r) => r.label);
  const scored = grid.map((p) => {
    const pred = raws.map((r) => cascadeDecide(p, r.cos, verdictFor(r, p), r.crit[p.variant]));
    return { params: p, macroF1: macroF1(y, pred), accuracy: accuracy(y, pred) };
  });
  // best macro-F1; ties (within 0.005) prefer stronger gating (cheaper), then the screen on
  scored.sort((a, b) => (Math.abs(b.macroF1 - a.macroF1) > 0.005 ? b.macroF1 - a.macroF1 : b.params.embedTau - a.params.embedTau || rank(a.params.screen) - rank(b.params.screen)));
  return scored;
}

async function calibrate(opts: Options, ctx: Ctx): Promise<Calibration> {
  const t0 = performance.now();
  const split = loadSplit("trec2021", opts.limitPatients);
  const hits0 = ctx.cache.hits;
  let cost = 0;
  let failed = 0;
  const raws0 = await pool(split.pairs, opts.concurrency, async (p): Promise<Raw | null> => {
    try {
    const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
    const [e, sc, sn, cb, ca] = await Promise.all([s.embed(), s.screen(SCREEN_MODEL, true), s.screen(SCREEN_MODEL, false), s.criteria(SUPER_MODEL, "base"), s.criteria(SUPER_MODEL, "absence")]);
    cost += e.costUsd + sc.costUsd + sn.costUsd + cb.costUsd + ca.costUsd;
    return { label: p.label, cos: e.out, verdict: { think: sc.out, nothink: sn.out }, crit: { base: cb.out, absence: ca.out } };
    } catch (err) { failed++; console.warn(`calibration pair ${p.patientId}/${p.nctId} failed: ${err instanceof Error ? err.message : err}`); return null; }
  });
  const raws = raws0.filter((r): r is Raw => !!r);
  const bm = tuneBm25(split);
  const grid = candidateGrid(raws.map((r) => r.cos));
  const scored = pickBest(raws, grid);
  const best = scored[0];
  const bestOff = scored.find((x) => x.params.screen === "off")!;
  const bestNoThink = scored.find((x) => x.params.screen === "nothink")!;
  const y = raws.map((r) => r.label);
  const def = raws.map((r) => cascadeDecide(DEFAULT_CASCADE, r.cos, verdictFor(r, DEFAULT_CASCADE), r.crit.base));
  const variantMacroF1: Record<string, number> = {};
  for (const v of ["base", "absence"] as Variant[]) variantMacroF1[v] = Math.max(...scored.filter((x) => x.params.variant === v).map((x) => x.macroF1));
  const secs = (performance.now() - t0) / 1000;
  return {
    split: "TREC CT 2021", testedOn: "TREC CT 2022", trainingUsed: false,
    startedAt: new Date().toISOString(),
    wallClockSeconds: Math.round(secs * 10) / 10, wallClockMinutes: Math.round((secs / 60) * 100) / 100,
    llmCostUsd: cost,
    calibPairs: raws.length, calibFailedPairs: failed, calibPatients: split.patients.size,
    stub: [SCREEN_MODEL, SUPER_MODEL].some(isStubMode),
    cachedStageCalls: ctx.cache.hits - hits0,
    searchSpace: `${grid.length} cascade settings (embedding gate x pre-filter off/reasoning/no-reasoning x 2 criterion prompts x met-fraction x inclusion-fail label) + BM25 threshold grid; selection = macro-F1 on 2021 only`,
    bm25: { params: { relMin: bm.params.relMin, excMin: Number.isFinite(bm.params.excMin) ? bm.params.excMin : null }, macroF1: bm.macroF1, accuracy: bm.accuracy },
    embedOnly: { params: bestOff.params, macroF1: bestOff.macroF1, accuracy: bestOff.accuracy },
    noThink: { params: bestNoThink.params, macroF1: bestNoThink.macroF1, accuracy: bestNoThink.accuracy },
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

const directRun = (ctx: Ctx, split: Split, model: string, think = true): PairRun => async (p) => {
  const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
  const r = await s.direct(model, [], think);
  return { pred: r.out, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: r.inputTokens, outputTokens: r.outputTokens, stub: r.stub };
};

const cascadeRun = (ctx: Ctx, split: Split, prm: CascadeParams, fewShot = false, criteriaModel = SUPER_MODEL, criteriaThink = true): PairRun => async (p) => {
  const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
  const a = acc();
  const e = await s.embed(); add(a, e);
  let verdict: "likely" | "unlikely" | undefined, crit: CritOut[] | undefined;
  if (e.out >= prm.embedTau) {
    if (prm.screen !== "off") { const sc = await s.screen(SCREEN_MODEL, prm.screen === "think"); add(a, sc); verdict = sc.out; }
    if (!(prm.screen !== "off" && verdict === "unlikely")) {
      let shots: string[] = [];
      if (fewShot) { const f = await s.shots(); add(a, f); shots = f.out; }
      const c = await s.criteria(criteriaModel, prm.variant, shots, criteriaThink); add(a, c); crit = c.out;
    }
  }
  return { pred: cascadeDecide(prm, e.out, verdict, crit), ...a };
};

const directFsRun = (ctx: Ctx, split: Split, model: string): PairRun => async (p) => {
  const s = stages(ctx, split.name, p.patientId, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!);
  const f = await s.shots();
  const r = await s.direct(model, f.out);
  const a = acc(); add(a, f); add(a, r);
  return { pred: r.out, ...a };
};

const CLOSED_NOTE = "Closed model, disclosed, eval runner only (never in the app). Newest closed models reject temperature, so this row is not temperature-0 pinned. ";
// [row id, model id, label, per 1M tokens in/out, price note, enabled by env]
function closedDefs(ctx: Ctx, test: Split): { rep: ConfigReport; run?: PairRun }[] {
  const rows: [string, string, string, number, number, string][] = [
    ["claude", process.env.ANTHROPIC_MODEL || CLAUDE_MODEL, "Claude Sonnet 5.5", 3, 15, "Price $3/$15 per 1M tokens."],
    ["claude-opus", OPUS_MODEL, "Claude Opus 5.5 (upper bound)", 5, 25, "Price assumed $5/$25 per 1M tokens (unverified)."],
    ["gpt-sol", "gpt-6.2-sol", "GPT-6.2 Sol", 5, 20, "Price assumed $5/$20 per 1M tokens (unverified)."],
    ["gpt-sol-healthcare", "gpt-6.2-sol-healthcare", "GPT-6.2 Sol Healthcare (medically specialised)", 5, 20, "Price assumed $5/$20 per 1M tokens (unverified)."],
    ["gpt-astra", "gpt-6.2-astra", "GPT-6.2 Astra (cheap closed variant)", 0.5, 2, "Price assumed $0.5/$2 per 1M tokens (unverified)."],
  ];
  const on = (process.env.ELIGO_CLOSED ?? "claude").split(",");
  const out: { rep: ConfigReport; run?: PairRun }[] = [];
  for (const [id, model, label, i, o, price] of rows) {
    if (!on.includes(id)) continue;
    if (!closedKeyPresent(model)) { out.push({ rep: { id, label: `${label}: closed, comparison only`, kind: "skipped", models: [model], note: "Skipped: no API key in the environment." } }); continue; }
    ensureClaudeModel(model, i, o);
    out.push({ rep: { id, label: `${label}: closed, comparison only`, kind: "closed-model", models: [model], note: CLOSED_NOTE + price }, run: directRun(ctx, test, model) });
  }
  if (!out.length) out.push({ rep: { id: "claude", label: "Closed model (Claude / GPT)", kind: "skipped", models: [], note: "Skipped: no closed rows enabled (set ELIGO_CLOSED)." } });
  return out;
}
// Agent mode rows (engine/orchestrator): only with ELIGO_AGENT=triage,specialists,orchestrated (or "all"), so routine reruns cost nothing extra.
const AGENT_ROWS: [OrchPairConfig, string, string][] = [
  ["triage", "MatchLab triage specialist alone (Qwen3-8B, fine-tuned on Token Factory)", "Specialist A, one call per pair, its 3-class label (the product reads it as relevant / not relevant). Stand-in Nemotron Lightning when MATCHLAB_TRIAGE_URL is unset."],
  ["specialists", "Specialists only: triage -> eligibility judge", "Triage drops not-relevant pairs (confidence >= 0.9), the judge decides eligible vs excluded on the rest; no Nemotron."],
  ["nemotron", "Nemotron check alone, agent-mode code path (baseline for the row below)", "The deep_check tool alone on every pair: the product's Nemotron logic (hybrid: Super 120B direct verdict + criterion breakdown), no specialists."],
  ["orchestrated", "Orchestrator + subagents: triage -> judge -> Nemotron check (agent mode)", "Exactly the agent-mode decision logic: triage gate, judge, then the product's Nemotron check (hybrid: Super 120B direct verdict + criterion breakdown) decides; disagreements only add a nurse question."],
];
function agentDefs(test: Split): { rep: ConfigReport; run?: PairRun; product?: boolean }[] {
  const on = (process.env.ELIGO_AGENT ?? "").split(",").filter(Boolean);
  return AGENT_ROWS.filter(([c]) => on.includes(c) || on.includes("all")).map(([config, label, note]) => ({
    rep: { id: `agent-${config}`, label, kind: "open-cascade" as const, models: [], note },
    product: config === "orchestrated",
    run: async (p: Pair) => {
      const r = await runPairOrchestrated(config, test.patients.get(p.patientId)!, test.trials.get(p.nctId)!);
      if (r.error && r.score === 0 && r.costUsd === 0) throw new Error(r.error);
      return { pred: r.label, costUsd: r.costUsd, latencyMs: r.latencyMs, inputTokens: 0, outputTokens: 0, stub: r.stub };
    },
  }));
}

const OPUS_MODEL = process.env.ANTHROPIC_OPUS_MODEL || "claude-opus-5-5";
function ensureClaudeModel(id: string, inPer1M: number, outPer1M: number): string {
  if (!getModel(id)) { const base = getModel(CLAUDE_MODEL)!; MODELS.push({ ...base, provider: id.startsWith("claude") ? "anthropic" : "openai", id, label: `${id} (closed, comparison only)`, inputPer1M: inPer1M, outputPer1M: outPer1M }); }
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
  const frozen = calibration.cascade.params;
  const OPEN_CASCADE = ["Qwen/Qwen3-Embedding-8B", SCREEN_MODEL, SUPER_MODEL];
  const ND: CascadeParams = { ...DEFAULT_CASCADE, screen: "nothink" };

  type Def = { rep: ConfigReport; run?: PairRun; product?: boolean };
  const defs: Def[] = [
    { rep: { id: "bm25", label: "No model: BM25 keyword match", kind: "no-model", models: [], note: "Okapi BM25 of the patient note against the trial text; two thresholds tuned on TREC 2021 (relevance, exclusion-section overlap)." }, run: async (p) => {
      const t0 = performance.now();
      const f = bm25Features(bmIndex, test.patients.get(p.patientId)!, test.trials.get(p.nctId)!);
      return { pred: bm25Predict(f, bmParams), latencyMs: performance.now() - t0, costUsd: 0, inputTokens: 0, outputTokens: 0, stub: false };
    } },
    { rep: { id: "nemotron-lightning", label: "Nemotron 3.5 Lightning alone", kind: "open-model", models: [SCREEN_MODEL], note: "One call, direct 3-class label, no criterion reasoning." }, run: directRun(ctx, test, SCREEN_MODEL), product: true },
    { rep: { id: "nemotron-super", label: "Nemotron 3 Super 120B alone (live product model)", kind: "open-model", models: [SUPER_MODEL], note: "One call, direct 3-class label, no criterion reasoning." }, run: directRun(ctx, test, SUPER_MODEL), product: true },
    { rep: { id: "super-nothink", label: "Nemotron Super alone, thinking off", kind: "open-model", models: [SUPER_MODEL], note: "Same prompt as Super alone, reasoning disabled (chat_template_kwargs.enable_thinking=false), 1500 token budget." }, run: directRun(ctx, test, SUPER_MODEL, false), product: true },
    { rep: { id: "cascade-demo", label: "Demo config: embedding + Lightning (no thinking) + Super criterion check (thinking off)", kind: "open-cascade", models: OPEN_CASCADE, note: "What the live demo runs: per-criterion check with Super reasoning disabled. Compare with the thinking-on row." }, run: cascadeRun(ctx, test, ND, false, SUPER_MODEL, false), product: true },
    { rep: { id: "super-fewshot", label: "Nemotron Super alone + dynamic few-shot", kind: "open-model", models: [SUPER_MODEL, "Qwen/Qwen3-Embedding-8B"], note: "Direct label with the 3 most similar labelled TREC 2021 cases in the prompt (retrieved with Qwen3-Embedding-8B). No training." }, run: directFsRun(ctx, test, SUPER_MODEL), product: true },
    { rep: { id: "super-vl", label: "Nemotron 3.5 Super VL alone (text input)", kind: "open-model", models: [SUPER_VL], note: "NVIDIA side-challenge model. One call, direct 3-class label, text only, same prompt and schema as Super." }, run: directRun(ctx, test, SUPER_VL), product: true },
    { rep: { id: "cascade-vl", label: "Calibrated pipeline with Nemotron 3.5 Super VL as criterion check", kind: "open-cascade", models: ["Qwen/Qwen3-Embedding-8B", SUPER_VL], note: "Same frozen settings as the calibrated pipeline; the per-criterion check runs on Super VL instead of Super.", extra: { params: frozen } }, run: cascadeRun(ctx, test, frozen, false, SUPER_VL), product: true },
    { rep: { id: "gpt-oss-120b", label: "gpt-oss-120b alone (open comparison)", kind: "open-model", models: [GPT_OSS_MODEL], note: "One call, direct 3-class label." }, run: directRun(ctx, test, GPT_OSS_MODEL) },
    { rep: { id: "teacher-ultra", label: "Teacher T3b: NVIDIA Nemotron Ultra 550B", kind: "teacher", models: [TEACHER_ULTRA], note: "Large Nemotron used as teacher for distillation. One call, direct 3-class label. Not the live product." }, run: directRun(ctx, test, TEACHER_ULTRA) },
    { rep: { id: "teacher-deepseek", label: "Teacher T4: DeepSeek V4.1 Flash", kind: "teacher", models: [TEACHER_DEEPSEEK], note: "Teacher for distillation run T4. One call, direct 3-class label. Not Nemotron, not the live product." }, run: directRun(ctx, test, TEACHER_DEEPSEEK) },
    { rep: { id: "cascade-default", label: "Embedding + Lightning (reasoning on) + Super, uncalibrated", kind: "open-cascade", models: OPEN_CASCADE, note: "First version: pre-filter with Lightning thinking, base criterion prompt, no embedding gate." }, run: cascadeRun(ctx, test, DEFAULT_CASCADE), product: true },
    { rep: { id: "cascade-nothink", label: "Embedding + Lightning (reasoning off) + Super", kind: "open-cascade", models: OPEN_CASCADE, note: "Pre-filter with Lightning reasoning disabled, small token budget; Super checks each criterion." }, run: cascadeRun(ctx, test, ND), product: true },
    { rep: { id: "cascade-nothink-fewshot", label: "Embedding + Lightning (reasoning off) + Super + dynamic few-shot", kind: "open-cascade", models: OPEN_CASCADE, note: "Same as above, plus the 3 most similar labelled TREC 2021 cases in the criterion prompt (no training)." }, run: cascadeRun(ctx, test, ND, true), product: true },
    { rep: { id: "embed-only", label: "Embedding gate + Super (no Lightning)", kind: "open-cascade", models: ["Qwen/Qwen3-Embedding-8B", SUPER_MODEL], note: "Qwen3-Embedding similarity gate (threshold calibrated on 2021) removes clear misses, Super checks the rest.", extra: { params: calibration.embedOnly.params } }, run: cascadeRun(ctx, test, calibration.embedOnly.params), product: true },
    { rep: { id: "cascade", label: "Calibrated pipeline (best settings found on TREC 2021)", kind: "open-cascade", models: OPEN_CASCADE, note: "Gate, pre-filter mode, prompt and thresholds frozen from the 2021 search.", extra: { params: frozen } }, run: cascadeRun(ctx, test, frozen), product: true },
    ...agentDefs(test),
    ...closedDefs(ctx, test),
    { rep: { id: "trialgpt", label: "TrialGPT (GPT-4), published", kind: "published", models: ["gpt-4-0613"], note: "Published reference, different task and metrics (see caveat). Not re-run by us." } },
    { rep: { id: "student-ft", label: "Student: Qwen3-Nemotron-32B-RLBFF fine-tuned (teacher DeepSeek-V4.1-Flash)", kind: "pending", models: [], note: "Pending: results file from the training track (see eval/README.md, Adding external results)." } },
  ];

  const samples: Record<string, Sample[]> = {};
  const reports: ConfigReport[] = [];
  // --only: keep previous results of the configs not re-run (same outDir)
  const prevReport = fs.existsSync(path.join(opts.outDir, "trec.json")) ? JSON.parse(fs.readFileSync(path.join(opts.outDir, "trec.json"), "utf8")) : null;
  if (opts.only && prevReport && !opts.limitPatients) {
    const prevSamples = new Map<string, Sample[]>();
    for (const l of fs.readFileSync(path.join(opts.outDir, "trec-pairs.jsonl"), "utf8").split("\n")) if (l.trim()) { const r = JSON.parse(l); (prevSamples.get(r.config) ?? prevSamples.set(r.config, []).get(r.config)!).push(r); }
    for (const d of defs) {
      const pc = prevReport.configs.find((c: ConfigReport) => c.id === d.rep.id);
      if (d.run && !opts.only.includes(d.rep.id) && pc?.summary && prevSamples.has(d.rep.id)) { d.rep.summary = pc.summary; samples[d.rep.id] = prevSamples.get(d.rep.id)!; }
    }
  }
  await Promise.all(defs.map(async (d) => {
    if (!d.run || (opts.only && !opts.only.includes(d.rep.id))) return;
    const t0 = performance.now();
    const s = await runConfig(test, opts, d.run);
    samples[d.rep.id] = s;
    d.rep.summary = summarize(s, opts.bootstrap);
    console.log(`${d.rep.id.padEnd(24)} acc ${(d.rep.summary.accuracy.value * 100).toFixed(1)}% F1 ${d.rep.summary.macroF1.value.toFixed(3)} $${d.rep.summary.costPerPatientUsd.toFixed(5)}/patient p50 ${d.rep.summary.latencyP50Ms.toFixed(0)}ms p95 ${d.rep.summary.latencyP95Ms.toFixed(0)}ms err ${d.rep.summary.errors} (${((performance.now() - t0) / 1000).toFixed(1)}s)`);
  }));
  // External results (e.g. the training track): eval/external/<id>.jsonl + <id>.meta.json, same per-pair format as public/eval/trec-pairs.jsonl
  const extDir = path.join(ROOT, "eval/external");
  const truth = new Map(test.pairs.map((p) => [`${p.patientId}|${p.nctId}`, p.label]));
  for (const d of defs) {
    const f = path.join(extDir, `${d.rep.id}.jsonl`), m = path.join(extDir, `${d.rep.id}.meta.json`);
    if (d.run || !fs.existsSync(f)) continue;
    const meta = fs.existsSync(m) ? JSON.parse(fs.readFileSync(m, "utf8")) : {};
    const ext: Sample[] = fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)).map((r) => ({ patientId: String(r.patientId), nctId: String(r.nctId), label: truth.get(`${r.patientId}|${r.nctId}`) ?? -1, pred: Number(r.pred), latencyMs: Number(r.latencyMs ?? 0), costUsd: Number(r.costUsd ?? 0), inputTokens: Number(r.inputTokens ?? 0), outputTokens: Number(r.outputTokens ?? 0), error: r.error, stub: false })).filter((r) => r.label >= 0);
    if (ext.length < test.pairs.length) console.warn(`external ${d.rep.id}: only ${ext.length}/${test.pairs.length} pairs, missing pairs count as errors`);
    const got = new Set(ext.map((r) => `${r.patientId}|${r.nctId}`));
    for (const p of test.pairs) if (!got.has(`${p.patientId}|${p.nctId}`)) ext.push({ patientId: p.patientId, nctId: p.nctId, label: p.label, pred: -1, latencyMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, error: "missing", stub: false });
    samples[d.rep.id] = ext;
    d.rep.kind = meta.kind ?? "open-model";
    d.rep.label = meta.label ?? d.rep.label;
    d.rep.models = meta.models ?? [];
    d.rep.note = meta.note ?? "External results file.";
    d.rep.summary = summarize(ext, opts.bootstrap);
  }
  for (const d of defs) reports.push(d.rep);

  const superCost = defs.find((d) => d.rep.id === "nemotron-super")?.rep.summary?.costPerPatientUsd;
  for (const d of defs) {
    if (d.rep.kind === "open-cascade" && d.rep.summary && superCost !== undefined && d.rep.summary.costPerPatientUsd > superCost) d.rep.note += " NOTE: costs more per patient than Super alone, so it is not a cost saver.";
  }
  const prod = defs.filter((d) => d.product && d.rep.summary).map((d) => d.rep);
  prod.sort((a, b) => (Math.abs(b.summary!.macroF1.value - a.summary!.macroF1.value) > 0.005 ? b.summary!.macroF1.value - a.summary!.macroF1.value : a.summary!.costPerPatientUsd - b.summary!.costPerPatientUsd));
  const bestProduct = prod[0]?.id ?? null;

  const trialgpt = JSON.parse(fs.readFileSync(path.join(ROOT, "eval/datasets/trialgpt.json"), "utf8"));
  const report = {
    generatedAt: new Date().toISOString(),
    stub: Object.values(samples).some((s) => s.some((x) => x.stub)),
    dataset: { test: "TREC CT 2022", pairs: test.pairs.length, patients: test.patients.size, classes: ["not_relevant", "excluded", "eligible"], bootstrap: `${opts.bootstrap} patient-cluster resamples, seeded` },
    settings: { temperature: 0, seed: 0, output: "json_schema (zod), one retry", concurrency: opts.concurrency, cache: "results cached by (stage, model, pair, prompt hash, stub flag)", latencyNote: "Latency = sum of API call times per pair (retries included), measured with up to " + opts.concurrency + " pairs in flight." },
    calibration,
    bestProduct,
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
