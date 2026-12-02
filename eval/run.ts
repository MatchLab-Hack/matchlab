import fs from "fs";
import path from "path";
import { chat, chatJSON, vision, isStubMode, type LLMResult } from "../lib/llm";
import { getModel, MODELS } from "../lib/models";
import { TASKS, type Row } from "./tasks";
import { percentile } from "./scoring";
import type { EvalReport, ModelResult } from "./types";

const ROOT = path.resolve(__dirname, "..");

function parseArgs(argv: string[]) {
  const a: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) if (argv[i].startsWith("--")) a[argv[i].slice(2)] = argv[i + 1]?.startsWith("--") || argv[i + 1] === undefined ? "true" : argv[++i];
  return a;
}

export async function pool<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}

export function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((ok, no) => {
    const t = setTimeout(() => no(new Error(`timeout after ${ms}ms`)), ms);
    p.then((v) => { clearTimeout(t); ok(v); }, (e) => { clearTimeout(t); no(e); });
  });
}

function imageDataUrl(p: string): string {
  const abs = path.resolve(ROOT, p);
  const ext = path.extname(abs).slice(1).toLowerCase();
  const mime = ext === "pdf" ? "application/pdf" : `image/${ext === "jpg" ? "jpeg" : ext}`;
  return `data:${mime};base64,${fs.readFileSync(abs).toString("base64")}`;
}

interface Sample { score: number; latencyMs: number; tokens: number; costUsd: number; error?: string }

async function runOne(modelId: string, row: Row, task: (typeof TASKS)[string], timeoutMs: number): Promise<Sample> {
  const t0 = performance.now();
  try {
    if (modelId === "none") {
      const out = task.baseline(row);
      return { score: task.score(out, row), latencyMs: performance.now() - t0, tokens: 0, costUsd: 0 };
    }
    const { system, user } = task.buildPrompt(row);
    let r: LLMResult<unknown>;
    if (row.input.imagePath && getModel(modelId)?.modality === "vision") {
      const v = await withTimeout(vision(`${system}\n\n${user}`, imageDataUrl(row.input.imagePath), { model: modelId, timeoutMs }), timeoutMs);
      const text = v.output.trim().replace(/^```(?:json)?|```$/g, "");
      r = { ...v, output: JSON.parse(text) };
    } else {
      r = await withTimeout(chatJSON([{ role: "system", content: system }, { role: "user", content: user }], task.schema, { model: modelId, timeoutMs }), timeoutMs);
    }
    return { score: task.score(r.output, row), latencyMs: r.latencyMs, tokens: r.usage.inputTokens + r.usage.outputTokens, costUsd: r.costUsd };
  } catch (e) {
    return { score: 0, latencyMs: performance.now() - t0, tokens: 0, costUsd: 0, error: e instanceof Error ? e.message : String(e) };
  }
}

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export function summarize(model: string, samples: Sample[]): ModelResult {
  return {
    model,
    accuracy: mean(samples.map((s) => s.score)),
    meanLatencyMs: mean(samples.map((s) => s.latencyMs)),
    p95LatencyMs: percentile(samples.map((s) => s.latencyMs), 95),
    meanTokens: mean(samples.map((s) => s.tokens)),
    costPerRequestUsd: mean(samples.map((s) => s.costUsd)),
    errors: samples.filter((s) => s.error).length,
    n: samples.length,
  };
}

export function toMarkdown(r: EvalReport): string {
  const lines = [
    `# Eval ${r.timestamp}`,
    "",
    `Dataset: \`${r.dataset}\` (${r.rows} rows x ${r.runs} run(s)), task: \`${r.task}\`${r.stub ? " - **STUB MODE, numbers are not real**" : ""}`,
    "",
    "| Model | Accuracy | Mean ms | p95 ms | Mean tokens | $/request | Errors |",
    "|---|---|---|---|---|---|---|",
    ...r.results.map((m) => `| ${m.model} | ${(m.accuracy * 100).toFixed(1)}% | ${m.meanLatencyMs.toFixed(0)} | ${m.p95LatencyMs.toFixed(0)} | ${m.meanTokens.toFixed(0)} | $${m.costPerRequestUsd.toFixed(6)} | ${m.errors} |`),
    "",
  ];
  return lines.join("\n");
}

export function toCsv(r: EvalReport): string {
  return ["model,accuracy,mean_latency_ms,p95_latency_ms,mean_tokens,cost_per_request_usd,errors,n", ...r.results.map((m) => [m.model, m.accuracy, m.meanLatencyMs, m.p95LatencyMs, m.meanTokens, m.costPerRequestUsd, m.errors, m.n].join(","))].join("\n") + "\n";
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const datasetPath = args.dataset ?? "eval/datasets/sample-labs.jsonl";
  const taskName = args.task ?? "lab-extract";
  const models = (args.models ?? "none,meta-llama/Llama-3.3-70B-Instruct").split(",").map((s) => s.trim()).filter(Boolean);
  const runs = Number(args.runs ?? 1);
  const concurrency = Number(args.concurrency ?? 4);
  const timeoutMs = Number(args.timeout ?? 60_000);
  const task = TASKS[taskName];
  if (!task) throw new Error(`unknown task ${taskName}; have ${Object.keys(TASKS).join(", ")}`);
  for (const m of models) if (!getModel(m) && m !== "none") console.warn(`warning: ${m} not in registry (cost will be 0). Registry: ${MODELS.map((x) => x.id).join(", ")}`);

  const rows: Row[] = fs.readFileSync(path.resolve(ROOT, datasetPath), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const results: ModelResult[] = [];
  for (const m of models) {
    const jobs = rows.flatMap((row) => Array.from({ length: runs }, () => row));
    const samples = await pool(jobs, concurrency, (row) => runOne(m, row, task, timeoutMs));
    const res = summarize(m, samples);
    const firstErr = samples.find((s) => s.error)?.error;
    console.log(`${m}: acc=${(res.accuracy * 100).toFixed(1)}% errors=${res.errors}${firstErr ? ` (first: ${firstErr})` : ""}`);
    results.push(res);
  }
  const stub = models.some((m) => m !== "none" && isStubMode(m));
  const ts = new Date().toISOString();
  const report: EvalReport = { timestamp: ts, dataset: datasetPath, task: taskName, rows: rows.length, runs, stub, results };
  const stamp = ts.replace(/[:.]/g, "-");
  fs.mkdirSync(path.join(ROOT, "eval/results"), { recursive: true });
  fs.mkdirSync(path.join(ROOT, "public/eval"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, `eval/results/${stamp}.csv`), toCsv(report));
  fs.writeFileSync(path.join(ROOT, `eval/results/${stamp}.md`), toMarkdown(report));
  fs.writeFileSync(path.join(ROOT, "public/eval/latest.json"), JSON.stringify(report, null, 2));
  console.log("\n" + toMarkdown(report));
}

if (require.main === module || process.argv[1]?.endsWith("eval/run.ts")) {
  main().catch((e) => { console.error(e); process.exit(1); });
}
