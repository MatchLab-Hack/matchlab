/**
 * Prompt-fix runner: protocol A (eval/bench) with only the system prompt swapped.
 * Same model, user message, parser, max_tokens, temperature and thinking-off as the super-nothink row.
 *
 *   npx tsx eval/prompt-fix/run.ts --split trec2021 --variant <name>   one prompt from variants.json (calibration only)
 *   npx tsx eval/prompt-fix/run.ts --vote-calib                        frozen.json vote rule over the stored 2021 member runs (no API call)
 *   npx tsx eval/prompt-fix/run.ts --split trec2022 --frozen           frozen.json only: the one test run
 *   npx tsx eval/prompt-fix/run.ts --report <jsonl> [--write]          summary (and results-2022.json + config-row.json), no API call
 */
import fs from "fs";
import path from "path";
import { createHash } from "crypto";
import { loadTest, labelOf, LABEL_OF, verdictUserPrompt, type Pair } from "../bench/protocol";
import { callModel, costOf } from "../bench/providers";
import { summarize, type Sample } from "../trec/metrics";

const DIR = __dirname;
const MODEL = "nvidia/nemotron-3-super-120b-a12b";
const SPEND_CAP_USD = 3;
const arg = (k: string) => { const i = process.argv.indexOf(`--${k}`); return i < 0 ? undefined : process.argv[i + 1] ?? "true"; };
const sha = (s: string) => createHash("sha256").update(s).digest("hex").slice(0, 12);
const readJsonl = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const variants = () => JSON.parse(fs.readFileSync(path.join(DIR, "variants.json"), "utf8")).variants as Record<string, string>;
interface Frozen { variant: string; members: string[]; prompts: Record<string, string>; promptSha: string; rule: string }
function loadFrozen(): Frozen {
  const f: Frozen = JSON.parse(fs.readFileSync(path.join(DIR, "frozen.json"), "utf8"));
  if (sha(JSON.stringify(f.members.map((m) => f.prompts[m]))) !== f.promptSha) throw new Error("frozen.json promptSha mismatch");
  return f;
}

/** Majority of the member predictions (invalid -1 counts as a vote); no majority -> first member. */
export const vote = (preds: number[]) => {
  const c = new Map<number, number>();
  for (const p of preds) c.set(p, (c.get(p) ?? 0) + 1);
  const [top, n] = [...c.entries()].sort((a, b) => b[1] - a[1])[0];
  return n >= 2 ? top : preds[0];
};

function report(rows: { label: number; pred: number; patientId: string; nctId: string; latencyMs: number; costUsd: number; inputTokens: number; outputTokens: number; error?: string }[]) {
  const s = summarize(rows.map((r) => ({ ...r, stub: false })) as Sample[]);
  const cm = [0, 1, 2].map((g) => [0, 1, 2, -1].map((p) => rows.filter((r) => r.label === g && r.pred === p).length));
  return { summary: s, confusion: { rows: "gold not_relevant/excluded/eligible", cols: "pred not_relevant/excluded/eligible/invalid", m: cm } };
}
const brief = (name: string, rows: any[]) => { const r = report(rows); return { variant: name, acc: r.summary.accuracy, macroF1: r.summary.macroF1, confusion: r.confusion.m, p50: r.summary.latencyP50Ms, p95: r.summary.latencyP95Ms, errors: r.summary.errors, spentUsd: +rows.reduce((a, x) => a + x.costUsd, 0).toFixed(4) }; };

/** One call of protocol A with the given system prompt. */
async function ask(system: string, patient: string, trial: any) {
  const r = await callModel(MODEL, system, verdictUserPrompt(patient, trial), { maxTokens: 16000, thinking: false });
  const v = r.error ? null : labelOf(r.content);
  return { pred: v ? LABEL_OF[v] : -1, verdict: v, ...(v ? {} : { invalid: r.error ? "api_error" : r.finish === "length" ? "truncated" : "unparseable" }), finish: r.finish, latencyMs: r.latencyMs, costUsd: costOf(MODEL, r.inputTokens, r.outputTokens), inputTokens: r.inputTokens, outputTokens: r.outputTokens, attempts: r.attempts, ...(r.error ? { error: r.error } : {}), content: r.content };
}

async function main() {
  if (arg("report")) {
    const rows = readJsonl(arg("report")!);
    const r = report(rows);
    console.log(JSON.stringify(r, null, 1));
    if (arg("write")) {
      const f = loadFrozen();
      const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
      const ci = (c: { value: number; lo: number; hi: number }) => ({ value: r4(c.value), lo: r4(c.lo), hi: r4(c.hi) });
      const s = r.summary;
      const summary = { ...s, accuracy: ci(s.accuracy), macroF1: ci(s.macroF1), eligiblePrecision: r4(s.eligiblePrecision), eligibleRecall: r4(s.eligibleRecall), eligibleF1: r4(s.eligibleF1) };
      const row = { id: `super-nothink-${f.variant}`, label: `Nemotron 3 Super 120B, thinking off, ${f.members.length}-prompt vote (error analysis on TREC 2021)`, kind: "open-model", models: [MODEL], note: `Protocol A, but ${f.members.length} system prompts per pair (${f.members.join(", ")}; eval/prompt-fix/frozen.json, sha ${f.promptSha}) sent in parallel and majority-voted (no majority: ${f.members[0]}); chosen on TREC 2021 only; temperature 0; reasoning off (enable_thinking=false); cost = sum of the calls, latency = slowest call`, summary };
      fs.writeFileSync(path.join(DIR, "config-row.json"), JSON.stringify(row, null, 2) + "\n");
      fs.writeFileSync(path.join(DIR, "results-2022.json"), JSON.stringify({ split: "trec2022", variant: f.variant, members: f.members, promptSha: f.promptSha, model: MODEL, spentUsd: r4(rows.reduce((a: number, x: any) => a + x.costUsd, 0)), summary, confusion: r.confusion }, null, 2) + "\n");
    }
    return;
  }
  if (arg("vote-calib")) {
    const f = loadFrozen();
    const runs = f.members.map((m) => new Map(readJsonl(path.join(DIR, "calib", `${m}.jsonl`)).map((r: any) => [`${r.patientId}|${r.nctId}`, r])));
    const rows = [...runs[0].values()].map((r0: any) => {
      const ms = runs.map((m) => m.get(`${r0.patientId}|${r0.nctId}`));
      return { ...r0, pred: vote(ms.map((m) => m.pred)), latencyMs: Math.max(...ms.map((m) => m.latencyMs)), costUsd: ms.reduce((a, m) => a + m.costUsd, 0) };
    });
    console.log(JSON.stringify(brief(f.variant, rows)));
    return;
  }
  try { process.loadEnvFile(path.resolve(DIR, "../../.env.local")); } catch { /* key may come from the shell */ }
  if (!process.env.NEBIUS_API_KEY) throw new Error("NEBIUS_API_KEY missing");
  const split = arg("split") as "trec2021" | "trec2022";
  if (split !== "trec2021" && split !== "trec2022") throw new Error("--split trec2021|trec2022");
  let name: string, members: string[], prompts: Record<string, string>, promptSha: string;
  if (split === "trec2022") {
    // test-set integrity: 2022 runs only the committed frozen config
    if (!arg("frozen")) throw new Error("trec2022 runs only with --frozen");
    const f = loadFrozen();
    ({ variant: name, members, prompts, promptSha } = f);
  } else {
    name = arg("variant")!;
    prompts = variants();
    if (!prompts[name]) throw new Error(`unknown variant ${name}`);
    members = [name];
    promptSha = sha(prompts[name]);
  }
  const test = loadTest(split);
  const out = split === "trec2022" ? path.join(DIR, "predictions-2022.jsonl") : path.join(DIR, "calib", `${name}.jsonl`);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  if (fs.existsSync(out)) throw new Error(`${out} exists; refusing to rerun`);
  let i = 0, spent = 0;
  const rows: any[] = [];
  const worker = async () => {
    while (i < test.pairs.length) {
      if (spent >= SPEND_CAP_USD) throw new Error("spend cap");
      const p: Pair = test.pairs[i++];
      const ms = await Promise.all(members.map((m) => ask(prompts[m], test.patients.get(p.patientId)!, test.trials.get(p.nctId)!)));
      const a0 = ms[0];
      const pred = vote(ms.map((m) => m.pred));
      const sum = (k: "costUsd" | "inputTokens" | "outputTokens") => ms.reduce((a, m) => a + m[k], 0);
      const errs = ms.filter((m) => m.error).map((m) => m.error);
      const a = members.length === 1
        ? { patientId: p.patientId, nctId: p.nctId, label: p.label, ...a0 }
        : { patientId: p.patientId, nctId: p.nctId, label: p.label, pred, verdict: pred >= 0 ? ["not_relevant", "excluded", "eligible"][pred] : null, ...(pred < 0 ? { invalid: "no_valid_majority" } : {}), finish: a0.finish, latencyMs: Math.max(...ms.map((m) => m.latencyMs)), costUsd: sum("costUsd"), inputTokens: sum("inputTokens"), outputTokens: sum("outputTokens"), attempts: Math.max(...ms.map((m) => m.attempts)), ...(errs.length ? { error: errs.join(" | ") } : {}), content: a0.content, members: Object.fromEntries(members.map((m, j) => [m, { pred: ms[j].pred, content: ms[j].content }])) };
      spent += a.costUsd;
      rows.push({ ...a, promptSha });
      fs.appendFileSync(out, JSON.stringify({ ...a, promptSha, source: `eval/prompt-fix/run.ts ${name}, ${new Date().toISOString().slice(0, 10)}` }) + "\n");
    }
  };
  await Promise.all(Array.from({ length: 30 }, worker));
  console.log(JSON.stringify({ split, promptSha, ...brief(name, rows) }));
}

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
