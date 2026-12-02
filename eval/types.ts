export interface ModelResult {
  model: string;
  accuracy: number;
  meanLatencyMs: number;
  p95LatencyMs: number;
  meanTokens: number;
  costPerRequestUsd: number;
  errors: number;
  n: number;
}
export interface EvalReport {
  timestamp: string;
  dataset: string;
  task: string;
  rows: number;
  runs: number;
  stub: boolean;
  results: ModelResult[];
}
