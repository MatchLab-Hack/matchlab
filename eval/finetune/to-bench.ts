// Adds one externally produced row to the /eval board, modeled on eval/ensemble/to-bench.ts:
//   npx tsx eval/finetune/to-bench.ts <answers.jsonl> <rowId> <meta.json>
// answers.jsonl: the 300 TREC 2022 pairs in eval/README.md "Adding external results" format
//   {patientId, nctId, pred 0|1|2|-1, latencyMs, costUsd, inputTokens, outputTokens, content?, error?}
// meta.json: {label, group: "system", config, models: [...], note, provenance?}
// Writes public/eval/raw/<rowId>.jsonl via `eval/bench/import.ts external` (same import as every external row), then
// inserts or replaces the row in public/eval/bench.json with the metrics of eval/bench/run.ts (same answer selection,
// patient-cluster bootstrap and fields). Missing pairs count as wrong.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { loadTest } from "../bench/protocol";
import { loadAnswers } from "../bench/run";
import { accuracy, ci, clusterDraws, confusion, macroF1, percentile, perClass, type Item } from "../bench/stats";

const [file, ID, metaFile] = process.argv.slice(2);
if (!file || !ID || !metaFile) { console.error("usage: npx tsx eval/finetune/to-bench.ts <answers.jsonl> <rowId> <meta.json>"); process.exit(2); }
if (!/^[a-z0-9][a-z0-9.-]*$/.test(ID)) throw new Error(`row id "${ID}": use lowercase letters, digits, '.' and '-'`);
const root = path.resolve(__dirname, "../..");
const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
if (typeof meta.label !== "string" || typeof meta.config !== "string" || !Array.isArray(meta.models)) throw new Error("meta.json needs label, config and models[]");
const benchFile = path.join(root, "public/eval/bench.json");
const bench = JSON.parse(fs.readFileSync(benchFile, "utf8"));

execFileSync(process.execPath, ["--import", "tsx", path.join(root, "eval/bench/import.ts"), "external", path.resolve(file), ID], { cwd: root, stdio: "inherit" });

const test = loadTest("trec2022");
const unknown = fs.readFileSync(path.join(root, "public/eval/raw", `${ID}.jsonl`), "utf8").split("\n").filter((l) => l.trim() && JSON.parse(l).label === -1).length;
if (unknown) throw new Error(`${unknown} answers are not TREC 2022 test pairs (wrong patientId/nctId?)`);
const { answers: pairs, coverage } = loadAnswers(ID, test.pairs)!;
if (coverage < 1) console.warn(`WARN: ${Math.round((1 - coverage) * test.pairs.length)} of ${test.pairs.length} pairs missing: counted as wrong, row marked partial`);

const items: Item[] = pairs.map((p) => ({ patientId: p.patientId, label: p.label, pred: p.pred }));
const draws = clusterDraws([...new Set(test.pairs.map((p) => p.patientId))].sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)));
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
const answered = pairs.filter((p) => p.invalid !== "missing" && p.invalid !== "api_error");
const lat = answered.map((p) => p.latencyMs).filter((x) => x > 0);
const inv = (k: string) => pairs.filter((p) => p.invalid === k).length;
const cost = pairs.reduce((s, p) => s + (p.costUsd || 0), 0);
const patients = new Set(pairs.map((p) => p.patientId)).size;

const metrics = {
  n: pairs.length,
  patients,
  accuracy: ciR(ci(items, accuracy, draws)),
  macroF1: ciR(ci(items, macroF1, draws)),
  perClass: perClass(items).map((c) => ({ precision: r4(c.precision), recall: r4(c.recall), f1: r4(c.f1), support: c.support })),
  confusion: confusion(items),
  invalid: { rate: r4(pairs.filter((p) => p.pred < 0).length / pairs.length), apiErrors: inv("api_error"), truncated: inv("truncated"), unparseable: inv("unparseable"), refusals: inv("refusal"), missing: inv("missing") },
  costTotalUsd: r4(cost),
  costPerPatientUsd: patients ? cost / patients : 0, // 6 trial checks per patient
  costPer1kPairsUsd: (cost / pairs.length) * 1000,
  latencyP50Ms: Math.round(percentile(lat, 50)),
  latencyP95Ms: Math.round(percentile(lat, 95)),
  tokensIn: pairs.reduce((s, p) => s + (p.inputTokens || 0), 0),
  tokensOut: pairs.reduce((s, p) => s + (p.outputTokens || 0), 0),
};

const benchRow = {
  id: ID,
  label: meta.label,
  group: meta.group ?? "system",
  config: meta.config,
  models: meta.models,
  note: meta.note ?? null,
  comparisonOnly: false,
  headline: false,
  provenance: meta.provenance ?? `eval/finetune/to-bench.ts ${path.basename(file)}`,
  pendingNote: null,
  status: coverage < 1 ? "partial" : "done",
  coverage: r4(coverage),
  metrics,
};

const at = bench.rows.findIndex((r: { id: string }) => r.id === ID);
if (at >= 0) bench.rows[at] = benchRow;
else bench.rows.push(benchRow);
fs.writeFileSync(benchFile, JSON.stringify(bench, null, 1) + "\n");
console.log(`${at >= 0 ? "replaced" : "added"} ${ID}: ${JSON.stringify({ accuracy: metrics.accuracy, macroF1: metrics.macroF1, costPerPatientUsd: metrics.costPerPatientUsd, p50: metrics.latencyP50Ms, p95: metrics.latencyP95Ms })}`);
