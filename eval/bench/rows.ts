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
  /** Provider-specific request fields of this variant (sent as-is). */
  extra?: Record<string, unknown>;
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
  { ...closed("claude-opus-5-5-high", "Claude Opus 5.5, effort high", "claude-opus-5-5"), config: `${A}; ${CLOSED}; output_config.effort = high (more thinking than the default medium; Opus 5.5 cannot turn thinking off)`, source: { type: "shared", protocol: "verdict", model: "claude-opus-5-5", extra: { output_config: { effort: "high" } } } },
  { ...closed("claude-sonnet-5-5-nothink", "Claude Sonnet 5.5, thinking off", "claude-sonnet-5-5"), config: `${A}; ${CLOSED}; thinking off (thinking.type = between_tools, the Sonnet 5.5 way to disable it)`, source: { type: "shared", protocol: "verdict", model: "claude-sonnet-5-5", extra: { thinking: { type: "between_tools" } } } },
  closed("gpt-6.2-sol", "GPT-6.2 Sol", "gpt-6.2-sol"),
  closed("gpt-6.2-sol-healthcare", "GPT-6.2 Sol Healthcare", "gpt-6.2-sol-healthcare"),

  // ---- systems: what the product runs, through its own code path ----
  { id: "pipe-super-nothink", label: "Product verdict path as shipped: Super 120B, thinking off", group: "system", models: ["nvidia/nemotron-3-super-120b-a12b"], config: `Product verdict prompt, product code path. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config super-nothink" } },
  { id: "pipe-hybrid", label: "Product hybrid check: direct verdict + criterion breakdown", group: "system", models: ["nvidia/nemotron-3-super-120b-a12b"], config: "engine/orchestrator runPairOrchestrated config 'nemotron' (fm/hh-orchestrator 5257da0) = deepCheckTrial, the product's Nemotron check: Super 120B direct verdict plus the Super 120B no-think criterion breakdown (MATCHLAB_VERDICT_MODE=hybrid). Cost and latency include the breakdown.", source: { type: "external", producer: "eval/bench orchestrator runner" } },
  { id: "pipe-cascade-demo", label: "Per-criterion pipeline (earlier demo): embedding + Lightning no-think + Super criterion check", group: "system", models: ["Qwen/Qwen3-Embedding-8B", "nvidia/Nemotron-3_5-Lightning", "nvidia/nemotron-3-super-120b-a12b"], config: `Rule-based verdict from per-criterion statuses. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config cascade-demo" } },
  { id: "pipe-cascade-vl", label: "Calibrated per-criterion pipeline with Super VL as criterion check", group: "system", models: ["Qwen/Qwen3-Embedding-8B", "nvidia/Nemotron-3.5-Super-VL"], config: `Gate and thresholds calibrated on TREC 2021. ${ENGINE}`, source: { type: "external", producer: "eval/trec/run.ts config cascade-vl" } },
  { id: "system-full", label: "Full agent system: triage specialist -> judge -> Nemotron check", group: "system", models: ["Qwen3-8B LoRA (triage)", "nvidia/Nemotron-3_5-Lightning (judge stand-in)", "nvidia/nemotron-3-super-120b-a12b"], config: "engine/orchestrator runPairOrchestrated config 'orchestrated' (fm/hh-orchestrator 5257da0), exactly the live agent-mode logic: fine-tuned triage A (live on Modal) gates, the judge decides, the product's Nemotron check (hybrid) runs on kept pairs, combine() merges. Judge B was not live yet, so the orchestrator's stand-in (Nemotron Lightning) played the judge.", source: { type: "external", producer: "eval/bench orchestrator runner" } },

  // ---- specialists alone (fine-tuned) ----
  { id: "ensemble-vote-3", label: "Voting ensemble: Super 120B no-think + Nano 30B + Super VL no-think (selected on 2021)", group: "system", config: "Plurality vote of three protocol-A leaderboard rows run in parallel (their stored answers, no new calls); invalid answer abstains; ties go to the member ranked higher on 2021. Members and rule frozen on TREC 2021 calibration (eval/ensemble/rule.json, commit c37a5c6) before 2022 was scored (7d9f063). Caveat: the candidate pool was fixed by speed and cost, which were known from the test-set runs. Cost = sum of members, latency = max of members.", models: ["nvidia/nemotron-3-super-120b-a12b", "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B", "nvidia/Nemotron-3.5-Super-VL"], source: { type: "external", producer: "eval/ensemble/ensemble.ts score (PR #12)" } },
  { id: "triage-8b-v2", label: "Triage specialist v2 alone (Qwen3-8B, fine-tuned on Token Factory, selected on 2021)", group: "specialist", config: "Specialist A v2 alone: same prompt and serving as v1 (one call per pair, temperature 0, verdict from label-token log-probabilities, vLLM on one Modal L40S); LoRA on Token Factory with lr 2e-5, 1 epoch on 3,540 TREC 2021 judgments, chosen over v1 on held-out 2021 data, not on the test set. Cost = GPU time / pairs, training excluded.", models: ["Qwen/Qwen3-8B + MatchLab LoRA v2"], source: { type: "external", producer: "hh-specialist eval_specialist.py (matchlab-specialist-v2)" } },
  { id: "triage-8b", label: "Triage specialist v1 alone (Qwen3-8B, fine-tuned on Token Factory)", group: "specialist", config: "Specialist A alone: its own specialist prompt (specialist_format.py), one call per pair, temperature 0, verdict from label-token log-probabilities; LoRA job ftjob-078be26b (1 epoch on 3,540 TREC 2021 judgments), served with vLLM on one Modal L40S. Cost = GPU time / pairs.", models: ["Qwen/Qwen3-8B + MatchLab LoRA"], source: { type: "external", producer: "hh-specialist eval_specialist.py" } },
  { id: "triage-8b-base", label: "Qwen3-8B untuned, same specialist prompt", group: "specialist", config: "Same prompt, serving and parser as the triage specialist, base weights (no fine-tune): the control for what the fine-tune adds.", models: ["Qwen/Qwen3-8B"], source: { type: "external", producer: "hh-specialist eval_specialist.py" } },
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

/**
 * Disclosure: every configuration run on the 2022 test set per model, which one the comparisons use, and how it was chosen.
 * Selection rule: a model's configuration is chosen on TREC 2021 (calibration) where we ran it there, never on the test set.
 */
export const CONFIGS_TRIED: { model: string; test: string[]; calibration: string[]; used: string; how: string }[] = [
  { model: "Nemotron 3 Super 120B", test: ["super-120b", "super-120b-nothink", "super-120b-nothink-fewshot", "pipe-super-nothink (product code path)", "cf-super-120b, cf-super-120b-nothink (protocol B)"], calibration: ["super-120b .597", "super-120b-nothink .650"], used: "super-120b-nothink (demo config)", how: "Thinking off also wins on 2021 (+.053, not significant). Few-shot cannot be checked on 2021 (its examples are 2021 cases). The demo runs this config; it was not the overall 2021 winner (see Super VL)." },
  { model: "Nemotron 3.5 Super VL", test: ["super-vl", "super-vl-nothink", "cf-super-vl, cf-super-vl-nothink (protocol B)"], calibration: ["super-vl .680", "super-vl-nothink .580"], used: "super-vl (2021 winner among all Nemotron configs)", how: "Chosen on 2021. On 2022 it scores .691; vs Claude Opus 5.5 -.038 (not significant), so the on-par claim also holds for the calibration-selected config." },
  { model: "Claude Opus 5.5", test: ["claude-opus-5-5 (default effort medium)", "claude-opus-5-5-high (effort high)"], calibration: [], used: "claude-opus-5-5", how: "Best of the two on the test set (.728 vs .716): the most favourable choice for the closed model." },
  { model: "Claude Sonnet 5.5", test: ["claude-sonnet-5-5 (adaptive thinking)", "claude-sonnet-5-5-nothink"], calibration: [], used: "claude-sonnet-5-5", how: "Best of the two on the test set (.701 vs .688): favourable to the closed model." },
  { model: "GPT-6.2 Sol / Sol Healthcare", test: ["gpt-6.2-sol", "gpt-6.2-sol-healthcare"], calibration: [], used: "both shown", how: "One configuration each (provider default reasoning)." },
  { model: "Voting ensemble (open Nemotron rows)", test: ["ensemble-vote-3 (scored once)"], calibration: ["9 plurality ensembles of 3 or 5 from a 5-model pool; winner .640 on 2021"], used: "ensemble-vote-3", how: "Members and rule frozen on 2021 (commit c37a5c6) before one 2022 scoring (7d9f063). On 2021 the winning ensemble (.640) did not beat its best single member, and the pool was limited by speed and cost known from test runs; on 2022 it is +.017 over the demo config, not significant." },
  { model: "Triage specialist (Qwen3-8B LoRA)", test: ["triage-8b (v1)", "triage-8b-v2", "triage-8b-base (untuned)"], calibration: ["v2 .704", "v1 .599 (held-out TREC 2021, measured by the specialist lane)"], used: "triage-8b-v2", how: "Selected on 2021, not on the test set. v1 (.588) stays listed as superseded." },
  { model: "Nemotron 3.5 Lightning", test: ["lightning", "lightning-nothink"], calibration: [], used: "both shown", how: "Both rows on the leaderboard." },
  { model: "Other open models", test: ["ultra", "nano", "deepseek-v4.1-flash", "gpt-oss-120b", "qwen3.8-27b"], calibration: [], used: "one config each", how: "Model default reasoning, one run each." },
];

/** Main comparisons [a, b, why]. */
export const COMPARISONS: [string, string, string][] = [
  ["super-120b-nothink", "claude-opus-5-5", "demo model vs Claude Opus 5.5"],
  ["super-120b-nothink", "claude-sonnet-5-5", "demo model vs Claude Sonnet 5.5"],
  ["super-vl", "claude-opus-5-5", "2021-selected Nemotron config vs Claude Opus 5.5"],
  ["super-vl", "gpt-6.2-sol", "2021-selected Nemotron config vs GPT-6.2 Sol"],
  ["super-120b-nothink", "gpt-6.2-sol", "demo model vs GPT-6.2 Sol"],
  ["super-120b-nothink", "gpt-6.2-sol-healthcare", "demo model vs GPT-6.2 Sol Healthcare"],
  ["super-120b-nothink", "bm25", "AI vs keyword search"],
  ["super-120b-nothink", "super-vl", "demo model vs Super VL"],
  ["super-120b-nothink", "ultra", "demo model vs the largest Nemotron"],
  ["super-120b-nothink", "deepseek-v4.1-flash", "demo model vs the strongest other open model"],
  ["super-120b-nothink", "pipe-cascade-demo", "one verdict call vs the per-criterion pipeline"],
  ["pipe-super-nothink", "super-120b-nothink", "product code path vs the shared protocol (same model and prompt)"],
  ["system-full", "super-120b-nothink", "full agent system vs one Super call"],
  ["pipe-hybrid", "super-120b-nothink", "hybrid check vs one Super call"],
  ["super-120b-nothink", "triage-8b-v2", "demo model vs the fine-tuned 8B specialist (v2)"],
  ["ensemble-vote-3", "super-120b-nothink", "2021-selected voting ensemble vs demo config"],
  ["ensemble-vote-3", "claude-opus-5-5", "2021-selected voting ensemble vs Claude Opus 5.5"],
  ["triage-8b-v2", "triage-8b-base", "fine-tuned 8B specialist v2 vs untuned Qwen3-8B"],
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
  { piece: "Fine-tuning the 8B triage specialist (v2)", with: "triage-8b-v2", without: "triage-8b-base", note: "Same prompt and serving; LoRA v2 weights (chosen on 2021) vs base Qwen3-8B." },
  { piece: "Fine-tuning the 8B triage specialist (v1, superseded)", with: "triage-8b", without: "triage-8b-base", note: "First LoRA run; v2 replaced it after a 2021 held-out check." },
  { piece: "Criterion breakdown next to the verdict (hybrid)", with: "pipe-hybrid", without: "super-120b-nothink", note: "The product's Nemotron check vs the bare verdict call." },
  { piece: "Specialist triage + judge in front of the Nemotron check", with: "system-full", without: "pipe-hybrid", note: "Full agent system vs the product's Nemotron check alone, same code path." },
];
