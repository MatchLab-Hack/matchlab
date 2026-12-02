/**
 * MatchLab benchmark: `npm run bench` (all rows, cached answers reused) or `npm run bench -- --only super-vl,claude-sonnet`.
 * Flags: --only ids, --report (no API calls, rebuild bench.json from the answer files), --limit N (first N pairs, smoke run),
 *        --concurrency N (per row, default 8).
 * Answer files = cache = raw download: public/eval/raw/<row>.jsonl (one line per pair, full model answer included).
 * Output: public/eval/bench.json (leaderboard, CIs, significance, ablation, faithfulness, leak check), eval/budget.json.
 */
import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { criteriaOf, LABEL_OF, loadTest, PROTOCOLS, ROOT, type Pair, type Protocol, type ProtocolId, type TestSet } from "./protocol";
import { BudgetGuard, callModel, costOf, PRICES, priceOf, PROTOCOL_NOTES, providerOf, type Provider } from "./providers";
import { accuracy, B, ci, clusterDraws, confusion, macroF1, mcnemar, pairedDiff, percentile, perClass, SEED, type Item } from "./stats";
import { ROWS, REFERENCE_ROW, COMPARISONS, ABLATIONS, CONFIGS_TRIED, type RowDef } from "./rows";

export const RAW_DIR = path.join(ROOT, "public/eval/raw");
const OUT = path.join(ROOT, "public/eval/bench.json");
const MAX_TOKENS = 16000;
export const promptSha = (p: ProtocolId) => createHash("sha256").update(PROTOCOLS[p].system).digest("hex").slice(0, 12);

export interface Answer {
  patientId: string;
  nctId: string;
  label: number;
  pred: number; // -1 invalid
  verdict: string | null;
  invalid?: "api_error" | "truncated" | "unparseable" | "refusal" | "missing";
  finish?: string | null;
  latencyMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  attempts?: number;
  error?: string;
  content?: string | null;
  promptSha?: string;
  source?: string;
}

const readJsonl = <T>(f: string): T[] => (fs.existsSync(f) ? fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : []);
const pairKey = (a: { patientId: string; nctId: string }) => `${a.patientId}|${a.nctId}`;

/** Bounded concurrency shared per provider so parallel rows do not trip rate limits. */
const LIMITS: Record<Provider, number> = { nebius: 40, anthropic: 8, openai: 16 };
const inFlight: Record<Provider, number> = { nebius: 0, anthropic: 0, openai: 0 };
const waiters: Record<Provider, (() => void)[]> = { nebius: [], anthropic: [], openai: [] };
async function slot<T>(p: Provider, fn: () => Promise<T>): Promise<T> {
  while (inFlight[p] >= LIMITS[p]) await new Promise<void>((r) => waiters[p].push(r));
  inFlight[p]++;
  try { return await fn(); } finally { inFlight[p]--; waiters[p].shift()?.(); }
}

export function classify(proto: Protocol, content: string | null, finish: string | null, error?: string): Pick<Answer, "pred" | "verdict" | "invalid"> {
  if (error) return { pred: -1, verdict: null, invalid: "api_error" };
  const v = proto.parse(content);
  if (v) return { pred: LABEL_OF[v], verdict: v };
  return { pred: -1, verdict: null, invalid: finish === "length" ? "truncated" : finish === "refusal" ? "refusal" : "unparseable" };
}

async function runSharedRow(row: RowDef, test: TestSet, pairs: Pair[], guard: BudgetGuard, concurrency: number, dir = RAW_DIR) {
  const src = row.source;
  if (src.type !== "shared") return;
  const file = path.join(dir, `${row.id}.jsonl`);
  const proto = PROTOCOLS[src.protocol];
  const sha = promptSha(src.protocol);
  const have = new Map(readJsonl<Answer>(file).filter((a) => !a.error && a.promptSha === sha).map((a) => [pairKey(a), a]));
  const todo = pairs.filter((p) => !have.has(pairKey(p)));
  const prov = providerOf(src.model);
  if (!todo.length) return;
  if (prov === "anthropic" && !process.env.ANTHROPIC_API_KEY) { console.warn(`${row.id}: no ANTHROPIC_API_KEY, skipped`); return; }
  if (prov === "openai" && !process.env.OPENAI_API_KEY) { console.warn(`${row.id}: no OPENAI_API_KEY, skipped`); return; }
  if (prov === "nebius" && !process.env.NEBIUS_API_KEY) { console.warn(`${row.id}: no NEBIUS_API_KEY, skipped`); return; }
  if (!priceOf(src.model)) throw new Error(`no price for ${src.model}: add it to PRICES before running`);
  console.log(`${row.id}: ${pairs.length} pairs, ${have.size} cached, ${todo.length} to run`);
  let i = 0, done = 0, stopped = "";
  const worker = async () => {
    while (i < todo.length && !stopped) {
      const p = todo[i++];
      try { guard.check(prov); } catch (e) { stopped = (e as Error).message; break; }
      const user = (src.prefix ? await src.prefix(p, test) : "") + proto.user(test.patients.get(p.patientId)!, test.trials.get(p.nctId)!);
      const r = await slot(prov, () => callModel(src.model, proto.system, user, { maxTokens: MAX_TOKENS, thinking: src.thinking, extra: src.extra }));
      const costUsd = costOf(src.model, r.inputTokens, r.outputTokens) + (src.extraCost ?? 0);
      guard.add(prov, costUsd);
      const a: Answer = { patientId: p.patientId, nctId: p.nctId, label: p.label, ...classify(proto, r.content, r.finish, r.error), finish: r.finish, latencyMs: r.latencyMs, costUsd, inputTokens: r.inputTokens, outputTokens: r.outputTokens, attempts: r.attempts, ...(r.error ? { error: r.error } : {}), content: r.content, promptSha: sha, source: `npm run bench, ${new Date().toISOString().slice(0, 10)}` };
      fs.appendFileSync(file, JSON.stringify(a) + "\n");
      if (++done % 25 === 0) console.log(`  ${row.id}: ${done}/${todo.length} ($${guard.providerTotal(prov).toFixed(2)} ${prov})`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  guard.save();
  if (stopped) console.warn(`${row.id}: STOPPED - ${stopped}`);
}

/** Latest answer per pair (later lines win; an error line never replaces a valid answer). */
export function loadAnswers(id: string, pairs: Pair[]): { answers: Answer[]; coverage: number } | null {
  const file = path.join(RAW_DIR, `${id}.jsonl`);
  if (!fs.existsSync(file)) return null;
  const m = new Map<string, Answer>();
  for (const a of readJsonl<Answer>(file)) { const k = pairKey(a); const prev = m.get(k); if (!prev || prev.error || !a.error) m.set(k, a); }
  let got = 0;
  const answers = pairs.map((p) => {
    const a = m.get(pairKey(p));
    if (a) { got++; return { ...a, label: p.label }; }
    return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred: -1, verdict: null, invalid: "missing" as const, latencyMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 };
  });
  return { answers, coverage: got / pairs.length };
}

const r4 = (x: number) => Math.round(x * 10000) / 10000;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });

function metrics(ans: Answer[], draws: string[][]) {
  const items: Item[] = ans.map((a) => ({ patientId: a.patientId, label: a.label, pred: a.pred }));
  const patients = new Set(ans.map((a) => a.patientId)).size;
  const answered = ans.filter((a) => a.invalid !== "missing" && a.invalid !== "api_error");
  const lat = answered.map((a) => a.latencyMs).filter((x) => x > 0);
  const cost = ans.reduce((s, a) => s + (a.costUsd || 0), 0);
  const inv = (k: string) => ans.filter((a) => a.invalid === k).length;
  // per-patient latency = sum of that patient's pair latencies (sequential), only when every pair has a latency
  const byPat = new Map<string, number>();
  for (const a of answered) byPat.set(a.patientId, (byPat.get(a.patientId) ?? 0) + a.latencyMs);
  return {
    n: ans.length,
    patients,
    accuracy: ciR(ci(items, accuracy, draws)),
    macroF1: ciR(ci(items, macroF1, draws)),
    perClass: perClass(items).map((c) => ({ precision: r4(c.precision), recall: r4(c.recall), f1: r4(c.f1), support: c.support })),
    confusion: confusion(items),
    invalid: { rate: r4(ans.filter((a) => a.pred < 0).length / ans.length), apiErrors: inv("api_error"), truncated: inv("truncated"), unparseable: inv("unparseable"), refusals: inv("refusal"), missing: inv("missing") },
    costTotalUsd: r4(cost),
    costPerPatientUsd: patients ? cost / patients : 0,
    costPer1kPairsUsd: ans.length ? (cost / ans.length) * 1000 : 0,
    latencyP50Ms: Math.round(percentile(lat, 50)),
    latencyP95Ms: Math.round(percentile(lat, 95)),
    tokensIn: ans.reduce((s, a) => s + (a.inputTokens || 0), 0),
    tokensOut: ans.reduce((s, a) => s + (a.outputTokens || 0), 0),
  };
}

// ---------- evidence faithfulness: is every quoted "evidence" sentence really in the patient note? ----------
const norm = (s: string) => s.toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").replace(/^[\s"'.]+|[\s"'.]+$/g, "").trim();
function faithfulness(id: string, ans: Answer[], test: TestSet, sample = 50) {
  const all: { patientId: string; nctId: string; criterion: string; status: string; evidence: string; verbatim: boolean }[] = [];
  let answersWithContent = 0;
  for (const a of ans) {
    if (!a.content) continue;
    answersWithContent++;
    const note = norm(test.patients.get(a.patientId) ?? "");
    for (const c of criteriaOf(a.content) ?? []) {
      if (typeof c.evidence !== "string" || !c.evidence.trim()) continue;
      all.push({ patientId: a.patientId, nctId: a.nctId, criterion: String(c.text ?? "").slice(0, 200), status: String(c.status ?? ""), evidence: c.evidence, verbatim: note.includes(norm(c.evidence)) });
    }
  }
  if (!all.length) return null;
  // seeded sample of `sample` quotes for manual inspection on the page; the rate is over ALL quotes
  let s = SEED;
  const pick = [...all].map((x) => ({ x, k: (s = (s * 1103515245 + 12345) >>> 0) })).sort((a, b) => a.k - b.k).slice(0, sample).map((o) => o.x);
  const verb = all.filter((x) => x.verbatim).length;
  return { row: id, answersWithContent, quotes: all.length, verbatim: verb, verbatimRate: r4(verb / all.length), notVerbatimRate: r4(1 - verb / all.length), sample: pick, sampleVerbatimRate: r4(pick.filter((x) => x.verbatim).length / pick.length) };
}

// ---------- leak check: TREC 2021 (calibration / few-shot pool) vs TREC 2022 (test) ----------
function leakCheck(test: TestSet) {
  const cal = loadTest("trec2021");
  const shingles = (t: string) => { const w = norm(t).split(" "); const s = new Set<string>(); for (let i = 0; i + 8 <= w.length; i++) s.add(w.slice(i, i + 8).join(" ")); return s; };
  const calSh = [...cal.patients.values()].map(shingles);
  let maxOverlap = 0;
  for (const t of test.patients.values()) { const a = shingles(t); for (const b of calSh) { let n = 0; for (const x of a) if (b.has(x)) n++; maxOverlap = Math.max(maxOverlap, a.size ? n / a.size : 0); } }
  const testText = new Set([...test.patients.values()].map(norm));
  const exactDup = [...cal.patients.values()].filter((t) => testText.has(norm(t))).length;
  const sharedTrials = [...new Set(cal.pairs.map((p) => p.nctId))].filter((n) => test.trials.has(n));
  const fewshotFile = path.join(ROOT, "data/fewshot.json");
  const fs0 = fs.existsSync(fewshotFile) ? JSON.parse(fs.readFileSync(fewshotFile, "utf8")) : null;
  const pool: { id?: string; text?: string }[] = Array.isArray(fs0) ? fs0 : fs0?.examples ?? fs0?.pool ?? [];
  // a pool example embeds a whole 2021 patient note: flag it if it contains the first 200 chars of any 2022 test note
  const heads = [...testText].map((t) => t.slice(0, 200));
  const poolDup = pool.filter((e) => { const t = norm(String(e.text ?? "")); return heads.some((h) => t.includes(h)); }).length;
  return {
    calibration: { split: "TREC CT 2021", patients: cal.patients.size, pairs: cal.pairs.length },
    test: { split: "TREC CT 2022", patients: test.patients.size, pairs: test.pairs.length },
    exactDuplicatePatientNotes: exactDup,
    maxPatient8gramOverlap: r4(maxOverlap),
    sharedTrialIds: sharedTrials.length,
    sharedTrialIdsNote: sharedTrials.length ? "Same trial text can appear in both years with different patients and labels; no 2022 patient or label is ever shown to a model." : "No trial appears in both splits.",
    fewShotPoolSize: pool.length,
    fewShotPoolPatientsInTest: poolDup,
    verdict: exactDup === 0 && poolDup === 0 && maxOverlap < 0.2 ? "clean: no 2022 test patient appears in the 2021 calibration or few-shot data" : "CHECK: overlap found",
  };
}

/**
 * Compatibility export: public/eval/trec.json in the earlier runner's format, which the landing page reads (bundle.evalReport).
 * Same fair-protocol numbers as bench.json; the demo row keeps the id "super-nothink" the landing looks for.
 * The product-code-path duplicate (pipe-super-nothink) is left out so the landing shows the shared-protocol figure.
 */
function writeLegacyTrecJson(rows: { id: string; label: string; group: string; models: string[]; config: string; status: string; metrics?: ReturnType<typeof metrics> }[], report: { generatedAt: string; dataset: { pairs: number; patients: number }; calibration: unknown }) {
  const file = path.join(ROOT, "public/eval/trec.json");
  const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : {};
  const KIND: Record<string, string> = { "no-model": "no-model", open: "open-model", closed: "closed-model", system: "open-cascade", specialist: "open-model" };
  const configs = rows.filter((r) => r.metrics && r.status === "done" && KIND[r.group] && r.id !== "pipe-super-nothink").map((r) => {
    const m = r.metrics!;
    return {
      id: r.id === REFERENCE_ROW ? "super-nothink" : r.id,
      label: r.id === REFERENCE_ROW ? "Nemotron 3 Super 120B, thinking off (live demo verdict)" : r.group === "closed" ? `${r.label} (closed, comparison only)` : r.label,
      kind: KIND[r.group], models: r.models, note: r.config,
      summary: { n: m.n, patients: m.patients, accuracy: m.accuracy, macroF1: m.macroF1, eligiblePrecision: m.perClass[2].precision, eligibleRecall: m.perClass[2].recall, eligibleF1: m.perClass[2].f1, costPerPairUsd: m.costTotalUsd / m.n, costPerPatientUsd: m.costPerPatientUsd, latencyP50Ms: m.latencyP50Ms, latencyP95Ms: m.latencyP95Ms, errors: Math.round(m.invalid.rate * m.n), stub: false },
    };
  });
  const out = {
    generatedAt: report.generatedAt, stub: false,
    source: "eval/bench (npm run bench), shared protocol A; the full report is public/eval/bench.json",
    dataset: { test: "TREC CT 2022", pairs: report.dataset.pairs, patients: report.dataset.patients, classes: ["not_relevant", "excluded", "eligible"], bootstrap: "1000 patient-cluster resamples, seeded" },
    settings: { temperature: 0, seed: 0, output: "free text, one label regex, no retry on bad answers, no fallback model", latencyNote: "Latency = wall time of the successful API call per pair." },
    calibration: report.calibration ?? prev.calibration ?? null,
    bestProduct: "super-nothink",
    configs,
    published: prev.published ?? null,
  };
  fs.writeFileSync(file, JSON.stringify(out, null, 2) + "\n");
}

function paretoFront(rows: { id: string; cost: number; f1: number }[]) {
  return rows.filter((r) => !rows.some((o) => o !== r && o.cost <= r.cost && o.f1 >= r.f1 && (o.cost < r.cost || o.f1 > r.f1))).map((r) => r.id);
}

function parseArgs(argv: string[]) {
  const a: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? "true" : argv[++i];
  return a;
}

/**
 * Config selection on TREC 2021 only (`--split trec2021 --only a,b`): the same rows and protocol on the 150 calibration
 * pairs, answers in public/eval/raw-calib/, summary in public/eval/calibration-selection.json. Never touches the test set.
 */
async function calibrationSelection(a: Record<string, string>) {
  const cal = loadTest("trec2021");
  const dir = path.join(ROOT, "public/eval/raw-calib");
  fs.mkdirSync(dir, { recursive: true });
  const only = a.only?.split(",") ?? [];
  const guard = new BudgetGuard();
  const rows = ROWS.filter((r) => r.source.type === "shared" && only.includes(r.id));
  if (!a.report) await Promise.all(rows.map((r) => runSharedRow(r, cal, cal.pairs, guard, Number(a.concurrency ?? 8), dir)));
  guard.save();
  const draws = clusterDraws([...new Set(cal.pairs.map((p) => p.patientId))].sort());
  const items = new Map<string, (Item & { nctId: string })[]>();
  const summary = rows.map((r) => {
    const m = new Map(readJsonl<Answer>(path.join(dir, `${r.id}.jsonl`)).map((x) => [pairKey(x), x]));
    const it = cal.pairs.map((p) => ({ patientId: p.patientId, nctId: p.nctId, label: p.label, pred: m.get(pairKey(p))?.pred ?? -1 }));
    items.set(r.id, it);
    const cost = [...m.values()].reduce((s, x) => s + (x.costUsd || 0), 0);
    return { id: r.id, label: r.label, n: it.length, answered: m.size, macroF1: ciR(ci(it, macroF1, draws)), accuracy: ciR(ci(it, accuracy, draws)), invalidRate: r4(it.filter((x) => x.pred < 0).length / it.length), costUsd: r4(cost) };
  });
  summary.sort((x, y) => y.macroF1.value - x.macroF1.value);
  const winner = summary[0];
  const vs = summary.slice(1).map((s) => { const d = pairedDiff(items.get(winner.id)!, items.get(s.id)!, macroF1, draws); return { a: winner.id, b: s.id, deltaMacroF1: { value: r4(d.delta), lo: r4(d.lo), hi: r4(d.hi), p: r4(d.p) }, mcnemar: mcnemar(items.get(winner.id)!, items.get(s.id)!) }; });
  const out = { split: "TREC CT 2021 (calibration, 150 pairs, 30 patients)", purpose: "choose the configuration per model family without looking at the 2022 test set", protocol: "A", rows: summary, winner: winner.id, comparisons: vs, generatedAt: new Date().toISOString() };
  fs.writeFileSync(path.join(ROOT, "public/eval/calibration-selection.json"), JSON.stringify(out, null, 1) + "\n");
  for (const s of summary) console.log(`${s.id.padEnd(28)} F1 ${s.macroF1.value.toFixed(3)} [${s.macroF1.lo.toFixed(3)},${s.macroF1.hi.toFixed(3)}] acc ${(s.accuracy.value * 100).toFixed(1)} inv ${(s.invalidRate * 100).toFixed(1)}% $${s.costUsd}`);
  for (const c of vs) console.log(`${c.a} - ${c.b}: ${JSON.stringify(c.deltaMacroF1)} McNemar p ${c.mcnemar.p.toFixed(3)}`);
}

export async function main(argv = process.argv.slice(2)) {
  const a = parseArgs(argv);
  if (a.split === "trec2021") return calibrationSelection(a);
  const test = loadTest("trec2022");
  const pairs = a.limit ? test.pairs.slice(0, Number(a.limit)) : test.pairs;
  const only = a.only?.split(",");
  fs.mkdirSync(RAW_DIR, { recursive: true });
  const guard = new BudgetGuard();
  if (!a.report) {
    const run = ROWS.filter((r) => r.source.type === "shared" && (!only || only.includes(r.id)));
    await Promise.all(run.map((r) => runSharedRow(r, test, pairs, guard, Number(a.concurrency ?? 8))));
  }
  guard.save();

  // ---------- report over the full test set ----------
  const draws = clusterDraws([...new Set(test.pairs.map((p) => p.patientId))].sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)));
  const loaded = new Map<string, Answer[]>();
  type ReportRow = { id: string; label: string; group: string; config: string; models: string[]; comparisonOnly: boolean; headline: boolean; provenance: string | null; pendingNote: string | null; status: "pending" | "partial" | "done"; coverage?: number; metrics?: ReturnType<typeof metrics> };
  const rows = ROWS.map((r): ReportRow => {
    const got = loadAnswers(r.id, test.pairs);
    const base = { id: r.id, label: r.label, group: r.group, config: r.config, models: r.models, comparisonOnly: !!r.comparisonOnly, headline: !!r.headline, provenance: r.provenance ?? null, pendingNote: r.pendingNote ?? null };
    if (!got || got.coverage === 0) return { ...base, status: "pending" };
    loaded.set(r.id, got.answers);
    const m = metrics(got.answers, draws);
    return { ...base, status: got.coverage < 1 ? ("partial" as const) : ("done" as const), coverage: r4(got.coverage), metrics: m };
  });

  const itemsOf = (id: string) => (loaded.get(id) ?? []).map((x) => ({ patientId: x.patientId, nctId: x.nctId, label: x.label, pred: x.pred }));
  const compare = (x: string, y: string) => {
    if (!loaded.has(x) || !loaded.has(y)) return null;
    const A = itemsOf(x), Bi = itemsOf(y);
    const f1 = pairedDiff(A, Bi, macroF1, draws), acc = pairedDiff(A, Bi, accuracy, draws), mc = mcnemar(A, Bi);
    const sig = f1.lo > 0 || f1.hi < 0;
    return { a: x, b: y, deltaMacroF1: { value: r4(f1.delta), lo: r4(f1.lo), hi: r4(f1.hi), p: r4(f1.p) }, deltaAccuracy: { value: r4(acc.delta), lo: r4(acc.lo), hi: r4(acc.hi), p: r4(acc.p) }, mcnemar: { onlyA: mc.onlyA, onlyB: mc.onlyB, p: r4(mc.p) }, significant: sig, reading: sig ? (f1.delta > 0 ? `${x} better than ${y} (macro-F1, 95% paired CI excludes 0)` : `${y} better than ${x} (macro-F1, 95% paired CI excludes 0)`) : `no significant difference in macro-F1 (95% paired CI includes 0)` };
  };
  const vsRef = Object.fromEntries(rows.filter((r) => r.id !== REFERENCE_ROW && loaded.has(r.id)).map((r) => [r.id, compare(REFERENCE_ROW, r.id)]));
  const comparisons = COMPARISONS.map(([x, y, why]) => ({ why, ...(compare(x, y) ?? { a: x, b: y, pending: true }) }));
  const ablation = ABLATIONS.map((s) => ({ ...s, result: compare(s.with, s.without) }));

  const faith = [...loaded.entries()].map(([id, ans]) => faithfulness(id, ans, test)).filter(Boolean);
  const front = paretoFront(rows.filter((r) => r.status === "done" && r.metrics).map((r) => ({ id: r.id, cost: r.metrics!.costPerPatientUsd, f1: r.metrics!.macroF1.value })));

  const calFile = path.join(ROOT, "public/eval/calibration.json");
  const robustFile = path.join(ROOT, "public/eval/robustness.json");
  const report = {
    generatedAt: new Date().toISOString(),
    dataset: { name: "TREC Clinical Trials 2022 (test)", pairs: test.pairs.length, patients: test.patients.size, trials: test.trials.size, labelCounts: [0, 1, 2].map((c) => test.pairs.filter((p) => p.label === c).length), classes: ["not_relevant", "excluded", "eligible"], source: "data/pairs.jsonl, data/patients.jsonl, data/trials/ (50 unseen patients x 6 judged trials; synthetic TREC topics, no real patient data)" },
    protocol: {
      name: "MatchLab shared protocol v1",
      protocols: Object.values(PROTOCOLS).map((p) => ({ id: p.id, name: p.name, promptSha256_12: promptSha(p.id), systemPrompt: p.system, parser: p.parser })),
      userPrompt: { verdict: "PATIENT: <note>  TRIAL: <nct id, title, conditions, sex, age range, summary <= 800 chars, criteria <= 5000 chars> (engine/trials.ts trialToPrompt, as in the product)", criteria: "Patient note + trial (title, conditions, sex, age range, brief summary <= 1500 chars, eligibility criteria <= 6000 chars) (training/archive/common/matchlab_common.py user_prompt)" },
      invalidRule: "no parser match (no label, truncated at max_tokens, refusal) or API error after retries = invalid = wrong answer",
      noRetryNoFallback: "An answer is never re-asked and no fallback model ever answers for the row's model",
      ...PROTOCOL_NOTES,
      scorer: "Macro-F1 over the 3 classes (invalid answers count as wrong and belong to no predicted class) and accuracy",
      ci: `${B} patient-cluster bootstrap resamples (50 patients resampled with replacement), percentile 95% CI, seed ${SEED}; the same resamples are used for every row, so differences are paired`,
      significance: "Paired patient-cluster bootstrap of the macro-F1 difference (95% CI, two-sided p) and exact McNemar test on per-pair correctness; 'better' only when the paired 95% CI excludes 0",
      cost: "Real usage tokens from the API response x official per-token price (eval/bench/providers.ts PRICES, with source); per patient = sum over the patient's 6 pairs",
      latency: "Wall time of the successful API call per pair, measured with up to 40 Token Factory and 8 to 16 closed calls in flight (includes provider queueing)",
      prices: PRICES,
      reproduce: "npm run bench   (or: npx tsx eval/bench/run.ts --only <row>; --report rebuilds this file from the answer files without API calls)",
    },
    referenceRow: REFERENCE_ROW,
    rows,
    vsReference: vsRef,
    comparisons,
    ablation,
    pareto: { axis: { x: "USD per patient (6 trial checks)", y: "macro-F1" }, front },
    faithfulness: faith,
    calibration: fs.existsSync(calFile) ? JSON.parse(fs.readFileSync(calFile, "utf8")) : null,
    robustness: fs.existsSync(robustFile) ? JSON.parse(fs.readFileSync(robustFile, "utf8")) : null,
    leakCheck: leakCheck(test),
    configsTried: CONFIGS_TRIED,
    calibrationSelection: fs.existsSync(path.join(ROOT, "public/eval/calibration-selection.json")) ? JSON.parse(fs.readFileSync(path.join(ROOT, "public/eval/calibration-selection.json"), "utf8")) : null,
    sampleSize: { pairs: test.pairs.length, patients: test.patients.size, typicalCiHalfWidth: "about 5 to 6 points of macro-F1 or accuracy (patient-cluster bootstrap); differences smaller than that are usually not significant" },
    budget: { ...guard.b, totalUsd: r4(guard.total()) },
  };
  fs.writeFileSync(OUT, JSON.stringify(report, null, 1) + "\n");
  writeLegacyTrecJson(rows, report);
  const pad = (s: string, n: number) => s.slice(0, n).padEnd(n);
  for (const r of rows) {
    if (!r.metrics) { console.log(`${pad(r.id, 30)} ${r.status}`); continue; }
    const m = r.metrics;
    console.log(`${pad(r.id, 30)} F1 ${m.macroF1.value.toFixed(3)} [${m.macroF1.lo.toFixed(3)},${m.macroF1.hi.toFixed(3)}] acc ${(m.accuracy.value * 100).toFixed(1)} inv ${(m.invalid.rate * 100).toFixed(1)}% $${m.costPerPatientUsd.toFixed(4)}/pt p50 ${(m.latencyP50Ms / 1000).toFixed(1)}s cov ${r.coverage}`);
  }
  console.log(`budget: total $${guard.total().toFixed(2)} (${JSON.stringify(guard.b.spent)})`);
  return report;
}

if (process.argv[1]?.endsWith("eval/bench/run.ts")) main().catch((e) => { console.error(e); process.exit(1); });
