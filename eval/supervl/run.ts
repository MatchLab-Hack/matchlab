/* Super VL pipeline: optimise on TREC CT 2021 only, freeze, then test once on TREC CT 2022.
 *   npx tsx eval/supervl/run.ts --phase dev   [--variants decomp:0,decomp:6,...] [--votes 5 --prompt decomp --k 6]
 *   npx tsx eval/supervl/run.ts --phase freeze --prompt decomp --k 6 --votes 5
 *   npx tsx eval/supervl/run.ts --phase test   (reads eval/supervl/frozen.json; refuses if it is not frozen)
 * Keys: NEBIUS_API_KEY from the environment, or from ENV_FILE / ../.env (never printed).
 */
import fs from "fs";
import path from "path";
import { loadSplit, type Pair, type Split } from "../trec/data";
import { accuracy, macroF1, percentile, prf, summarize, type Sample } from "../trec/metrics";
import { Cache, directStage, sha } from "../trec/pipeline";
import { pool } from "../../engine/pool";
import { buildMessages, decideVotes, retrieveShots, verdictOf, voteOnce, SUPER_VL_MODEL, type Label, type Member, type Prompt, type SuperVLConfig, type VoteCfg } from "./pipeline";
import type { Trial } from "../../engine/trials";

const ROOT = path.resolve(__dirname, "../..");
const envFile = process.env.ENV_FILE || path.resolve(ROOT, "../.env");
if (fs.existsSync(envFile)) for (const l of fs.readFileSync(envFile, "utf8").split(/\r?\n/)) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }

const a: Record<string, string> = {};
for (let i = 2; i < process.argv.length; i++) if (process.argv[i].startsWith("--")) a[process.argv[i].slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith("--") ? process.argv[++i] : "true";
const CONC = Number(a.concurrency ?? 32);
const cache = new Cache(path.resolve(ROOT, "eval/results/supervl-cache.jsonl"));
const CFG_FILE = path.join(__dirname, "frozen.json");
const TEMP = 0.7;
let errLog = 0;

// Compact cached vote: label inputs only (criteria statuses), cost, latency, tokens.
interface V { relevant?: boolean; viol?: number; label: Label; costUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; fallback: boolean; stub: boolean; err?: string }
const cfgOf = (prompt: Prompt, k: number, votes: number, thinking: boolean): VoteCfg => ({ model: SUPER_VL_MODEL, prompt, fewShotK: k, votes, temperature: TEMP, minViolated: 1, thinking, fallback: false });

async function vote(split: Split, p: Pair, prompt: Prompt, k: number, sampled: boolean, i: number, thinking: boolean): Promise<V> {
  const t = split.trials.get(p.nctId) as Trial;
  const patient = split.patients.get(p.patientId)!;
  const cfg = cfgOf(prompt, k, sampled ? 5 : 1, thinking);
  const shots = retrieveShots(patient, t, k);
  const promptHash = sha(buildMessages(prompt, patient, t, shots));
  const key = `${split.name}|supervl|${prompt}|k${k}|${sampled ? `T${TEMP}` : "T0"}|${thinking ? "think" : "nothink"}|v${i}|${p.patientId}|${p.nctId}|${promptHash}|live`;
  try {
    return await cache.get(key, async () => {
      let v;
      for (let attempt = 0; ; attempt++) { // eval-level retry on top of llm.ts backoff (rate limits); throws after 4, never cached
        try { v = await voteOnce(patient, t, cfg, shots, i); break; } catch (e) {
          if (attempt >= 3) throw e;
          if (errLog++ < 8) console.log(`  retry ${attempt + 1} ${p.patientId}/${p.nctId}: ${e instanceof Error ? e.message.slice(0, 160) : e}`);
          await new Promise((r) => setTimeout(r, 5000 * 2 ** attempt));
        }
      }
      return { relevant: v.relevant, viol: v.criteria?.filter((c) => c.status === "violated").length, label: v.label, costUsd: v.costUsd, latencyMs: v.latencyMs, inputTokens: v.inputTokens, outputTokens: v.outputTokens, fallback: v.fallbackUsed, stub: v.stub } as V;
    });
  } catch (e) {
    return { label: -1 as unknown as Label, costUsd: 0, latencyMs: 0, inputTokens: 0, outputTokens: 0, fallback: false, stub: false, err: e instanceof Error ? e.message.slice(0, 200) : String(e) };
  }
}

/** Run n votes for every pair; returns votes[pairIndex][voteIndex]. Flat task list so concurrency is global. */
async function runVotes(split: Split, prompt: Prompt, k: number, n: number, sampled: boolean, thinking: boolean): Promise<V[][]> {
  const tasks = split.pairs.flatMap((p, pi) => [...Array(n).keys()].map((i) => ({ p, pi, i })));
  const out: V[][] = split.pairs.map(() => []);
  let done = 0;
  await pool(tasks, CONC, async ({ p, pi, i }) => {
    out[pi][i] = await vote(split, p, prompt, k, sampled, i, thinking);
    if (++done % 100 === 0) console.log(`  ${prompt} k=${k} ${thinking ? "think" : "nothink"} ${sampled ? "sampled" : "greedy"}: ${done}/${tasks.length}`);
  });
  return out;
}

const labelOf = (v: V, minViolated: number): number => (v.err ? -1 : v.relevant === undefined ? v.label : verdictOf(v.relevant, Array(v.viol ?? 0).fill({ status: "violated" }), minViolated));
/** groups[m] = votes of member m for one pair. */
function predict(groups: V[][], minViolated: number, bias: [number, number, number], weights: number[] = groups.map(() => 1)): number {
  const ok = groups.map((vs) => vs.filter((v) => !v.err));
  if (!ok.some((vs) => vs.length)) return -1;
  return decideVotes(ok.map((vs) => vs.map((v) => labelOf(v, minViolated) as Label)), bias, weights).label;
}
type PairVotes = V[][]; // [member][vote]

function metrics(y: number[], pred: number[], pairs: PairVotes[], groups: string[]) {
  const votes = pairs.map((pv) => pv.flat());
  const pairLat = votes.map((vs) => Math.max(0, ...vs.map((v) => v.latencyMs)));
  const cost = votes.reduce((s, vs) => s + vs.reduce((t, v) => t + v.costUsd, 0), 0);
  const patients = new Set(groups).size;
  return {
    n: y.length, accuracy: accuracy(y, pred), macroF1: macroF1(y, pred),
    recall: { not_relevant: prf(y, pred, 0).recall, excluded: prf(y, pred, 1).recall, eligible: prf(y, pred, 2).recall },
    costPerPairUsd: cost / y.length, costPer1000PatientsUsd: (cost / patients) * 1000, latencyP50Ms: percentile(pairLat, 50),
    errors: pred.filter((x) => x < 0).length, fallbacks: votes.flat().filter((v) => v.fallback).length,
    outputTokensPerVote: votes.flat().reduce((s, v) => s + v.outputTokens, 0) / Math.max(1, votes.flat().length),
  };
}

const BIAS_GRID = [-0.4, -0.3, -0.2, -0.1, 0, 0.1, 0.2, 0.3, 0.4];
/** Per-class offsets for (not_relevant, excluded); eligible fixed at 0. Best macro-F1, ties -> smallest total offset. */
function fitBias(y: number[], votes: PairVotes[], minViolated: number, w: number[], idx = y.map((_, i) => i)) {
  let best = { bias: [0, 0, 0] as [number, number, number], f1: -1 };
  for (const b0 of BIAS_GRID) for (const b1 of BIAS_GRID) {
    const bias: [number, number, number] = [b0, b1, 0];
    const f1 = macroF1(idx.map((i) => y[i]), idx.map((i) => predict(votes[i], minViolated, bias, w)));
    if (f1 > best.f1 + 1e-9 || (Math.abs(f1 - best.f1) <= 1e-9 && Math.abs(b0) + Math.abs(b1) < Math.abs(best.bias[0]) + Math.abs(best.bias[1]))) best = { bias, f1 };
  }
  return best;
}
/** Honest estimate of the bias step: 2-fold split by patient, fit on one half, score the other. */
function cvBias(split: Split, y: number[], votes: PairVotes[], minViolated: number, w: number[]) {
  const pats = [...new Set(split.pairs.map((p) => p.patientId))].sort();
  const fold = new Map(pats.map((p, i) => [p, i % 2]));
  const pred = y.map(() => -1);
  for (const f of [0, 1]) {
    const tr = y.map((_, i) => i).filter((i) => fold.get(split.pairs[i].patientId) !== f);
    const b = fitBias(y, votes, minViolated, w, tr).bias;
    y.forEach((_, i) => { if (fold.get(split.pairs[i].patientId) === f) pred[i] = predict(votes[i], minViolated, b, w); });
  }
  return { accuracy: accuracy(y, pred), macroF1: macroF1(y, pred) };
}

const fmt = (m: ReturnType<typeof metrics>) => `acc ${(m.accuracy * 100).toFixed(1)}%  F1 ${m.macroF1.toFixed(3)}  rec NR/EX/EL ${[m.recall.not_relevant, m.recall.excluded, m.recall.eligible].map((x) => x.toFixed(2)).join("/")}  $${m.costPer1000PatientsUsd.toFixed(2)}/1k pts  p50 ${(m.latencyP50Ms / 1000).toFixed(1)}s  err ${m.errors} fb ${m.fallbacks} out/vote ${m.outputTokensPerVote.toFixed(0)}`;

async function dev() {
  const split = loadSplit("trec2021", a["limit-patients"] ? Number(a["limit-patients"]) : undefined);
  const y = split.pairs.map((p) => p.label);
  const g = split.pairs.map((p) => p.patientId);
  const resFile = path.join(__dirname, "dev2021.json");
  const res: Record<string, unknown> = fs.existsSync(resFile) ? JSON.parse(fs.readFileSync(resFile, "utf8")) : {};
  const t0 = performance.now();
  if (a.members) {
    // --members prompt:k:think|nothink:votes:weight,...  (sampled votes at T=TEMP; prefixes of 1/3/5 votes are scored too)
    const members: Member[] = a.members.split(",").map((x) => x.split(":")).map(([p, k, th, n, w]) => ({ prompt: p as Prompt, fewShotK: Number(k), thinking: th === "think", votes: Number(n), weight: Number(w ?? 1) }));
    const runs = await Promise.all(members.map((m) => runVotes(split, m.prompt, m.fewShotK, m.votes, true, m.thinking)));
    const maxV = Math.max(...members.map((m) => m.votes));
    const w = members.map((m) => m.weight);
    for (const nv of [1, 3, 5].filter((x) => x <= maxV)) for (const mv of members.some((m) => m.prompt === "decomp") ? [1, 2] : [1]) {
      const sub: PairVotes[] = split.pairs.map((_, pi) => runs.map((r) => r[pi].slice(0, nv)));
      const id = `${members.map((m) => `${m.prompt}-k${m.fewShotK}-${m.thinking ? "think" : "nothink"}-w${m.weight}`).join("+")}-T${TEMP}-votes${nv}-minViol${mv}`;
      const m = metrics(y, sub.map((pv) => predict(pv, mv, [0, 0, 0], w)), sub, g);
      const fb = fitBias(y, sub, mv, w);
      const mb = metrics(y, sub.map((pv) => predict(pv, mv, fb.bias, w)), sub, g);
      const cv = cvBias(split, y, sub, mv, w);
      res[id] = { members: members.map((x) => ({ ...x, votes: Math.min(nv, x.votes) })), temperature: TEMP, minViolated: mv, raw: m, bias: fb.bias, withBias: mb, biasCV2fold: cv };
      console.log(`${id}\n   raw   ${fmt(m)}\n   +bias ${JSON.stringify(fb.bias)} acc ${(mb.accuracy * 100).toFixed(1)}% F1 ${mb.macroF1.toFixed(3)} rec ${[mb.recall.not_relevant, mb.recall.excluded, mb.recall.eligible].map((x) => x.toFixed(2)).join("/")} | 2-fold CV acc ${(cv.accuracy * 100).toFixed(1)}% F1 ${cv.macroF1.toFixed(3)}`);
    }
  } else {
    const variants = (a.variants ?? "direct:0:think,decomp:0:nothink,decomp:3:nothink,decomp:6:nothink,direct:6:think").split(",").map((s) => s.split(":")).map(([p, k, th]) => ({ prompt: p as Prompt, k: Number(k), thinking: th !== "nothink" }));
    const runs = await Promise.all(variants.map((v) => runVotes(split, v.prompt, v.k, 1, false, v.thinking)));
    variants.forEach((v, i) => {
      for (const mv of v.prompt === "decomp" ? [1, 2] : [1]) {
        const id = `${v.prompt}-k${v.k}-${v.thinking ? "think" : "nothink"}-T0-votes1-minViol${mv}`;
        const pv: PairVotes[] = runs[i].map((vs) => [vs]);
        const m = metrics(y, pv.map((x) => predict(x, mv, [0, 0, 0])), pv, g);
        res[id] = { members: [{ prompt: v.prompt, fewShotK: v.k, thinking: v.thinking, votes: 1, weight: 1 }], temperature: 0, minViolated: mv, raw: m };
        console.log(`${id.padEnd(38)} ${fmt(m)}`);
      }
    });
  }
  res._meta = { split: "TREC CT 2021 calibration (data/calib_*.jsonl)", pairs: split.pairs.length, patients: split.patients.size, fewShotPool: "eval/supervl/pool.json (2021, calibration patients removed)", updatedAt: new Date().toISOString(), cacheHits: cache.hits, cacheMisses: cache.misses };
  fs.mkdirSync(path.dirname(resFile), { recursive: true });
  fs.writeFileSync(resFile, JSON.stringify(res, null, 2));
  console.log(`dev phase ${((performance.now() - t0) / 1000).toFixed(0)}s, cache hits ${cache.hits} misses ${cache.misses}`);
}

function freeze() {
  const res = JSON.parse(fs.readFileSync(path.join(__dirname, "dev2021.json"), "utf8"));
  const id = a.id;
  const r = res[id];
  if (!r) throw new Error(`unknown dev result ${id}; have: ${Object.keys(res).join(", ")}`);
  const useBias = a.bias !== "false" && r.bias;
  const config: SuperVLConfig = { model: SUPER_VL_MODEL, members: r.members, temperature: r.temperature, bias: useBias ? r.bias : [0, 0, 0], minViolated: r.minViolated };
  const devAll = Object.fromEntries(Object.entries(res).filter(([k]) => k !== "_meta").map(([k, v]) => { const x = v as { raw: { accuracy: number; macroF1: number }; withBias?: { accuracy: number; macroF1: number }; biasCV2fold?: unknown }; return [k, { accuracy: x.raw.accuracy, macroF1: x.raw.macroF1, ...(x.withBias ? { withBias: { accuracy: x.withBias.accuracy, macroF1: x.withBias.macroF1 }, biasCV2fold: x.biasCV2fold } : {}) }]; }));
  const out = {
    status: "frozen",
    frozenAt: new Date().toISOString(),
    selectedOn: res._meta,
    selected: id,
    selectionRule: a.rule ?? "best macro-F1 on the 2021 calibration split; TREC 2022 never used to choose anything",
    config,
    dev2021: { selected: useBias ? { ...r.withBias, raw: r.raw, biasCV2fold: r.biasCV2fold } : r.raw, all: devAll },
  };
  fs.writeFileSync(CFG_FILE, JSON.stringify(out, null, 2) + "\n");
  console.log(`frozen ${id}:`, JSON.stringify(config));
}

async function test() {
  const frozen = JSON.parse(fs.readFileSync(CFG_FILE, "utf8"));
  if (frozen.status !== "frozen") throw new Error("eval/supervl/frozen.json is not frozen; run --phase freeze on 2021 first");
  // --ablation k0: post-hoc ablation of the frozen config with no retrieved examples. Reported separately, never used to select.
  const ablation = a.ablation === "k0";
  const cfg: SuperVLConfig = ablation ? { ...frozen.config, members: frozen.config.members.map((m: SuperVLConfig["members"][number]) => ({ ...m, fewShotK: 0 })) } : frozen.config;
  const split = loadSplit("trec2022");
  const t0 = performance.now();
  const sampled = cfg.temperature > 0;
  const runs = await Promise.all(cfg.members.map((m) => runVotes(split, m.prompt, m.fewShotK, m.votes, sampled, m.thinking)));
  const w = cfg.members.map((m) => m.weight);
  // Plain zero-shot Super VL with the shared single-model prompt (same as the other single-model rows in /eval).
  const zs: Sample[] = ablation ? [] : await pool(split.pairs, CONC, async (p) => {
    const key = `${split.name}|direct|${SUPER_VL_MODEL}|${p.patientId}|${p.nctId}|live`;
    try {
      const r = await cache.get(key, () => directStage(SUPER_VL_MODEL, split.patients.get(p.patientId)!, split.trials.get(p.nctId)!));
      return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred: r.out, latencyMs: r.latencyMs, costUsd: r.costUsd, inputTokens: r.inputTokens, outputTokens: r.outputTokens, stub: r.stub };
    } catch (e) {
      return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred: -1, latencyMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, stub: false, error: e instanceof Error ? e.message : String(e) };
    }
  });
  const pipe: Sample[] = split.pairs.map((p, i) => {
    const pv = runs.map((r) => r[i]);
    const vs = pv.flat();
    const ok = vs.filter((v) => !v.err);
    return { patientId: p.patientId, nctId: p.nctId, label: p.label, pred: predict(pv, cfg.minViolated, cfg.bias, w), latencyMs: Math.max(0, ...ok.map((v) => v.latencyMs)), costUsd: vs.reduce((s, v) => s + v.costUsd, 0), inputTokens: vs.reduce((s, v) => s + v.inputTokens, 0), outputTokens: vs.reduce((s, v) => s + v.outputTokens, 0), stub: vs.some((v) => v.stub), ...(ok.length ? {} : { error: vs[0]?.err }) };
  });
  const extra = (s: Sample[]) => {
    const y = s.map((x) => x.label), pr = s.map((x) => x.pred);
    return { recall: { not_relevant: prf(y, pr, 0).recall, excluded: prf(y, pr, 1).recall, eligible: prf(y, pr, 2).recall }, costPer1000PatientsUsd: (s.reduce((t, x) => t + x.costUsd, 0) / new Set(s.map((x) => x.patientId)).size) * 1000 };
  };
  if (ablation) {
    const row = { id: "supervl-pipeline-no-shots", label: "Super VL pipeline without retrieved examples (post-hoc ablation)", kind: "open-model", models: [SUPER_VL_MODEL], note: "Frozen config with fewShotK = 0 for both members; run after the frozen 2022 test, not used to choose anything.", summary: summarize(pipe), extra: { ...extra(pipe), config: cfg } };
    console.log(`${row.id} acc ${(row.summary.accuracy.value * 100).toFixed(1)}% [${(row.summary.accuracy.lo * 100).toFixed(1)}, ${(row.summary.accuracy.hi * 100).toFixed(1)}]  F1 ${row.summary.macroF1.value.toFixed(3)}  rec ${JSON.stringify(row.extra.recall)}  $${row.extra.costPer1000PatientsUsd.toFixed(2)}/1k pts  p50 ${(row.summary.latencyP50Ms / 1000).toFixed(1)}s  err ${row.summary.errors}`);
    fs.writeFileSync(path.join(__dirname, "results-2022-ablation-no-shots.json"), JSON.stringify({ generatedAt: new Date().toISOString(), wallClockSeconds: Math.round((performance.now() - t0) / 1000), row, samples: pipe }, null, 2));
    return;
  }
  const rows = [
    { id: "supervl-pipeline", label: "Super VL pipeline (optimised on 2021, frozen)", kind: "open-model", models: [SUPER_VL_MODEL], note: `Nemotron 3.5 Super VL only. Votes: ${cfg.members.map((m) => `${m.votes} x ${m.prompt === "decomp" ? "criterion decomposition (verbatim evidence, deterministic verdict)" : "direct label"}${m.thinking ? " with reasoning" : ""}${m.fewShotK ? `, ${m.fewShotK} retrieved TREC 2021 examples` : ""}${cfg.members.length > 1 ? `, weight ${m.weight}` : ""}`).join(" + ")}; T=${cfg.temperature}; per-class bias ${JSON.stringify(cfg.bias)} fitted on the balanced 2021 split. Config frozen ${frozen.frozenAt} before this run.`, summary: summarize(pipe), extra: { ...extra(pipe), config: cfg, dev2021: frozen.dev2021.selected } },
    { id: "supervl-zero-shot", label: "Nemotron 3.5 Super VL alone (zero-shot)", kind: "open-model", models: [SUPER_VL_MODEL], note: "One call, direct 3-class label, same prompt as the other single-model rows.", summary: summarize(zs), extra: extra(zs) },
  ];
  for (const r of rows) console.log(`${r.id.padEnd(20)} acc ${(r.summary.accuracy.value * 100).toFixed(1)}% [${(r.summary.accuracy.lo * 100).toFixed(1)}, ${(r.summary.accuracy.hi * 100).toFixed(1)}]  F1 ${r.summary.macroF1.value.toFixed(3)}  rec ${JSON.stringify(r.extra.recall)}  $${r.extra.costPer1000PatientsUsd.toFixed(2)}/1k pts  p50 ${(r.summary.latencyP50Ms / 1000).toFixed(1)}s  err ${r.summary.errors}`);
  const out = { generatedAt: new Date().toISOString(), testedOnce: "TREC CT 2022, 300 balanced pairs (data/test/trec2022_300.jsonl)", wallClockSeconds: Math.round((performance.now() - t0) / 1000), frozenConfig: frozen, rows, samples: { "supervl-pipeline": pipe, "supervl-zero-shot": zs } };
  fs.writeFileSync(path.join(__dirname, "results-2022.json"), JSON.stringify(out, null, 2));
  // Additive only: the app's /eval report (public/eval/trec.json) is not touched.
}

const phase = a.phase ?? "dev";
(phase === "dev" ? dev() : phase === "freeze" ? Promise.resolve(freeze()) : phase === "test" ? test() : Promise.reject(new Error(`unknown phase ${phase}`))).catch((e) => { console.error(e); process.exit(1); });
