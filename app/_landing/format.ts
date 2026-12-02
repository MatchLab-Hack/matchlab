// Client-safe types and formatting for the landing (no server imports here).

export type Ci = { value: number; lo: number; hi: number };
export type Metric = "macro-F1" | "accuracy";
export type ConfigStat = {
  id: string;
  label: string;
  kind: string;
  models: string[];
  /** The headline metric of the report (macro-F1 when present, else accuracy). */
  score: Ci;
  costPerPatientUsd: number;
  latencyP50Ms: number;
  ours: boolean;
};
export type LandingStats = {
  stub: boolean;
  test: string;
  pairs: number;
  patients: number;
  bootstrap?: string;
  metric: Metric;
  configs: ConfigStat[];
  headline: { big: string; text: string }[];
};

export function usd(x: number) {
  if (x === 0) return "$0";
  if (x < 0.01) return `$${x.toFixed(4)}`;
  return `$${x.toFixed(2)}`;
}

/** "Claude Opus 5.5 (upper bound): closed, comparison only" -> "Claude Opus 5.5". */
export function shortName(label: string) {
  return label.replace(/^Teacher [^:]+:\s*/, "").replace(/\s*\(.*?\)/g, "").replace(/:.*$/, "").replace(/ alone(,|$)/, "$1").replace(/^Nemotron Super(?! \d)/, "Nemotron Super 120B").trim();
}

/** macro-F1 as .735, accuracy as 73.5%. */
export function fmtScore(x: number, metric: Metric) {
  return metric === "macro-F1" ? x.toFixed(3).replace(/^0/, "") : `${(x * 100).toFixed(1)}%`;
}
