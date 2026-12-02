export type Label = 0 | 1 | 2; // 0 not relevant, 1 excluded, 2 eligible
export const LABEL_NAMES = ["not_relevant", "excluded", "eligible"] as const;

/** pred may be -1 (error): counts as wrong and belongs to no predicted class. */
export function accuracy(y: number[], p: number[]): number {
  return y.length ? y.filter((v, i) => v === p[i]).length / y.length : 0;
}

export function prf(y: number[], p: number[], cls: number) {
  let tp = 0, fp = 0, fn = 0;
  for (let i = 0; i < y.length; i++) {
    if (p[i] === cls && y[i] === cls) tp++;
    else if (p[i] === cls) fp++;
    else if (y[i] === cls) fn++;
  }
  const precision = tp + fp ? tp / (tp + fp) : 0;
  const recall = tp + fn ? tp / (tp + fn) : 0;
  const f1 = precision + recall ? (2 * precision * recall) / (precision + recall) : 0;
  return { precision, recall, f1 };
}

export function macroF1(y: number[], p: number[]): number {
  return (prf(y, p, 0).f1 + prf(y, p, 1).f1 + prf(y, p, 2).f1) / 3;
}

export function percentile(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((q / 100) * s.length) - 1))];
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** Seeded PRNG (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface CI { value: number; lo: number; hi: number }

/**
 * Cluster bootstrap (resample groups, e.g. patients, with replacement) percentile 95% CI.
 * Deterministic for a fixed seed.
 */
export function bootstrapCI(y: number[], p: number[], groups: string[], fn: (y: number[], p: number[]) => number, B = 1000, seed = 20221202): CI {
  const value = fn(y, p);
  const byGroup = new Map<string, number[]>();
  groups.forEach((g, i) => (byGroup.get(g) ?? byGroup.set(g, []).get(g)!).push(i));
  const keys = [...byGroup.keys()];
  if (keys.length < 2) return { value, lo: value, hi: value };
  const rand = rng(seed);
  const stats: number[] = [];
  for (let b = 0; b < B; b++) {
    const ys: number[] = [], ps: number[] = [];
    for (let k = 0; k < keys.length; k++) {
      for (const i of byGroup.get(keys[Math.floor(rand() * keys.length)])!) { ys.push(y[i]); ps.push(p[i]); }
    }
    stats.push(fn(ys, ps));
  }
  stats.sort((a, b) => a - b);
  return { value, lo: stats[Math.floor(0.025 * (B - 1))], hi: stats[Math.ceil(0.975 * (B - 1))] };
}

export interface Sample {
  patientId: string;
  nctId: string;
  label: number;
  pred: number; // -1 on error
  latencyMs: number;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  error?: string;
  stub: boolean;
}

export interface Summary {
  n: number;
  patients: number;
  accuracy: CI;
  macroF1: CI;
  eligiblePrecision: number;
  eligibleRecall: number;
  eligibleF1: number;
  costPerPairUsd: number;
  costPerPatientUsd: number; // sum over the patient's pairs (6 trials per patient in this set)
  latencyP50Ms: number;
  latencyP95Ms: number;
  errors: number;
  stub: boolean;
}

export function summarize(samples: Sample[], B = 1000): Summary {
  const y = samples.map((s) => s.label), p = samples.map((s) => s.pred), g = samples.map((s) => s.patientId);
  const pr = prf(y, p, 2);
  const patients = new Set(g).size;
  const totalCost = samples.reduce((a, s) => a + s.costUsd, 0);
  const lat = samples.map((s) => s.latencyMs);
  return {
    n: samples.length,
    patients,
    accuracy: bootstrapCI(y, p, g, accuracy, B),
    macroF1: bootstrapCI(y, p, g, macroF1, B),
    eligiblePrecision: pr.precision,
    eligibleRecall: pr.recall,
    eligibleF1: pr.f1,
    costPerPairUsd: samples.length ? totalCost / samples.length : 0,
    costPerPatientUsd: patients ? totalCost / patients : 0,
    latencyP50Ms: percentile(lat, 50),
    latencyP95Ms: percentile(lat, 95),
    errors: samples.filter((s) => s.error || s.pred < 0).length,
    stub: samples.some((s) => s.stub),
  };
}
