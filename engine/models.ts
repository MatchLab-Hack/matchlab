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
export const SUPER_120B = "nvidia/nemotron-3-super-120b-a12b";
export const SUPER_VL = "nvidia/Nemotron-3.5-Super-VL";
/** Criterion-check model. Switch without code changes via env MATCHLAB_CRITERIA_MODEL (e.g. SUPER_VL). */
export const CRITERIA_MODEL = process.env.MATCHLAB_CRITERIA_MODEL || SUPER_120B;
/** Ask MatchLab agent model. Env MATCHLAB_ASK_MODEL, defaults to the criterion-check model. */
export const ASK_MODEL = process.env.MATCHLAB_ASK_MODEL || CRITERIA_MODEL;
export const SCREEN_FALLBACK = "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B";
export const CRITERIA_FALLBACK = "nvidia/Nemotron-3-Ultra-550b-a55b";
export const CRITERIA_FALLBACK_2 = "openai/gpt-oss-120b";
export const GPT_OSS_MODEL = "openai/gpt-oss-120b";
export const CLAUDE_MODEL = "claude-sonnet-5-5";

export const MODELS: ModelInfo[] = [
  { id: EMBED_MODEL, label: "Qwen3 Embedding 8B", provider: "nebius", open: true, role: ["embeddings"], modality: "text", inputPer1M: 0.01, outputPer1M: 0, priceIsPlaceholder: true, notes: "Stage 0 retrieval: embeds the patient note and trial summaries, ranks candidate trials." },
  { id: SCREEN_MODEL, label: "NVIDIA Nemotron 3.5 Lightning", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.05, outputPer1M: 0.2, priceIsPlaceholder: true, fallbacks: [SCREEN_FALLBACK], notes: "Stage 1 pre-filter: likely / unlikely per candidate trial (cheap, parallel)." },
  { id: SUPER_VL, label: "NVIDIA Nemotron 3.5 Super VL", provider: "nebius", open: true, role: ["extraction", "agent"], modality: "vision", inputPer1M: 0.2, outputPer1M: 0.8, priceIsPlaceholder: true, fallbacks: [SUPER_120B, CRITERIA_FALLBACK, CRITERIA_FALLBACK_2], notes: "Hero model candidate: criterion check, Ask agent and document intake (vision)." },
  { id: SUPER_120B, label: "NVIDIA Nemotron 3 Super 120B A12B", provider: "nebius", open: true, role: ["extraction", "agent"], modality: "text", inputPer1M: 0.2, outputPer1M: 0.8, priceIsPlaceholder: true, fallbacks: [CRITERIA_FALLBACK, CRITERIA_FALLBACK_2], notes: "Stage 2 criterion check (met / violated / unclear with evidence) and agent planning." },
  { id: SCREEN_FALLBACK, label: "NVIDIA Nemotron 3 Nano 30B A3B", provider: "nebius", open: true, role: ["classification"], modality: "text", inputPer1M: 0.06, outputPer1M: 0.24, priceIsPlaceholder: true, notes: "Fallback for the pre-filter." },
  { id: CRITERIA_FALLBACK, label: "NVIDIA Nemotron 3 Ultra 550B A55B", provider: "nebius", open: true, role: ["extraction"], modality: "text", inputPer1M: 0.6, outputPer1M: 1.8, priceIsPlaceholder: true, notes: "Fallback for the criterion check." },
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
