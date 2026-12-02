export type Provider = "nebius" | "openai" | "anthropic" | "none";
export type Role = "generation" | "extraction" | "classification" | "embeddings" | "agent" | "baseline";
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
  /** Used when this model errors or times out twice. */
  fallback?: string;
}

// TODO: verify every id and price against the Token Factory catalog (https://tokenfactory.nebius.com/).
export const SCREEN_MODEL = "nvidia/Nemotron-3_5-Lightning";
export const CRITERIA_MODEL = "openai/gpt-oss-120b";
export const SCREEN_FALLBACK = "Qwen/Qwen3-30B-A3B-Instruct-2507";
export const CRITERIA_FALLBACK = "nvidia/nemotron-3-super-120b-a12b";
export const EMBED_MODEL = "Qwen/Qwen3-Embedding-8B";
export const CLAUDE_MODEL = "claude-sonnet-5-5";

export const MODELS: ModelInfo[] = [
  { id: SCREEN_MODEL, label: "NVIDIA Nemotron 3.5 Lightning", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.05, outputPer1M: 0.2, priceIsPlaceholder: true, fallback: SCREEN_FALLBACK, notes: "Stage 1: cheap likely/unlikely screening of every candidate trial. NVIDIA Nemotron bounty." },
  { id: CRITERIA_MODEL, label: "OpenAI gpt-oss-120b", provider: "nebius", open: true, role: ["extraction", "agent"], modality: "text", inputPer1M: 0.15, outputPer1M: 0.6, priceIsPlaceholder: true, fallback: CRITERIA_FALLBACK, notes: "Stage 2: per-criterion reasoning (met / violated / unknown) on surviving trials. Open weights, served on Token Factory." },
  { id: EMBED_MODEL, label: "Qwen3 Embedding 8B", provider: "nebius", open: true, role: ["embeddings"], modality: "text", inputPer1M: 0.01, outputPer1M: 0, priceIsPlaceholder: true, notes: "Stage 0: embeds patient and trial summaries, top-k candidate retrieval." },
  { id: SCREEN_FALLBACK, label: "Qwen3 30B A3B Instruct 2507", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.1, outputPer1M: 0.3, priceIsPlaceholder: true, notes: "Fallback for the screening model." },
  { id: CRITERIA_FALLBACK, label: "NVIDIA Nemotron 3 Super 120B A12B", provider: "nebius", open: true, role: ["extraction", "agent"], modality: "text", inputPer1M: 0.2, outputPer1M: 0.8, priceIsPlaceholder: true, notes: "Fallback for the criterion-check model. NVIDIA Nemotron bounty." },
  { id: CLAUDE_MODEL, label: "Claude Sonnet 5.5 (closed baseline)", provider: "anthropic", open: false, role: ["baseline"], modality: "text", inputPer1M: 3, outputPer1M: 15, priceIsPlaceholder: true, notes: "Closed model, eval baseline only; skipped when ANTHROPIC_API_KEY is unset." },
  { id: "none", label: "No model (rule-based)", provider: "none", open: false, role: ["baseline"], modality: "text", inputPer1M: 0, outputPer1M: 0, priceIsPlaceholder: false, notes: "Rule-based function, zero cost." },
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
