/**
 * One-off importers into public/eval/raw/<row>.jsonl (the benchmark's answer files):
 *   npx tsx eval/bench/import.ts pr3 <dir with PR #3 eval/baselines/pairs/*.jsonl>
 *   npx tsx eval/bench/import.ts trec <eval/trec cache jsonl> [<trec-pairs.jsonl>]   (BM25 + earlier direct-label rows + pipeline rows)
 *   npx tsx eval/bench/import.ts external <file.jsonl> <rowId>                        (eval/README.md "Adding external results" format)
 */
import fs from "fs";
import path from "path";
import { LABEL_OF, loadTest, type Verdict } from "./protocol";
import { RAW_DIR, promptSha, type Answer } from "./run";
import { costOf } from "./providers";

const readJsonl = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const write = (id: string, rows: Answer[]) => { fs.mkdirSync(RAW_DIR, { recursive: true }); fs.writeFileSync(path.join(RAW_DIR, `${id}.jsonl`), rows.map((r) => JSON.stringify(r)).join("\n") + "\n"); console.log(`${id}: ${rows.length} answers`); };

const PR3_FILES: Record<string, [string, string]> = {
  "cf-super-120b": ["nvidia_nemotron-3-super-120b-a12b.jsonl", "nvidia/nemotron-3-super-120b-a12b"],
  "cf-ultra": ["nvidia_Nemotron-3-Ultra-550b-a55b.jsonl", "nvidia/Nemotron-3-Ultra-550b-a55b"],
  "cf-lightning": ["nvidia_Nemotron-3_5-Lightning.jsonl", "nvidia/Nemotron-3_5-Lightning"],
  "cf-lightning-nothink": ["nvidia_Nemotron-3_5-Lightning_nothink.jsonl", "nvidia/Nemotron-3_5-Lightning"],
  "cf-nano": ["nvidia_NVIDIA-Nemotron-3-Nano-30B-A3B.jsonl", "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B"],
  "cf-gpt-oss-120b": ["openai_gpt-oss-120b.jsonl", "openai/gpt-oss-120b"],
  "cf-qwen3.8-27b": ["Qwen_Qwen3.8-27B.jsonl", "Qwen/Qwen3.8-27B"],
  "cf-super-vl-pr3": ["nvidia_Nemotron-3.5-Super-VL.jsonl", "nvidia/Nemotron-3.5-Super-VL"],
};

function pr3(dir: string) {
  const truth = new Map(loadTest().pairs.map((p) => [`${p.patientId}|${p.nctId}`, p.label]));
  for (const [id, [file, model]] of Object.entries(PR3_FILES)) {
    const f = path.join(dir, file);
    if (!fs.existsSync(f)) { console.warn(`missing ${f}`); continue; }
    const last = new Map<string, any>();
    for (const r of readJsonl(f)) { const k = `${r.patient_id}|${r.nct_id}`; if (!last.has(k) || !r.error) last.set(k, r); }
    const rows: Answer[] = [...last.values()].map((r) => {
      const pred = r.pred ? LABEL_OF[r.pred as Verdict] : -1;
      const invalid = r.error ? "api_error" : r.pred ? undefined : r.finish === "length" ? "truncated" : "unparseable";
      return { patientId: String(r.patient_id), nctId: r.nct_id, label: truth.get(`${r.patient_id}|${r.nct_id}`) ?? r.label, pred, verdict: r.pred ?? null, ...(invalid ? { invalid } : {}), finish: r.finish ?? null, latencyMs: r.latency_ms ?? 0, costUsd: costOf(model, r.tokens_in ?? 0, r.tokens_out ?? 0), inputTokens: r.tokens_in ?? 0, outputTokens: r.tokens_out ?? 0, attempts: r.attempts, ...(r.error ? { error: r.error } : {}), content: r.raw_head ?? null, promptSha: promptSha("criteria"), source: "PR #3 run, 2026-12-02 11:43 CET (same protocol; answer text not logged except the head of invalid answers)" } as Answer;
    });
    write(id, rows);
  }
}

/** Earlier eval/trec runner: cache lines [key, stage]; key = split|stage|model|extra|patient|nct|live|hash. */
function trec(cacheFile: string, pairsFile?: string) {
  const test = loadTest();
  const truth = new Map(test.pairs.map((p) => [`${p.patientId}|${p.nctId}`, p.label]));
  const want: Record<string, string> = { "nvidia/Nemotron-3.5-Super-VL": "legacy-direct-super-vl", "nvidia/nemotron-3-super-120b-a12b": "legacy-direct-super-120b", "nvidia/Nemotron-3-Ultra-550b-a55b": "legacy-direct-ultra" };
  const out: Record<string, Map<string, Answer>> = {};
  for (const line of fs.readFileSync(cacheFile, "utf8").split("\n")) {
    if (!line.trim()) continue;
    const [key, v] = JSON.parse(line);
    const [split, stage, model, extra, pid, nct, live] = String(key).split("|");
    if (split !== "trec2022" || stage !== "direct" || extra !== "" || live !== "live" || !want[model]) continue;
    const id = want[model];
    (out[id] ??= new Map()).set(`${pid}|${nct}`, { patientId: pid, nctId: nct, label: truth.get(`${pid}|${nct}`) ?? -1, pred: v.out, verdict: ["not_relevant", "excluded", "eligible"][v.out] ?? null, latencyMs: v.latencyMs, costUsd: v.costUsd, inputTokens: v.inputTokens, outputTokens: v.outputTokens, source: "eval/trec/run.ts direct-label run, 2026-12-02 (earlier prompt)" });
  }
  for (const [id, m] of Object.entries(out)) write(id, [...m.values()]);
  if (pairsFile && fs.existsSync(pairsFile)) {
    // BM25 and pipeline rows from the earlier runner's per-pair export
    const byCfg = new Map<string, Answer[]>();
    for (const r of readJsonl(pairsFile)) (byCfg.get(r.config) ?? byCfg.set(r.config, []).get(r.config)!).push({ patientId: String(r.patientId), nctId: r.nctId, label: Number(r.label), pred: Number(r.pred), verdict: ["not_relevant", "excluded", "eligible"][Number(r.pred)] ?? null, ...(Number(r.pred) < 0 ? { invalid: r.error ? "api_error" : "unparseable" } : {}), latencyMs: Number(r.latencyMs ?? 0), costUsd: Number(r.costUsd ?? 0), inputTokens: Number(r.inputTokens ?? 0), outputTokens: Number(r.outputTokens ?? 0), ...(r.error ? { error: r.error } : {}), source: `eval/trec/run.ts config ${r.config}` } as Answer);
    for (const [cfg, rows] of byCfg) write(cfg === "bm25" ? "bm25" : `pipe-${cfg}`, rows);
  }
}

function external(file: string, id: string) {
  const truth = new Map(loadTest().pairs.map((p) => [`${p.patientId}|${p.nctId}`, p.label]));
  write(id, readJsonl(file).map((r) => ({ patientId: String(r.patientId), nctId: r.nctId, label: truth.get(`${r.patientId}|${r.nctId}`) ?? -1, pred: Number(r.pred), verdict: ["not_relevant", "excluded", "eligible"][Number(r.pred)] ?? null, ...(Number(r.pred) < 0 ? { invalid: r.error === "missing" ? "missing" : r.error ? "api_error" : "unparseable" } : {}), latencyMs: Number(r.latencyMs ?? 0), costUsd: Number(r.costUsd ?? 0), inputTokens: Number(r.inputTokens ?? 0), outputTokens: Number(r.outputTokens ?? 0), ...(r.error ? { error: r.error } : {}), ...(r.content ? { content: r.content } : {}), source: path.basename(file) } as Answer)));
}

const [cmd, ...args] = process.argv.slice(2);
if (cmd === "pr3") pr3(args[0]);
else if (cmd === "trec") trec(args[0], args[1]);
else if (cmd === "external") external(args[0], args[1]);
else { console.error("usage: import.ts pr3 <dir> | trec <cache.jsonl> [trec-pairs.jsonl] | external <file> <rowId>"); process.exit(1); }
