/**
 * Protocol A of eval/bench (product verdict prompt, temperature 0, thinking off, label regex, no retry on a bad answer)
 * for one model on one TREC split. Called by bench.sh, which sets the endpoint and key:
 *   npx tsx eval/finetune/bench.ts <model> <trec2021|trec2022> <tag> [--limit N] [--concurrency N]
 * Output: eval/finetune/results/<tag>.jsonl (one eval/bench Answer per pair, full answer text) and <tag>.json (summary).
 * Prompt, request, parser and scorer are imported from eval/bench; only the loop lives here, because run.ts's runner
 * writes outside this folder (public/eval/raw-calib, eval/budget.json) and its main-module check expects forward slashes.
 * Re-running the same tag resumes: pairs with a valid answer are skipped, wall clock adds up over runs.
 */
import fs from "fs";
import path from "path";
import { loadTest, PROTOCOLS, ROOT } from "../bench/protocol";
import { callModel, costOf } from "../bench/providers";
import { classify, promptSha, type Answer } from "../bench/run";
import { accuracy, ci, clusterDraws, macroF1, percentile, type Item } from "../bench/stats";

const [model, split, tag, ...rest] = process.argv.slice(2);
if (!model || !tag || (split !== "trec2021" && split !== "trec2022")) {
  console.error("usage: npx tsx eval/finetune/bench.ts <model> <trec2021|trec2022> <tag> [--limit N] [--concurrency N]");
  process.exit(2);
}
const DIR = path.join(ROOT, "eval/finetune");
if (split === "trec2022") {
  const f = path.join(DIR, "FROZEN.json");
  if (!fs.existsSync(f)) throw new Error("refusing trec2022: eval/finetune/FROZEN.json (the frozen config) does not exist");
  const frozen = JSON.parse(fs.readFileSync(f, "utf8"));
  if (frozen.model && frozen.model !== model) throw new Error(`refusing trec2022: FROZEN.json freezes model "${frozen.model}", not "${model}"`);
}
const opt = (k: string, d: number) => { const i = rest.lastIndexOf(`--${k}`); return i >= 0 ? Number(rest[i + 1]) : d; };
const limit = opt("limit", 0), concurrency = opt("concurrency", 16);
const maxTokens = Number(process.env.MAX_TOKENS || 16000);

type Line = Answer & { model?: string };
const test = loadTest(split);
const pairs = limit ? test.pairs.slice(0, limit) : test.pairs;
const proto = PROTOCOLS.verdict, sha = promptSha("verdict");
fs.mkdirSync(path.join(DIR, "results"), { recursive: true });
const file = path.join(DIR, "results", `${tag}.jsonl`), sumFile = path.join(DIR, "results", `${tag}.json`);
const key = (a: { patientId: string; nctId: string }) => `${a.patientId}|${a.nctId}`;
const read = (): Line[] => (fs.existsSync(file) ? fs.readFileSync(file, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)) : []);
const old = read();
if (old.some((a) => a.model !== model)) throw new Error(`${file} holds answers of another model: use another tag`);
const done = new Set(old.filter((a) => !a.error && a.promptSha === sha).map(key));
const todo = pairs.filter((p) => !done.has(key(p)));
console.log(`${tag}: ${model} on ${split}, ${pairs.length} pairs, ${done.size} cached, ${todo.length} to run (concurrency ${concurrency}, max_tokens ${maxTokens}, endpoint ${process.env.NEBIUS_BASE_URL ? "FT_URL" : "Token Factory default"})`);

async function run() {
  const startedAt = new Date();
  let i = 0, n = 0;
  const worker = async () => {
    while (i < todo.length) {
      const p = todo[i++];
      const r = await callModel(model, proto.system, proto.user(test.patients.get(p.patientId)!, test.trials.get(p.nctId)!), { maxTokens, thinking: false });
      const a: Line = { patientId: p.patientId, nctId: p.nctId, label: p.label, ...classify(proto, r.content, r.finish, r.error), finish: r.finish, latencyMs: r.latencyMs, costUsd: costOf(model, r.inputTokens, r.outputTokens), inputTokens: r.inputTokens, outputTokens: r.outputTokens, attempts: r.attempts, ...(r.error ? { error: r.error } : {}), content: r.content, promptSha: sha, model, source: `eval/finetune/bench.sh, ${startedAt.toISOString().slice(0, 10)}` };
      fs.appendFileSync(file, JSON.stringify(a) + "\n");
      if (++n % 25 === 0) console.log(`  ${n}/${todo.length}`);
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  const finishedAt = new Date();

  // Latest answer per pair; an error line never replaces a valid answer (same rule as eval/bench/run.ts loadAnswers).
  const best = new Map<string, Line>();
  for (const a of read()) { const k = key(a); const prev = best.get(k); if (!prev || prev.error || !a.error) best.set(k, a); }
  const ans = pairs.map((p) => best.get(key(p)) ?? { ...p, pred: -1, verdict: null, invalid: "missing" as const, latencyMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 });
  const items: Item[] = ans.map((a) => ({ patientId: a.patientId, label: a.label, pred: a.pred }));
  // Patient order as eval/bench draws it per split (2022 report: numeric; 2021 calibration selection: default sort).
  const pats = [...new Set(pairs.map((p) => p.patientId))];
  const draws = clusterDraws(split === "trec2022" ? pats.sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)) : pats.sort());
  const lat = ans.filter((a) => a.invalid !== "missing" && a.invalid !== "api_error").map((a) => a.latencyMs).filter((x) => x > 0);
  const inv = (k: string) => ans.filter((a) => a.invalid === k).length;
  const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
  const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
  const prev = fs.existsSync(sumFile) ? JSON.parse(fs.readFileSync(sumFile, "utf8")) : null;
  const runs = [...(prev?.model === model ? prev.runs ?? [] : []), ...(todo.length ? [{ startedAt: startedAt.toISOString(), finishedAt: finishedAt.toISOString(), wallClockMs: finishedAt.getTime() - startedAt.getTime(), pairsRun: todo.length, concurrency }] : [])];
  const summary = {
    tag, model, split, protocol: "A (verdict)", promptSha: sha, temperature: 0, thinking: false, maxTokens,
    endpoint: process.env.NEBIUS_BASE_URL ? "FT_URL (vLLM, OpenAI-compatible)" : "Token Factory default base URL",
    n: ans.length, patients: pats.length,
    accuracy: ciR(ci(items, accuracy, draws)),
    macroF1: ciR(ci(items, macroF1, draws)),
    invalid: { rate: r4(ans.filter((a) => a.pred < 0).length / ans.length), apiErrors: inv("api_error"), truncated: inv("truncated"), unparseable: inv("unparseable"), refusals: inv("refusal"), missing: inv("missing") },
    latencyP50Ms: Math.round(percentile(lat, 50)),
    latencyP95Ms: Math.round(percentile(lat, 95)),
    tokensIn: ans.reduce((s, a) => s + (a.inputTokens || 0), 0),
    tokensOut: ans.reduce((s, a) => s + (a.outputTokens || 0), 0),
    tokenCostUsd: r4(ans.reduce((s, a) => s + (a.costUsd || 0), 0)),
    wallClockMs: runs.reduce((s: number, r: { wallClockMs: number }) => s + r.wallClockMs, 0),
    runs,
    generatedAt: finishedAt.toISOString(),
  };
  fs.writeFileSync(sumFile, JSON.stringify(summary, null, 1) + "\n");
  const firstErr = ans.find((a) => a.error)?.error;
  console.log(`${tag}: acc ${summary.accuracy.value} [${summary.accuracy.lo},${summary.accuracy.hi}] macro-F1 ${summary.macroF1.value} [${summary.macroF1.lo},${summary.macroF1.hi}] invalid ${JSON.stringify(summary.invalid)} p50 ${summary.latencyP50Ms} ms p95 ${summary.latencyP95Ms} ms wall ${(summary.wallClockMs / 1000).toFixed(1)} s`);
  if (firstErr) { console.error(`API errors, first: ${firstErr}`); process.exitCode = 1; }
}
run().catch((e) => { console.error(e); process.exit(1); });
