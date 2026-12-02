/**
 * Voting ensemble of cheap, fast open models (protocol A answers), called in parallel.
 *
 *   npx tsx eval/ensemble/ensemble.ts select   choose members + rule on TREC 2021 calibration only -> eval/ensemble/rule.json
 *   npx tsx eval/ensemble/ensemble.ts score    apply the committed, frozen rule once to the stored 2022 answers
 *                                              -> eval/ensemble/results-2022.json, eval/ensemble/config-row.json
 *
 * Members are the shared-protocol rows of eval/bench (same prompt, settings and parser as their leaderboard rows).
 * 2021 answers: public/eval/raw-calib/<id>.jsonl, or eval/ensemble/calib/<id>.jsonl for rows run here with the harness
 * (`npx tsx eval/bench/run.ts --split trec2021 --only <ids>`, files copied, harness outputs outside this folder restored).
 * 2022 answers: public/eval/raw/<id>.jsonl (the leaderboard runs; no new API calls).
 * Cost per pair = sum of member costs. Latency per pair = max of member latencies (members run in parallel).
 */
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { accuracy, macroF1, rng, summarize, type Sample } from "../trec/metrics";

const ROOT = process.cwd();
const DIR = path.join(ROOT, "eval/ensemble");
const RULE = path.join(DIR, "rule.json");
const REQUIRED = "super-vl-nothink"; // Nemotron 3.5 Super VL must vote
// Fixed before looking at any 2021 result: protocol-A rows cheaper and faster than Claude Opus 5.5 (p50 1.87 s) on their own.
const POOL = ["super-120b-nothink", "super-vl-nothink", "nano", "lightning-nothink", "gpt-oss-120b"];
const EXCLUDED = {
  "super-120b-nothink-fewshot": "its 3 examples are retrieved from TREC 2021, so it cannot be calibrated on 2021",
  "super-120b": "thinking on, p50 2.2 s: slower than Opus alone",
  "super-vl": "thinking on, p50 3.9 s: slower than Opus alone",
  "ultra / deepseek-v4.1-flash / qwen3.8-27b / lightning": "p50 above 0.9 s and cost 2-10x the pool members; kept out to stay fast and cheap",
};

type Ans = { patientId: string; nctId: string; pred: number; latencyMs: number; costUsd: number; inputTokens?: number; outputTokens?: number };
const readJsonl = <T>(f: string): T[] => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const key = (a: { patientId: string; nctId: string }) => `${a.patientId}|${a.nctId}`;
const pairs = (split: "2021" | "2022") =>
  readJsonl<{ patient_id: string | number; nct_id: string; label: number }>(path.join(ROOT, `data/${split === "2021" ? "calib_" : ""}pairs.jsonl`))
    .map((p) => ({ patientId: String(p.patient_id), nctId: p.nct_id, label: p.label }));
const answers = (id: string, split: "2021" | "2022") => {
  const local = path.join(DIR, "calib", `${id}.jsonl`);
  const f = split === "2022" ? path.join(ROOT, "public/eval/raw", `${id}.jsonl`) : fs.existsSync(local) ? local : path.join(ROOT, "public/eval/raw-calib", `${id}.jsonl`);
  return new Map(readJsonl<Ans>(f).map((a) => [key(a), a]));
};

/** Plurality vote; invalid answers (-1) abstain; a tie goes to the earliest member (in `members` order) voting for a tied class. */
export function vote(preds: number[]): number {
  const n = [0, 0, 0];
  for (const p of preds) if (p >= 0) n[p]++;
  const top = Math.max(...n);
  if (top === 0) return -1;
  return preds.find((p) => p >= 0 && n[p] === top)!;
}
console.assert(vote([2, 1, 1]) === 1 && vote([2, 1, 0]) === 2 && vote([-1, 1, 0]) === 1 && vote([-1, -1, -1]) === -1 && vote([0, 2, 2, 0, 1]) === 0, "vote self-check");

function ensembleSamples(members: string[], split: "2021" | "2022"): Sample[] {
  const maps = members.map((m) => answers(m, split));
  return pairs(split).map((p) => {
    const a = maps.map((m) => m.get(key(p)));
    return {
      ...p,
      pred: vote(a.map((x) => x?.pred ?? -1)),
      latencyMs: Math.max(...a.map((x) => x?.latencyMs ?? 0)),
      costUsd: a.reduce((s, x) => s + (x?.costUsd ?? 0), 0),
      inputTokens: a.reduce((s, x) => s + (x?.inputTokens ?? 0), 0),
      outputTokens: a.reduce((s, x) => s + (x?.outputTokens ?? 0), 0),
      stub: false,
    };
  });
}

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const brief = (s: ReturnType<typeof summarize>) => ({ accuracy: s.accuracy, macroF1: s.macroF1, costPerPatientUsd: r4(s.costPerPatientUsd), latencyP50Ms: s.latencyP50Ms, latencyP95Ms: s.latencyP95Ms, errors: s.errors });
const subsets = <T>(xs: T[], k: number): T[][] => (k === 0 ? [[]] : xs.flatMap((x, i) => subsets(xs.slice(i + 1), k - 1).map((s) => [x, ...s])));

function select() {
  const single = Object.fromEntries(POOL.map((m) => [m, summarize(ensembleSamples([m], "2021"))]));
  const rank = [...POOL].sort((a, b) => single[b].macroF1.value - single[a].macroF1.value); // tie-break order = 2021 macro-F1 rank
  const others = POOL.filter((m) => m !== REQUIRED);
  const tried = [3, 5].flatMap((k) => subsets(others, k - 1)).map((s) => {
    const members = rank.filter((m) => m === REQUIRED || s.includes(m));
    return { members, rule: "plurality", ...brief(summarize(ensembleSamples(members, "2021"))) };
  });
  // Pre-declared criterion: highest 2021 macro-F1, then accuracy, then lower cost.
  tried.sort((a, b) => b.macroF1.value - a.macroF1.value || b.accuracy.value - a.accuracy.value || a.costPerPatientUsd - b.costPerPatientUsd);
  const best = tried[0];
  const out = {
    frozenAt: new Date().toISOString(),
    selectedOn: "TREC CT 2021 calibration only (150 pairs, 30 patients); no 2022 per-pair answer was read before this file was committed",
    criterion: "highest 2021 macro-F1, then accuracy, then lower cost; only odd-size (3, 5) plurality ensembles that include Nemotron 3.5 Super VL",
    members: best.members,
    rule: "plurality vote of the members' protocol-A labels; an invalid answer abstains; a tie goes to the earliest member in `members` order (2021 single-model macro-F1 rank) that voted for a tied class; all members abstain = invalid",
    calibration2021: best,
    candidatePool: POOL,
    excludedAPriori: EXCLUDED,
    singleMembers2021: Object.fromEntries(rank.map((m) => [m, brief(single[m])])),
    configsTried: tried,
  };
  fs.writeFileSync(RULE, JSON.stringify(out, null, 1) + "\n");
  for (const t of tried) console.log(`${t.members.join("+").padEnd(70)} acc ${t.accuracy.value.toFixed(3)} F1 ${t.macroF1.value.toFixed(3)} $${t.costPerPatientUsd} p50 ${t.latencyP50Ms}`);
  console.log("frozen:", best.members.join(" + "));
}

/** Paired patient-cluster bootstrap of a metric difference (a - b), same scheme as eval/trec/metrics.ts. */
function pairedDiff(a: Sample[], b: Sample[], fn: (y: number[], p: number[]) => number, B = 1000, seed = 20221202) {
  const groups = [...new Set(a.map((s) => s.patientId))];
  const idx = new Map(groups.map((g) => [g, a.flatMap((s, i) => (s.patientId === g ? [i] : []))]));
  const d = (ix: number[]) => fn(ix.map((i) => a[i].label), ix.map((i) => a[i].pred)) - fn(ix.map((i) => b[i].label), ix.map((i) => b[i].pred));
  const rand = rng(seed), stats: number[] = [];
  for (let k = 0; k < B; k++) stats.push(d(groups.flatMap(() => idx.get(groups[Math.floor(rand() * groups.length)])!)));
  stats.sort((x, y) => x - y);
  return { value: r4(d(a.map((_, i) => i))), lo: r4(stats[Math.floor(0.025 * (B - 1))]), hi: r4(stats[Math.ceil(0.975 * (B - 1))]), pLeZero: r4(stats.filter((x) => x <= 0).length / B) };
}

function score() {
  // Integrity: the rule must be committed and unchanged before 2022 is scored.
  const commit = execSync("git log -1 --format=%H -- eval/ensemble/rule.json", { encoding: "utf8" }).trim();
  if (!commit || execSync("git status --porcelain -- eval/ensemble/rule.json", { encoding: "utf8" }).trim()) throw new Error("commit eval/ensemble/rule.json before scoring 2022");
  const rule = JSON.parse(fs.readFileSync(RULE, "utf8"));
  const members: string[] = rule.members;
  const ens = ensembleSamples(members, "2022");
  const s = summarize(ens);
  const opus = ensembleSamples(["claude-opus-5-5"], "2022");
  const id = `ensemble-vote-${members.length}`;
  const label = `Voting ensemble: ${members.join(" + ")} (parallel, plurality)`;
  const note = `Members run protocol A in parallel (their leaderboard answers); ${rule.rule}. Members and rule chosen on TREC 2021 only (rule commit ${commit.slice(0, 7)}). Cost = sum of members; latency = max of members per pair.`;
  const models = [...new Set(members.map((m) => ({ "super-120b-nothink": "nvidia/nemotron-3-super-120b-a12b", "super-vl-nothink": "nvidia/Nemotron-3.5-Super-VL", nano: "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B", "lightning-nothink": "nvidia/Nemotron-3_5-Lightning", "gpt-oss-120b": "openai/gpt-oss-120b" })[m] ?? m))];
  const row = { id, label, kind: "open-cascade", models, note, summary: s };
  fs.writeFileSync(path.join(DIR, "config-row.json"), JSON.stringify(row, null, 2) + "\n");
  const results = {
    split: "TREC CT 2022 (300 pairs, 50 patients), scored once with the frozen rule",
    ruleCommit: commit,
    members,
    summary: s,
    singleMembers2022: Object.fromEntries(members.map((m) => [m, brief(summarize(ensembleSamples([m], "2022")))])),
    vsClaudeOpus55: { opus: brief(summarize(opus)), deltaAccuracy: pairedDiff(ens, opus, accuracy), deltaMacroF1: pairedDiff(ens, opus, macroF1), note: "paired patient-cluster bootstrap, 1000 resamples, seed 20221202; pLeZero = share of resamples where the ensemble is not ahead" },
    pairs: ens.map((x) => ({ patientId: x.patientId, nctId: x.nctId, label: x.label, pred: x.pred, latencyMs: x.latencyMs, costUsd: r4(x.costUsd * 100) / 100 })),
  };
  fs.writeFileSync(path.join(DIR, "results-2022.json"), JSON.stringify(results, null, 1) + "\n");
  console.log(JSON.stringify({ members, ...brief(s), vsOpus: { acc: results.vsClaudeOpus55.deltaAccuracy, f1: results.vsClaudeOpus55.deltaMacroF1 } }, null, 1));
}

const cmd = process.argv[2];
if (cmd === "select") select();
else if (cmd === "score") score();
else console.log("usage: npx tsx eval/ensemble/ensemble.ts select|score");
