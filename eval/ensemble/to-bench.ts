// Adds the frozen voting ensemble (eval/ensemble/rule.json) to the /eval board:
// writes public/eval/raw/ensemble-vote-3.jsonl and appends one row to public/eval/bench.json,
// using the same metrics and patient-cluster bootstrap as eval/bench/run.ts.
// Run: npx tsx eval/ensemble/to-bench.ts
import fs from "node:fs";
import path from "node:path";
import { accuracy, ci, clusterDraws, confusion, macroF1, percentile, perClass, type Item } from "../bench/stats";

const root = path.resolve(__dirname, "../..");
const res = JSON.parse(fs.readFileSync(path.join(root, "eval/ensemble/results-2022.json"), "utf8"));
const row = JSON.parse(fs.readFileSync(path.join(root, "eval/ensemble/config-row.json"), "utf8"));
const benchFile = path.join(root, "public/eval/bench.json");
const bench = JSON.parse(fs.readFileSync(benchFile, "utf8"));
const ID = "ensemble-vote-3";
const VERDICT = ["not_relevant", "excluded", "eligible"];

type P = { patientId: string; nctId: string; label: number; pred: number; latencyMs: number; costUsd: number; inputTokens?: number; outputTokens?: number };
const pairs: P[] = res.pairs;
if (pairs.length !== 300) throw new Error(`expected 300 pairs, got ${pairs.length}`);

// Same raw shape as the other public/eval/raw/*.jsonl files, so the "answers" link works.
const raw = pairs.map((p) => JSON.stringify({ patientId: p.patientId, nctId: p.nctId, label: p.label, pred: p.pred, verdict: p.pred >= 0 ? VERDICT[p.pred] : null, latencyMs: p.latencyMs, costUsd: p.costUsd, inputTokens: p.inputTokens ?? 0, outputTokens: p.outputTokens ?? 0, members: res.members, source: `eval/ensemble rule ${res.ruleCommit}` }));
fs.writeFileSync(path.join(root, "public/eval/raw", `${ID}.jsonl`), raw.join("\n") + "\n");

const items: Item[] = pairs.map((p) => ({ patientId: p.patientId, label: p.label, pred: p.pred }));
const draws = clusterDraws([...new Set(pairs.map((p) => p.patientId))].sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)));
const r4 = (x: number) => Math.round(x * 10000) / 10000;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
const cost = pairs.reduce((s, p) => s + (p.costUsd || 0), 0);
const lat = pairs.map((p) => p.latencyMs).filter((x) => x > 0);
const patients = new Set(pairs.map((p) => p.patientId)).size;

const metrics = {
  n: pairs.length,
  patients,
  accuracy: ciR(ci(items, accuracy, draws)),
  macroF1: ciR(ci(items, macroF1, draws)),
  perClass: perClass(items).map((c) => ({ precision: r4(c.precision), recall: r4(c.recall), f1: r4(c.f1), support: c.support })),
  confusion: confusion(items),
  invalid: { rate: r4(pairs.filter((p) => p.pred < 0).length / pairs.length), apiErrors: 0, truncated: 0, unparseable: 0, refusals: 0, missing: 0 },
  costTotalUsd: r4(cost),
  costPerPatientUsd: cost / patients,
  costPer1kPairsUsd: (cost / pairs.length) * 1000,
  latencyP50Ms: Math.round(percentile(lat, 50)),
  latencyP95Ms: Math.round(percentile(lat, 95)),
  tokensIn: pairs.reduce((s, p) => s + (p.inputTokens ?? 0), 0),
  tokensOut: pairs.reduce((s, p) => s + (p.outputTokens ?? 0), 0),
};

const benchRow = {
  id: ID,
  label: "Nemotron voting ensemble: Super 120B + Nano + Super VL, thinking off, in parallel",
  group: "system",
  config: `${row.note} Rule frozen on TREC 2021 calibration (eval/ensemble/rule.json, 7 voting groups tried, all listed there); 2022 scored once from the members' stored Protocol A answers.`,
  models: row.models,
  comparisonOnly: false,
  headline: false,
  provenance: "eval/ensemble (PR #12)",
  pendingNote: null,
  status: "done",
  coverage: 1,
  metrics,
};

bench.rows = bench.rows.filter((r: { id: string }) => r.id !== ID);
bench.rows.push(benchRow);
fs.writeFileSync(benchFile, JSON.stringify(bench, null, 1) + "\n");
console.log(JSON.stringify({ accuracy: metrics.accuracy, macroF1: metrics.macroF1, costPerPatientUsd: metrics.costPerPatientUsd, p50: metrics.latencyP50Ms, p95: metrics.latencyP95Ms }));
