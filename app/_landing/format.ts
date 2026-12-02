// Client-safe types and formatting for the landing (no server imports here).

export type Ci = { value: number; lo: number; hi: number };
export type ConfigStat = {
  id: string;
  label: string;
  kind: string;
  models: string[];
  accuracy: Ci;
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
  configs: ConfigStat[];
  headline: { big: string; text: string }[];
};

export function usd(x: number) {
  if (x === 0) return "$0";
  if (x < 0.01) return `$${x.toFixed(4)}`;
  return `$${x.toFixed(2)}`;
}
