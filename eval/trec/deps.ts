// Single seam between the eval runner and the pipeline code. If the engine/ restructure moves these, fix only this file.
export { chatJSON, isStubMode } from "../../engine/llm";
export { embed, cosine } from "../../engine/embed";
export { selectExamples, formatExamples, fewShotPool, type Example } from "../../engine/fewshot";
export { costUsd, getModel, MODELS, SCREEN_MODEL, EMBED_MODEL, CLAUDE_MODEL, type ModelInfo, type Usage } from "../../engine/models";
export { criteriaSchema, screenSchema, CRITERIA_SYSTEM, SCREEN_SYSTEM, stubScreen, stubCriteria, MAX_CRITERIA } from "../../engine/cascade";
export { parseCriteria, parseStudy, tokens, trialToPrompt, type Trial } from "../../engine/trials";
export { pool } from "../../engine/pool";
import { CRITERIA_MODEL } from "../../engine/models";
export { GPT_OSS_MODEL } from "../../engine/models";
export const SUPER_MODEL = CRITERIA_MODEL; // nvidia/nemotron-3-super-120b-a12b

// Live Token Factory catalog prices (USD per 1M tokens, /v1/models?verbose=true on 2026-12-02), applied to this process only.
import { MODELS } from "../../engine/models";
export const TEACHER_ULTRA = "nvidia/Nemotron-3-Ultra-550b-a55b";
export const SUPER_VL = "nvidia/Nemotron-3.5-Super-VL";
export const TEACHER_DEEPSEEK = "deepseek-ai/DeepSeek-V4.1-Flash-1017";
const LIVE: Record<string, [number, number]> = {
  "nvidia/Nemotron-3_5-Lightning": [0.06, 0.24],
  "nvidia/nemotron-3-super-120b-a12b": [0.3, 0.9],
  "nvidia/Nemotron-3-Ultra-550b-a55b": [1.0, 3.0],
  "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": [0.06, 0.24],
  "openai/gpt-oss-120b": [0.15, 0.6],
  "Qwen/Qwen3-Embedding-8B": [0.01, 0],
  [TEACHER_DEEPSEEK]: [0.3, 1.2],
  [SUPER_VL]: [0.3, 0.9],
};
for (const [id, [i, o]] of Object.entries(LIVE)) {
  const m = MODELS.find((x) => x.id === id);
  if (m) { m.inputPer1M = i; m.outputPer1M = o; m.priceIsPlaceholder = false; }
  else MODELS.push({ id, label: id, provider: "nebius", open: true, role: ["comparison"], modality: "text", inputPer1M: i, outputPer1M: o, priceIsPlaceholder: false, notes: "Teacher T4 (eval only)." } as (typeof MODELS)[number]);
}
