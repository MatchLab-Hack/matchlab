// Adds the frozen fine-tuned Qwen3-8B LoRA (eval/finetune/FROZEN.json) to the /eval board, modeled on eval/ensemble/to-bench.ts:
// writes public/eval/raw/ft-qwen3-8b-rationale.jsonl and appends one row to public/eval/bench.json,
// using the same metrics and patient-cluster bootstrap as eval/bench/run.ts.
// Run: FT_JOB_ID=<job id> npx tsx eval/finetune/to-bench.ts [tag of the trec2022 run, default ft-2022]
// Cost = Modal GPU $/hour (FT_GPU_USD_PER_HOUR, default 3.95 = H100) x wall-clock hours of the run / 300 pairs; per patient = per pair x 6.
import fs from "node:fs";
import path from "node:path";
import { loadTest } from "../bench/protocol";
import type { Answer } from "../bench/run";
import { accuracy, ci, clusterDraws, confusion, macroF1, percentile, perClass, type Item } from "../bench/stats";

const root = path.resolve(__dirname, "../..");
const tag = process.argv[2] ?? "ft-2022";
const res = path.join(root, "eval/finetune/results");
const sum = JSON.parse(fs.readFileSync(path.join(res, `${tag}.json`), "utf8"));
const frozen = JSON.parse(fs.readFileSync(path.join(root, "eval/finetune/FROZEN.json"), "utf8"));
const benchFile = path.join(root, "public/eval/bench.json");
const bench = JSON.parse(fs.readFileSync(benchFile, "utf8"));
const ID = "ft-qwen3-8b-rationale";
const jobId = process.env.FT_JOB_ID;
const usdPerHour = Number(process.env.FT_GPU_USD_PER_HOUR ?? 3.95);
if (!jobId) throw new Error("set FT_JOB_ID (the fine-tune job id, shown in the row note)");
if (sum.split !== "trec2022") throw new Error(`${tag} is a ${sum.split} run, not trec2022`);
if (!(sum.wallClockMs > 0) || !(usdPerHour > 0)) throw new Error("need wallClockMs > 0 in the summary and FT_GPU_USD_PER_HOUR > 0");

// Latest answer per pair; an error line never replaces a valid answer (eval/bench/run.ts loadAnswers).
const key = (a: { patientId: string; nctId: string }) => `${a.patientId}|${a.nctId}`;
const best = new Map<string, Answer>();
for (const l of fs.readFileSync(path.join(res, `${tag}.jsonl`), "utf8").split("\n").filter((x) => x.trim())) {
  const a: Answer = JSON.parse(l);
  const prev = best.get(key(a));
  if (!prev || prev.error || !a.error) best.set(key(a), a);
}
const test = loadTest("trec2022");
const missing = test.pairs.filter((p) => !best.has(key(p))).length;
if (test.pairs.length !== 300 || missing) throw new Error(`expected 300 answered pairs, ${missing} missing: resume with bench.sh (same tag)`);

const hours = sum.wallClockMs / 3.6e6;
const perPair = (usdPerHour * hours) / 300;
const pairs: Answer[] = test.pairs.map((p) => ({ ...best.get(key(p))!, label: p.label, costUsd: perPair }));

// Same raw shape as the other public/eval/raw/*.jsonl files (full answer included), so the "answers" link works.
const raw = pairs.map((p) => JSON.stringify({ ...p, source: `eval/finetune ${tag}, ${sum.generatedAt.slice(0, 10)}; cost = GPU time share` }));
fs.writeFileSync(path.join(root, "public/eval/raw", `${ID}.jsonl`), raw.join("\n") + "\n");

const items: Item[] = pairs.map((p) => ({ patientId: p.patientId, label: p.label, pred: p.pred }));
const draws = clusterDraws([...new Set(pairs.map((p) => p.patientId))].sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)));
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
const answered = pairs.filter((p) => p.invalid !== "api_error");
const lat = answered.map((p) => p.latencyMs).filter((x) => x > 0);
const inv = (k: string) => pairs.filter((p) => p.invalid === k).length;
const patients = new Set(pairs.map((p) => p.patientId)).size;

const metrics = {
  n: pairs.length,
  patients,
  accuracy: ciR(ci(items, accuracy, draws)),
  macroF1: ciR(ci(items, macroF1, draws)),
  perClass: perClass(items).map((c) => ({ precision: r4(c.precision), recall: r4(c.recall), f1: r4(c.f1), support: c.support })),
  confusion: confusion(items),
  invalid: { rate: r4(pairs.filter((p) => p.pred < 0).length / pairs.length), apiErrors: inv("api_error"), truncated: inv("truncated"), unparseable: inv("unparseable"), refusals: inv("refusal"), missing: 0 },
  costTotalUsd: r4(perPair * pairs.length),
  costPerPatientUsd: perPair * 6, // 300 pairs = 50 patients x 6 trials
  costPer1kPairsUsd: perPair * 1000,
  latencyP50Ms: Math.round(percentile(lat, 50)),
  latencyP95Ms: Math.round(percentile(lat, 95)),
  tokensIn: pairs.reduce((s, p) => s + (p.inputTokens ?? 0), 0),
  tokensOut: pairs.reduce((s, p) => s + (p.outputTokens ?? 0), 0),
};

const benchRow = {
  id: ID,
  label: "Qwen3-8B LoRA fine-tune (rationale distillation, Token Factory)",
  group: "open",
  config: `Protocol A (product verdict prompt, free text, label regex, no retry on bad answers, no fallback); temperature 0; reasoning off (enable_thinking=false); max_tokens ${sum.maxTokens} (vLLM max-model-len 8192); LoRA served as "${sum.model}" by vLLM on Modal, ${sum.runs?.at(-1)?.concurrency ?? 16} requests in flight. Cost = Modal GPU $${usdPerHour}/h x ${hours.toFixed(3)} h wall clock / 300 pairs; per patient = per pair x 6.`,
  note: `Fine-tune job ${jobId}, checkpoint ${frozen.checkpoint}. Trained on 1,927 TREC 2021 pairs (the 45 patients outside the calibration split) with Nemotron 3 Super 120B rationales, filtered for label consistency. Config frozen in eval/finetune/FROZEN.json before the single 2022 run.`,
  models: [`Qwen/Qwen3-8B + MatchLab LoRA (${frozen.checkpoint})`],
  comparisonOnly: false,
  headline: false,
  provenance: "eval/finetune (branch eval/finetune-qwen3-8b)",
  pendingNote: null,
  status: "done",
  coverage: 1,
  metrics,
};

bench.rows = bench.rows.filter((r: { id: string }) => r.id !== ID);
bench.rows.push(benchRow);
fs.writeFileSync(benchFile, JSON.stringify(bench, null, 1) + "\n");
console.log(JSON.stringify({ accuracy: metrics.accuracy, macroF1: metrics.macroF1, costPerPatientUsd: metrics.costPerPatientUsd, p50: metrics.latencyP50Ms, p95: metrics.latencyP95Ms }));
