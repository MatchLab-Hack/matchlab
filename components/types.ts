export type Status = "met" | "violated" | "unknown";
export interface Crit { type: "inclusion" | "exclusion"; text: string; status: Status; reason: string; evidence: string; question: string }
export interface TrialRes {
  nctId: string; title: string; conditions: string[];
  screen: { verdict: "likely" | "unlikely"; reason: string };
  criteria: Crit[]; label: 0 | 1 | 2; score: number; redFlags: Crit[];
}
export interface MatchRes {
  results: TrialRes[];
  stats: { candidates: number; survivors: number; costUsd: number; stage1CostUsd: number; stage2CostUsd: number; latencyMs: number; inputTokens: number; outputTokens: number; errors: number };
  stub: boolean; patient: string; redactions: number; source: string;
  models: { screen: string; criteria: string };
  error?: string;
}
export const LABEL_NAME = ["Not relevant", "Excluded", "Eligible"] as const;
