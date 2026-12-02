/**
 * Every benchmark row with its exact configuration. Shared-protocol rows are run by eval/bench/run.ts;
 * external rows (product as shipped, pipelines, specialists, full system, BM25) arrive as public/eval/raw/<id>.jsonl
 * from their own runners and are scored by the same scorer. A row without an answer file shows as pending.
 */
import type { Pair, ProtocolId, TestSet } from "./protocol";

export type Group = "no-model" | "open" | "closed" | "specialist" | "system" | "criteria-first" | "legacy";

export interface SharedSource {
  type: "shared";
  protocol: ProtocolId;
  model: string;
  thinking?: boolean; // false = chat_template_kwargs.enable_thinking=false
  /** Extra text before the protocol's user prompt (few-shot examples); its cost is added as extraCost per pair. */
  prefix?: (p: Pair, test: TestSet) => Promise<string>;
  extraCost?: number;
}
export interface ExternalSource { type: "external"; producer: string }

export interface RowDef {
  id: string;
  label: string;
  group: Group;
  config: string;
  models: string[];
  source: SharedSource | ExternalSource;
  comparisonOnly?: boolean;
  headline?: boolean;
  provenance?: string;
  pendingNote?: string;
}

const A = "Protocol A (product verdict prompt, free text, label regex, max_tokens 16000, no retry on bad answers, no fallback)";
const Bp = "Protocol B (criteria-first prompt with verbatim evidence, verdict regex, max_tokens 16000)";
const PR3 = "Answers from the PR #3 run (2026-12-02 11:43 CET), which used exactly protocol B (prompt identity checked by eval/bench/bench.test.ts). Re-run: delete the answer file and run npm run bench -- --only <id>.";
const ENGINE = "Measured through the product code path (eval/trec/run.ts calling engine/llm chatJSON: json_schema output, one retry on invalid JSON, engine fallback chain), 2026-12-02.";
const T = "temperature 0";
const CLOSED = "provider default sampling (temperature not accepted by the model), default reasoning";

// Few-shot: the 3 most similar labelled TREC 2021 cases (Qwen3-Embedding-8B), the block the product uses (engine/fewshot.ts).
async function fewShotPrefix(p: Pair, test: TestSet): Promise<string> {
  const { selectExamples, formatExamples, parseStudy } = await import("./fewshot-deps");
  const t = parseStudy(test.trials.get(p.nctId)! as never);
  const r = await selectExamples(test.patients.get(p.patientId)!, [t], 3);
  const ex = r.byTrial.get(p.nctId) ?? [];
  return ex.length ? `SIMILAR LABELLED CASES (TREC CT 2021 expert judgments, use them to calibrate how strict to be; they are different patients):\n${formatExamples(ex)}\n\n` : "";
}

const open = (id: string, label: string, model: string, thinking = true, extra: Partial<RowDef> = {}): RowDef => ({
  id, label, group: "open", models: [model],
  config: `${A}; ${T}; reasoning ${thinking ? "on (model default)" : "off (enable_thinking=false)"}`,
  source: { type: "shared", protocol: "verdict", model, ...(thinking ? {} : { thinking: false }) }, ...extra,
});
const closed = (id: string, label: string, model: string): RowDef => ({
  id, label, group: "closed", comparisonOnly: true, models: [model], config: `${A}; ${CLOSED}`, source: { type: "shared", protocol: "verdict", model },
});
const cf = (id: string, label: string, model: string, thinking = true, provenance?: string): RowDef => ({
  id, label, group: "criteria-first", models: [model], config: `${Bp}; ${T}; reasoning ${thinking ? "on" : "off"}`,
  source: { type: "shared", protocol: "criteria", model, ...(thinking ? {} : { thinking: false }) }, ...(provenance ? { provenance } : {}),
});

export const ROWS: RowDef[] = [
  // ---- no model ----
  { id: "bm25", label: "BM25 keyword match (no AI)", group: "no-model", config: "Okapi BM25 patient note vs trial text, two thresholds tuned on TREC 2021 only", models: [], source: { type: "external", producer: "eval/trec/run.ts --only bm25" } },

  // ---- open models, protocol A ----
  open("super-120b-nothink", "Nemotron 3 Super 120B, thinking off (demo verdict model)", "nvidia/nemotron-3-super-120b-a12b", false, { headline: true }),
  open("super-120b", "Nemotron 3 Super 120B, thinking on", "nvidia/nemotron-3-super-120b-a12b"),
  { ...open("super-120b-nothink-fewshot", "Nemotron 3 Super 120B, thinking off + 3 TREC 2021 examples", "nvidia/nemotron-3-super-120b-a12b", false), models: ["nvidia/nemotron-3-super-120b-a12b", "Qwen/Qwen3-Embedding-8B"], config: `${A}; ${T}; reasoning off; the 3 most similar labelled TREC 2021 cases prepended (Qwen3-Embedding-8B retrieval, no training)`, source: { type: "shared", protocol: "verdict", model: "nvidia/nemotron-3-super-120b-a12b", thinking: false, prefix: fewShotPrefix, extraCost: 0.00002 } },
  open("super-vl", "Nemotron 3.5 Super VL, thinking on", "nvidia/Nemotron-3.5-Super-VL"),
  open("super-vl-nothink", "Nemotron 3.5 Super VL, thinking off", "nvidia/Nemotron-3.5-Super-VL", false),
  open("ultra", "Nemotron 3 Ultra 550B", "nvidia/Nemotron-3-Ultra-550b-a55b"),
  open("nano", "Nemotron 3 Nano 30B", "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B"),
  open("lightning", "Nemotron 3.5 Lightning", "nvidia/Nemotron-3_5-Lightning"),
  open("lightning-nothink", "Nemotron 3.5 Lightning, thinking off", "nvidia/Nemotron-3_5-Lightning", false),
  open("deepseek-v4.1-flash", "DeepSeek V4.1 Flash", "deepseek-ai/DeepSeek-V4.1-Flash-1017"),
  open("gpt-oss-120b", "gpt-oss-120b", "openai/gpt-oss-120b"),
  open("qwen3.8-27b", "Qwen3.8 27B", "Qwen/Qwen3.8-27B"),

  // ---- closed models, protocol A, comparison only ----
  closed("claude-opus-5-5", "Claude Opus 5.5", "claude-opus-5-5"),
  closed("claude-sonnet-5-5", "Claude Sonnet 5.5", "claude-sonnet-5-5"),
  closed("gpt-6.2-sol", "GPT-6.2 Sol", "gpt-6.2-sol"),
  closed("gpt-6.2-sol-healthcare", "GPT-6.2 Sol Healthcare", "gpt-6.2-sol-healthcare"),

  // ---- systems: what the product runs, through its own code path ----
  { id: "pipe-super-nothink", label: "Product verdict path as shipped: Super 120B, thinking off", group: "system", models: ["nvidia/nemotron-3-super-120b-a12b"], config: `Product verdict prompt, product code path. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config super-nothink" } },
  { id: "pipe-hybrid", label: "Product hybrid mode: direct verdict + criterion breakdown for display", group: "system", models: ["nvidia/nemotron-3-super-120b-a12b"], config: "MATCHLAB_VERDICT_MODE=hybrid: verdict from the direct call, Super 120B no-think criterion breakdown for display; disagreement shown as unclear", source: { type: "external", producer: "core builder (fm/hh-scaffold)" }, pendingNote: "Waiting for the builder's 300-pair hybrid measurement." },
  { id: "pipe-cascade-demo", label: "Per-criterion pipeline (earlier demo): embedding + Lightning no-think + Super criterion check", group: "system", models: ["Qwen/Qwen3-Embedding-8B", "nvidia/Nemotron-3_5-Lightning", "nvidia/nemotron-3-super-120b-a12b"], config: `Rule-based verdict from per-criterion statuses. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config cascade-demo" } },
  { id: "pipe-cascade-vl", label: "Calibrated per-criterion pipeline with Super VL as criterion check", group: "system", models: ["Qwen/Qwen3-Embedding-8B", "nvidia/Nemotron-3.5-Super-VL"], config: `Gate and thresholds calibrated on TREC 2021. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config cascade-vl" } },
  { id: "system-full", label: "Full system: orchestrator + triage specialist + eligibility judge", group: "system", models: [], config: "engine/orchestrator per-stage runners on all 300 pairs", source: { type: "external", producer: "fm/hh-orchestrator per-stage runners" }, pendingNote: "Waiting for the orchestrator per-stage runners." },

  // ---- specialists alone (fine-tuned) ----
  { id: "triage-8b", label: "Triage specialist (Qwen3-8B LoRA) alone", group: "specialist", config: "Specialist A alone on all 300 pairs, its triage label mapped to the 3 classes", models: ["Qwen3-8B LoRA"], source: { type: "external", producer: "hh-specialist runner (MATCHLAB_TRIAGE_URL)" }, pendingNote: "Waiting for the live triage endpoint." },
  { id: "judge-32b", label: "Eligibility judge (Qwen3-32B LoRA) alone", group: "specialist", config: "Specialist B alone on all 300 pairs", models: ["Qwen3-32B LoRA"], source: { type: "external", producer: "Ansor (PR comment)" }, pendingNote: "Waiting for the judge results." },

  // ---- protocol B: criteria-first prompt (prompt ablation, evidence faithfulness) ----
  cf("cf-super-120b-nothink", "Super 120B, thinking off", "nvidia/nemotron-3-super-120b-a12b", false),
  cf("cf-super-120b", "Super 120B, thinking on", "nvidia/nemotron-3-super-120b-a12b", true, PR3),
  cf("cf-super-vl", "Super VL, thinking on", "nvidia/Nemotron-3.5-Super-VL"),
  cf("cf-super-vl-pr3", "Super VL, thinking on (independent PR #3 run)", "nvidia/Nemotron-3.5-Super-VL", true, PR3),
  cf("cf-super-vl-nothink", "Super VL, thinking off", "nvidia/Nemotron-3.5-Super-VL", false),
  cf("cf-ultra", "Ultra 550B", "nvidia/Nemotron-3-Ultra-550b-a55b", true, PR3),
  cf("cf-nano", "Nano 30B", "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B", true, PR3),
  cf("cf-lightning", "Lightning", "nvidia/Nemotron-3_5-Lightning", true, PR3),
  cf("cf-lightning-nothink", "Lightning, thinking off", "nvidia/Nemotron-3_5-Lightning", false, PR3),
  cf("cf-gpt-oss-120b", "gpt-oss-120b", "openai/gpt-oss-120b", true, PR3),
  cf("cf-qwen3.8-27b", "Qwen3.8 27B", "Qwen/Qwen3.8-27B", true, PR3),

  // ---- legacy: protocol A prompt but with the engine's json_schema + retry + fallback (constrained-decoding ablation) ----
  { id: "legacy-direct-super-120b", label: "Super 120B thinking on, verdict prompt via engine (json_schema)", group: "legacy", models: ["nvidia/nemotron-3-super-120b-a12b"], config: `Same prompt as protocol A, json_schema constrained output, max_tokens 10000. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts" } },
  { id: "legacy-direct-super-vl", label: "Super VL thinking on, verdict prompt via engine (json_schema)", group: "legacy", models: ["nvidia/Nemotron-3.5-Super-VL"], config: `Same prompt as protocol A, json_schema constrained output, max_tokens 10000. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts" } },
  { id: "legacy-direct-ultra", label: "Ultra thinking on, verdict prompt via engine (json_schema)", group: "legacy", models: ["nvidia/Nemotron-3-Ultra-550b-a55b"], config: `Same prompt as protocol A, json_schema constrained output, max_tokens 10000. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts" } },
];

export const REFERENCE_ROW = "super-120b-nothink";

/** Main comparisons [a, b, why]. */
export const COMPARISONS: [string, string, string][] = [
  ["super-120b-nothink", "claude-opus-5-5", "demo model vs Claude Opus 5.5"],
  ["super-120b-nothink", "claude-sonnet-5-5", "demo model vs Claude Sonnet 5.5"],
  ["super-120b-nothink", "gpt-6.2-sol", "demo model vs GPT-6.2 Sol"],
  ["super-120b-nothink", "gpt-6.2-sol-healthcare", "demo model vs GPT-6.2 Sol Healthcare"],
  ["super-120b-nothink", "bm25", "AI vs keyword search"],
  ["super-120b-nothink", "super-vl", "demo model vs Super VL"],
  ["super-120b-nothink", "ultra", "demo model vs the largest Nemotron"],
  ["super-120b-nothink", "deepseek-v4.1-flash", "demo model vs the strongest other open model"],
  ["super-120b-nothink", "pipe-cascade-demo", "one verdict call vs the per-criterion pipeline"],
  ["pipe-super-nothink", "super-120b-nothink", "product code path vs the shared protocol (same model and prompt)"],
  ["system-full", "super-120b-nothink", "full system vs one Super call"],
];

/** Ablations: what each piece brings. `with` and `without` differ in exactly the named piece. */
export const ABLATIONS: { piece: string; with: string; without: string; note: string }[] = [
  { piece: "Reasoning off (Super 120B)", with: "super-120b-nothink", without: "super-120b", note: "Same prompt and model; thinking off vs on." },
  { piece: "Reasoning off (Super VL)", with: "super-vl-nothink", without: "super-vl", note: "Same prompt and model; thinking off vs on." },
  { piece: "3 TREC 2021 examples in the prompt", with: "super-120b-nothink-fewshot", without: "super-120b-nothink", note: "Same prompt plus 3 retrieved labelled 2021 cases." },
  { piece: "Verdict prompt vs criteria-first prompt (Super 120B, thinking off)", with: "super-120b-nothink", without: "cf-super-120b-nothink", note: "Same model and settings; protocol A vs protocol B." },
  { piece: "Verdict prompt vs criteria-first prompt (Ultra)", with: "ultra", without: "cf-ultra", note: "Explains the 63.4 vs 67.6 Ultra gap between the earlier eval and PR #3." },
  { piece: "Per-criterion check + rules vs one verdict call", with: "super-120b-nothink", without: "pipe-cascade-demo", note: "Earlier demo pipeline vs direct verdict." },
  { piece: "Free text vs json_schema constrained output (Ultra)", with: "ultra", without: "legacy-direct-ultra", note: "Same prompt; the earlier eval's engine path (json_schema, max_tokens 10000) vs protocol A." },
  { piece: "Triage specialist + judge in front", with: "system-full", without: "super-120b-nothink", note: "Pending the orchestrator runners." },
];
