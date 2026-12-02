/**
 * Plurality-vote ensemble over answer files (e.g. the frozen 3-model ensemble of eval/ensemble/rule.json + a 4th voter).
 *
 *   npx tsx eval/finetune/ensemble4.ts [--rule eval/finetune/ensemble4-rule.json] --member <name> <calib2021.jsonl> <test2022.jsonl> [--member ...]
 *       TREC 2021 calibration only: prints accuracy / macro-F1 (95% CI) of the vote and of each member, then freezes
 *       the members (order and files) into the rule json. Refuses to overwrite an existing rule; written only when
 *       every member answered all 150 calibration pairs.
 *   npx tsx eval/finetune/ensemble4.ts --score-2022 [--rule eval/finetune/ensemble4-rule.json]
 *       needs the frozen rule json; scores the same vote once on TREC 2022 and prints accuracy / macro-F1 (95% CI).
 *
 * Rule: plurality of the members' labels; invalid (-1) or missing abstains; a tie goes to the earliest member in --member
 * order that voted for a tied class; all abstain = invalid. Answer files: eval/bench raw files or eval/README.md
 * "Adding external results" lines (patientId, nctId, pred, error); labels always come from data/. Latest valid line per pair wins.
 * CI: eval/bench/stats.ts patient-cluster bootstrap (1000 resamples, seed 20221202).
 */
import fs from "node:fs";
import path from "node:path";
import { accuracy, ci, clusterDraws, macroF1, type Item } from "../bench/stats";

const ROOT = path.resolve(__dirname, "../..");
const argv = process.argv.slice(2);
const ri = argv.indexOf("--rule");
const RULE = path.resolve(ri >= 0 ? argv[ri + 1] : path.join(ROOT, "eval/finetune/ensemble4-rule.json"));
type Member = { name: string; calib2021: string; test2022: string };
type Split = "2021" | "2022";

const key = (a: { patientId: string | number; nctId: string }) => `${a.patientId}|${a.nctId}`;
const readJsonl = <T>(f: string): T[] => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const pairs = (s: Split) => readJsonl<{ patient_id: string | number; nct_id: string; label: number }>(path.join(ROOT, `data/${s === "2021" ? "calib_" : ""}pairs.jsonl`)).map((p) => ({ patientId: String(p.patient_id), nctId: p.nct_id, label: p.label }));
function preds(f: string): Map<string, number> {
  const m = new Map<string, { pred: number; error?: string }>();
  for (const a of readJsonl<{ patientId: string; nctId: string; pred: number; error?: string }>(path.resolve(ROOT, f))) { const prev = m.get(key(a)); if (!prev || prev.error || !a.error) m.set(key(a), a); }
  return new Map([...m].map(([k, a]) => [k, Number(a.pred)]));
}

/** Plurality; -1 abstains; tie -> earliest voter (members order) for a tied class; no votes = -1. Same as eval/ensemble/ensemble.ts vote(). */
export function vote(p: number[]): number {
  const n = [0, 0, 0];
  for (const x of p) if (x >= 0) n[x]++;
  const top = Math.max(...n);
  return top === 0 ? -1 : p.find((x) => x >= 0 && n[x] === top)!;
}
console.assert(vote([2, 1, 1]) === 1 && vote([2, 1, 0]) === 2 && vote([-1, 1, 0]) === 1 && vote([-1, -1, -1, -1]) === -1 && vote([0, 2, 2, 0]) === 0, "vote self-check");

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
const ciR = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
function report(members: Member[], s: Split) {
  const ps = pairs(s);
  const maps = members.map((m) => preds(s === "2021" ? m.calib2021 : m.test2022));
  const pats = [...new Set(ps.map((p) => p.patientId))];
  // patient order as eval/bench draws it: 2022 report numeric, 2021 calibration selection default sort
  const draws = clusterDraws(s === "2022" ? pats.sort((x, y) => Number(x) - Number(y) || x.localeCompare(y)) : pats.sort());
  const score = (decide: (v: number[]) => number) => { const it: Item[] = ps.map((p) => ({ patientId: p.patientId, label: p.label, pred: decide(maps.map((m) => m.get(key(p)) ?? -1)) })); return { accuracy: ciR(ci(it, accuracy, draws)), macroF1: ciR(ci(it, macroF1, draws)) }; };
  const coverage = Object.fromEntries(members.map((m, i) => [m.name, ps.filter((p) => maps[i].has(key(p))).length]));
  return { split: s === "2021" ? "TREC CT 2021 calibration (150 pairs, 30 patients)" : "TREC CT 2022 test (300 pairs, 50 patients)", pairs: ps.length, coverage, vote: score(vote), members: Object.fromEntries(members.map((m, i) => [m.name, score((v) => v[i])])) };
}
const line = (name: string, x: { accuracy: { value: number; lo: number; hi: number }; macroF1: { value: number; lo: number; hi: number } }) => console.log(`${name.padEnd(28)} acc ${x.accuracy.value} [${x.accuracy.lo},${x.accuracy.hi}]  macro-F1 ${x.macroF1.value} [${x.macroF1.lo},${x.macroF1.hi}]`);

if (argv.includes("--score-2022")) {
  if (!fs.existsSync(RULE)) throw new Error(`no frozen rule at ${RULE}: run the 2021 step first`);
  const rule = JSON.parse(fs.readFileSync(RULE, "utf8"));
  const r = report(rule.members, "2022");
  line(`vote (${rule.members.length})`, r.vote);
  for (const [n, x] of Object.entries(r.members)) line(n, x);
  console.log(JSON.stringify({ rule: path.relative(ROOT, RULE), frozenAt: rule.frozenAt, ...r }, null, 1));
} else {
  const members: Member[] = [];
  argv.forEach((a, i) => { if (a === "--member") members.push({ name: argv[i + 1], calib2021: argv[i + 2], test2022: argv[i + 3] }); });
  if (members.length < 2 || members.some((m) => !m.name || !m.calib2021 || !m.test2022)) { console.error("usage: ensemble4.ts [--rule f] --member <name> <calib2021.jsonl> <test2022.jsonl> (x2 or more) | --score-2022 [--rule f]"); process.exit(2); }
  const r = report(members, "2021");
  line(`vote (${members.length})`, r.vote);
  for (const [n, x] of Object.entries(r.members)) line(n, x);
  const short = Object.entries(r.coverage).filter(([, c]) => c < r.pairs);
  if (fs.existsSync(RULE)) console.warn(`NOT written: ${path.relative(ROOT, RULE)} already exists (frozen); delete it to re-freeze`);
  else if (short.length) console.warn(`NOT written: incomplete calibration answers ${JSON.stringify(Object.fromEntries(short))} of ${r.pairs}`);
  else {
    fs.writeFileSync(RULE, JSON.stringify({ frozenAt: new Date().toISOString(), selectedOn: "TREC CT 2021 calibration only; no 2022 answer read", rule: "plurality; invalid abstains; tie -> earliest member in this order voting for a tied class; all abstain = invalid", members, calibration2021: r }, null, 1) + "\n");
    console.log(`frozen -> ${path.relative(ROOT, RULE)} (commit it before --score-2022)`);
  }
}
