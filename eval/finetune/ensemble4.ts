/**
 * 4th-voter test: the fine-tuned adapter added to the frozen 3-model voting ensemble (eval/ensemble/rule.json).
 *
 *   npx tsx eval/finetune/ensemble4.ts [--calib ft-2021]
 *       TREC 2021 calibration only: scores a fixed set of candidate rules, picks the best by 2021 macro-F1 (then accuracy)
 *       -> eval/finetune/ensemble4-rule.json (written only when the adapter answered all 150 calibration pairs)
 *   npx tsx eval/finetune/ensemble4.ts --score-2022 [--test ft-2022]
 *       applies the frozen ensemble4-rule.json once to TREC 2022 and prints accuracy / macro-F1 with 95% CIs
 *
 * Candidate rules (fixed before any result):
 *   plurality4: plurality of the 4 labels; invalid abstains; tie -> earliest member in 2021 single-model macro-F1 rank voting a tied class
 *   weighted4:  each member votes with weight = its 2021 macro-F1; highest total wins; same tie-break
 * Member answers: 2021 eval/ensemble/calib/<id>.jsonl or public/eval/raw-calib/<id>.jsonl, 2022 public/eval/raw/<id>.jsonl
 * (as eval/ensemble/ensemble.ts); adapter: eval/finetune/results/<tag>.jsonl (bench.sh).
 */
import fs from "node:fs";
import path from "node:path";
import { accuracy, ci, clusterDraws, macroF1, pairedDiff, type Item } from "../bench/stats";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(ROOT, "eval/finetune/ensemble4-rule.json");
const ADAPTER = "ft-qwen3-8b-rationale";
const argv = process.argv.slice(2);
const arg = (k: string, d: string) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : d; };
const base = JSON.parse(fs.readFileSync(path.join(ROOT, "eval/ensemble/rule.json"), "utf8"));
const MEMBERS3: string[] = base.members;

type Ans = { patientId: string; nctId: string; pred: number; error?: string };
type Split = "2021" | "2022";
const key = (a: { patientId: string; nctId: string }) => `${a.patientId}|${a.nctId}`;
const readJsonl = <T>(f: string): T[] => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const pairs = (s: Split) => readJsonl<{ patient_id: string | number; nct_id: string; label: number }>(path.join(ROOT, `data/${s === "2021" ? "calib_" : ""}pairs.jsonl`)).map((p) => ({ patientId: String(p.patient_id), nctId: p.nct_id, label: p.label }));
function answers(id: string, s: Split, tag: string): Map<string, number> {
  const local = path.join(ROOT, "eval/ensemble/calib", `${id}.jsonl`);
  const f = id === ADAPTER ? path.join(ROOT, "eval/finetune/results", `${tag}.jsonl`) : s === "2022" ? path.join(ROOT, "public/eval/raw", `${id}.jsonl`) : fs.existsSync(local) ? local : path.join(ROOT, "public/eval/raw-calib", `${id}.jsonl`);
  const m = new Map<string, Ans>();
  for (const a of readJsonl<Ans>(f)) { const prev = m.get(key(a)); if (!prev || prev.error || !a.error) m.set(key(a), a); }
  return new Map([...m].map(([k, a]) => [k, a.pred]));
}

/** Highest total weight wins; invalid (-1) abstains; tie -> earliest voter (in rank order) for a tied class; no votes = -1. */
export function weightedVote(preds: number[], w: number[]): number {
  const s = [0, 0, 0];
  preds.forEach((p, i) => { if (p >= 0) s[p] += w[i]; });
  const top = Math.max(...s);
  if (!preds.some((p) => p >= 0)) return -1;
  return preds.find((p) => p >= 0 && Math.abs(s[p] - top) < 1e-12)!;
}
const plurality = (preds: number[]) => weightedVote(preds, preds.map(() => 1));
console.assert(plurality([2, 1, 1]) === 1 && plurality([2, 1, 0]) === 2 && plurality([-1, 1, 0]) === 1 && plurality([-1, -1, -1, -1]) === -1 && plurality([0, 2, 2, 0]) === 0, "plurality self-check");
console.assert(weightedVote([2, 1, 1, 0], [0.7, 0.3, 0.3, 0.65]) === 2 && weightedVote([2, 1, 1, 0], [0.5, 0.3, 0.3, 0.65]) === 0, "weighted self-check");

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
function items(members: string[], s: Split, tag: string, decide: (p: number[]) => number) {
  const maps = members.map((m) => answers(m, s, tag));
  return pairs(s).map((p) => ({ patientId: p.patientId, nctId: p.nctId, label: p.label, pred: decide(maps.map((m) => m.get(key(p)) ?? -1)) }));
}
const drawsOf = (it: Item[], s: Split) => { const ps = [...new Set(it.map((x) => x.patientId))]; return clusterDraws(s === "2022" ? ps.sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)) : ps.sort()); };
const score = (it: Item[], s: Split) => { const d = drawsOf(it, s); return { accuracy: ciR(ci(it, accuracy, d)), macroF1: ciR(ci(it, macroF1, d)) }; };

if (!argv.includes("--score-2022")) {
  const tag = arg("calib", "ft-2021");
  const covered = answers(ADAPTER, "2021", tag).size, need = pairs("2021").length;
  const members = [...MEMBERS3, ADAPTER];
  const single = Object.fromEntries(members.map((m) => [m, macroF1(items([m], "2021", tag, (p) => p[0]))]));
  const rank = [...members].sort((a, b) => single[b] - single[a]);
  const weights = rank.map((m) => r4(single[m]));
  const ref3 = score(items(MEMBERS3, "2021", tag, plurality), "2021");
  if (Math.abs(ref3.macroF1.value - base.calibration2021.macroF1.value) > 1e-3) console.warn(`WARN: 3-model rule reproduces 2021 macro-F1 ${ref3.macroF1.value}, rule.json says ${base.calibration2021.macroF1.value}`);
  const candidates = [
    { rule: "plurality4", ...score(items(rank, "2021", tag, plurality), "2021") },
    { rule: "weighted4", ...score(items(rank, "2021", tag, (p) => weightedVote(p, weights)), "2021") },
  ].sort((a, b) => b.macroF1.value - a.macroF1.value || b.accuracy.value - a.accuracy.value);
  const out = {
    frozenAt: new Date().toISOString(),
    selectedOn: "TREC CT 2021 calibration only (150 pairs, 30 patients); no 2022 answer read",
    criterion: "highest 2021 macro-F1, then accuracy, among the fixed candidates plurality4 and weighted4",
    rule: candidates[0].rule,
    members: rank, // order = 2021 single-model macro-F1 rank = tie-break order
    weights: candidates[0].rule === "weighted4" ? weights : rank.map(() => 1),
    adapterCalibTag: tag,
    singleMembers2021MacroF1: Object.fromEntries(rank.map((m) => [m, r4(single[m])])),
    baseline3Vote2021: { members: MEMBERS3, ...ref3 },
    candidates,
  };
  for (const c of candidates) console.log(`${c.rule.padEnd(11)} acc ${c.accuracy.value} [${c.accuracy.lo},${c.accuracy.hi}] F1 ${c.macroF1.value} [${c.macroF1.lo},${c.macroF1.hi}]`);
  console.log(`3-vote ref   acc ${ref3.accuracy.value} F1 ${ref3.macroF1.value}; singles ${JSON.stringify(out.singleMembers2021MacroF1)}`);
  if (covered < need) console.warn(`NOT written: adapter answered ${covered}/${need} calibration pairs (run bench.sh on trec2021 with tag ${tag} first)`);
  else { fs.writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n"); console.log(`frozen: ${out.rule} -> ${path.relative(ROOT, OUT)}`); }
} else {
  if (!fs.existsSync(OUT)) throw new Error("no eval/finetune/ensemble4-rule.json: run the 2021 selection first");
  const tag = arg("test", "ft-2022");
  const rule = JSON.parse(fs.readFileSync(OUT, "utf8"));
  const covered = answers(ADAPTER, "2022", tag).size;
  if (covered < pairs("2022").length) throw new Error(`adapter answered ${covered}/300 test pairs under tag ${tag}`);
  const ens = items(rule.members, "2022", tag, (p) => weightedVote(p, rule.weights));
  const three = items(MEMBERS3, "2022", tag, plurality);
  const alone = items([ADAPTER], "2022", tag, (p) => p[0]);
  const d = drawsOf(ens, "2022");
  const diff = (b: Item[]) => { const x = pairedDiff(ens, b, macroF1, d); return { value: r4(x.delta), lo: r4(x.lo), hi: r4(x.hi), p: r4(x.p) }; };
  console.log(JSON.stringify({
    rule: rule.rule, members: rule.members, weights: rule.weights,
    ensemble4: score(ens, "2022"), ensemble3: score(three, "2022"), adapterAlone: score(alone, "2022"),
    deltaMacroF1_vs_ensemble3: diff(three), deltaMacroF1_vs_adapterAlone: diff(alone),
    note: "TREC CT 2022, 300 pairs, 50 patients; patient-cluster bootstrap 1000 resamples, seed 20221202 (eval/bench/stats.ts); paired CI excluding 0 = significant",
  }, null, 1));
}
