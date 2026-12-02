export type Provider = "nebius" | "openai" | "none";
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
}

// TODO: verify every id and price against the Token Factory catalog (https://tokenfactory.nebius.com/).
export const MODELS: ModelInfo[] = [
  { id: "meta-llama/Llama-3.3-70B-Instruct", label: "Llama 3.3 70B Instruct", provider: "nebius", open: true, role: ["generation", "extraction", "agent"], modality: "text", inputPer1M: 0.13, outputPer1M: 0.4, priceIsPlaceholder: true },
  { id: "meta-llama/Llama-3.1-8B-Instruct", label: "Llama 3.1 8B Instruct", provider: "nebius", open: true, role: ["classification", "extraction"], modality: "text", inputPer1M: 0.02, outputPer1M: 0.06, priceIsPlaceholder: true, notes: "small-model baseline" },
  { id: "Qwen/Qwen2.5-VL-72B-Instruct", label: "Qwen2.5-VL 72B Instruct", provider: "nebius", open: true, role: ["extraction"], modality: "vision", inputPer1M: 0.25, outputPer1M: 0.75, priceIsPlaceholder: true, notes: "lab-report photo/PDF reading" },
  { id: "nvidia/Llama-3_1-Nemotron-Ultra-253B-v1", label: "NVIDIA Nemotron Ultra 253B", provider: "nebius", open: true, role: ["generation", "agent"], modality: "text", inputPer1M: 0.6, outputPer1M: 1.8, priceIsPlaceholder: true, notes: "NVIDIA Nemotron bounty candidate" },
  { id: "BAAI/bge-multilingual-gemma2", label: "BGE Multilingual Gemma2", provider: "nebius", open: true, role: ["embeddings"], modality: "text", inputPer1M: 0.01, outputPer1M: 0, priceIsPlaceholder: true },
  { id: "gpt-4o-mini", label: "GPT-4o mini (closed baseline)", provider: "openai", open: false, role: ["baseline", "generation", "extraction"], modality: "vision", inputPer1M: 0.15, outputPer1M: 0.6, priceIsPlaceholder: true, notes: "closed model, disclosed as baseline only" },
  { id: "none", label: "No model (rule-based)", provider: "none", open: false, role: ["baseline"], modality: "text", inputPer1M: 0, outputPer1M: 0, priceIsPlaceholder: false, notes: "rule-based function, zero cost" },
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
