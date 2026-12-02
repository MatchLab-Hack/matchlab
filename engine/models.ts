export type Provider = "nebius" | "openai" | "anthropic" | "none";
export type Role = "generation" | "extraction" | "classification" | "embeddings" | "agent" | "baseline" | "comparison";
export type Modality = "text" | "vision";

export interface ModelInfo {
  id: string;
  label: string;
  provider: Provider;
  open: boolean; // open weights
  role: Role[];
  modality: Modality;
  /** USD per 1M tokens. TODO: placeholder values until the Token Factory catalog report lands. */
  inputPer1M: number;
  outputPer1M: number;
  priceIsPlaceholder: boolean;
  notes?: string;
  /** Tried in order when this model errors or times out twice. */
  fallbacks?: string[];
}

// TODO: verify every id and price against the Token Factory catalog (https://tokenfactory.nebius.com/).
// Demo path (Nemotron central): retrieval Qwen3-Embedding-8B, pre-filter Nemotron 3.5 Lightning, criterion check Nemotron 3 Super 120B.
export const EMBED_MODEL = "Qwen/Qwen3-Embedding-8B";
export const SCREEN_MODEL = "nvidia/Nemotron-3_5-Lightning";
/** Core reasoning model: criterion check, decomposition voting pipeline (engine/supervl.ts) and agent. */
export const SUPER_VL_MODEL = "nvidia/Nemotron-3.5-Super-VL";
export const SUPER_TEXT_MODEL = "nvidia/nemotron-3-super-120b-a12b";
export const CRITERIA_MODEL = SUPER_VL_MODEL;
export const SCREEN_FALLBACK = "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B";
export const CRITERIA_FALLBACK = SUPER_TEXT_MODEL;
export const CRITERIA_FALLBACK_2 = "nvidia/Nemotron-3-Ultra-550b-a55b";
export const GPT_OSS_MODEL = "openai/gpt-oss-120b";
export const CLAUDE_MODEL = "claude-sonnet-5-5";

export const MODELS: ModelInfo[] = [
  { id: EMBED_MODEL, label: "Qwen3 Embedding 8B", provider: "nebius", open: true, role: ["embeddings"], modality: "text", inputPer1M: 0.01, outputPer1M: 0, priceIsPlaceholder: true, notes: "Stage 0 retrieval: embeds the patient note and trial summaries, ranks candidate trials." },
  { id: SCREEN_MODEL, label: "NVIDIA Nemotron 3.5 Lightning", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.06, outputPer1M: 0.24, priceIsPlaceholder: false, fallbacks: [SCREEN_FALLBACK], notes: "Stage 1 pre-filter: likely / unlikely per candidate trial (cheap, parallel)." },
  { id: SUPER_VL_MODEL, label: "NVIDIA Nemotron 3.5 Super VL", provider: "nebius", open: true, role: ["extraction", "agent"], modality: "vision", inputPer1M: 0.3, outputPer1M: 0.9, priceIsPlaceholder: false, fallbacks: [SUPER_TEXT_MODEL, CRITERIA_FALLBACK_2], notes: "Core reasoning model: per-criterion check with verbatim evidence, deterministic verdict, retrieval few-shot from TREC CT 2021 and self-consistency voting (engine/supervl.ts). Hosted in Token Factory region us-north1. Price from the Token Factory catalog, 2026-12-02." },
  { id: SUPER_TEXT_MODEL, label: "NVIDIA Nemotron 3 Super 120B A12B (text)", provider: "nebius", open: true, role: ["extraction", "comparison"], modality: "text", inputPer1M: 0.3, outputPer1M: 0.9, priceIsPlaceholder: false, fallbacks: [CRITERIA_FALLBACK_2, "openai/gpt-oss-120b"], notes: "Previous criterion checker; now first fallback for Super VL and an eval comparison. Price from the Token Factory catalog, 2026-12-02." },
  { id: SCREEN_FALLBACK, label: "NVIDIA Nemotron 3 Nano 30B A3B", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.06, outputPer1M: 0.24, priceIsPlaceholder: true, notes: "Fallback for the pre-filter." },
  { id: CRITERIA_FALLBACK_2, label: "NVIDIA Nemotron 3 Ultra 550B A55B", provider: "nebius", open: true, role: ["extraction"], modality: "text", inputPer1M: 1, outputPer1M: 3, priceIsPlaceholder: false, notes: "Second fallback for the criterion check. Price from the Token Factory catalog, 2026-12-02." },
  { id: GPT_OSS_MODEL, label: "OpenAI gpt-oss-120b", provider: "nebius", open: true, role: ["comparison"], modality: "text", inputPer1M: 0.15, outputPer1M: 0.6, priceIsPlaceholder: true, notes: "Eval comparison only, plus last-resort fallback for the criterion check." },
  { id: CLAUDE_MODEL, label: "Claude Sonnet 5.5 (closed)", provider: "anthropic", open: false, role: ["comparison"], modality: "text", inputPer1M: 3, outputPer1M: 15, priceIsPlaceholder: true, notes: "Closed model, eval comparison only; skipped when ANTHROPIC_API_KEY is unset." },
  { id: "none", label: "No model (keyword baseline)", provider: "none", open: false, role: ["baseline"], modality: "text", inputPer1M: 0, outputPer1M: 0, priceIsPlaceholder: false, notes: "Rule-based function, zero cost." },
];

export function getModel(id: string): ModelInfo | undefined {
  return MODELS.find((m) => m.id === id);
}

export interface Usage {
  inputTokens: number;
  outputTokens: number;
}

export function costUsd(model: ModelInfo | undefined, usage: Usage): number {
  if (!model) return 0;
  return (usage.inputTokens * model.inputPer1M + usage.outputTokens * model.outputPer1M) / 1_000_000;
}
