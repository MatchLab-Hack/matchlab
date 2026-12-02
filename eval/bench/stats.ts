/**
 * Scorer and statistics. Labels: 0 not_relevant, 1 excluded, 2 eligible; prediction -1 = invalid (unparseable,
 * truncated, refused or API error): always wrong, belongs to no predicted class (so it lowers recall, not precision).
 */
export const CLASSES = ["not_relevant", "excluded", "eligible"] as const;

export interface Item { patientId: string; label: number; pred: number }

export function confusion(items: Item[]) {
  // rows = gold 0..2, cols = pred 0..2 + invalid (index 3)
  const m = [0, 1, 2].map(() => [0, 0, 0, 0]);
  for (const it of items) m[it.label][it.pred < 0 ? 3 : it.pred]++;
  return m;
}

export function perClass(items: Item[]) {
  return CLASSES.map((_, c) => {
    let tp = 0, fp = 0, fn = 0;
    for (const it of items) {
      if (it.pred === c && it.label === c) tp++;
      else if (it.pred === c) fp++;
      else if (it.label === c) fn++;
    }
    const precision = tp + fp ? tp / (tp + fp) : 0, recall = tp + fn ? tp / (tp + fn) : 0;
    return { precision, recall, f1: precision + recall ? (2 * precision * recall) / (precision + recall) : 0, support: tp + fn };
  });
}
export const accuracy = (items: Item[]) => (items.length ? items.filter((i) => i.pred === i.label).length / items.length : 0);
export const macroF1 = (items: Item[]) => perClass(items).reduce((a, c) => a + c.f1, 0) / CLASSES.length;

/** mulberry32, seeded. */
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

export const SEED = 20221202;
export const B = 1000;

/** Patient-cluster bootstrap draws: each draw = list of patient ids sampled with replacement (same draws for every row = paired). */
export function clusterDraws(patients: string[], b = B, seed = SEED): string[][] {
  const r = rng(seed);
  return Array.from({ length: b }, () => patients.map(() => patients[Math.floor(r() * patients.length)]));
}

const groupBy = (items: Item[]) => { const m = new Map<string, Item[]>(); for (const it of items) (m.get(it.patientId) ?? m.set(it.patientId, []).get(it.patientId)!).push(it); return m; };
const q = (sorted: number[], p: number) => sorted[Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))))];

export interface CI { value: number; lo: number; hi: number }
export function ci(items: Item[], fn: (x: Item[]) => number, draws: string[][]): CI {
  const g = groupBy(items);
  const stats = draws.map((d) => fn(d.flatMap((p) => g.get(p) ?? []))).sort((a, b) => a - b);
  return { value: fn(items), lo: q(stats, 0.025), hi: q(stats, 0.975) };
}

/** Paired patient-cluster bootstrap of fn(a) - fn(b) on the same pairs. Two-sided p = 2 * min(P(d<=0), P(d>=0)). */
export function pairedDiff(a: Item[], b: Item[], fn: (x: Item[]) => number, draws: string[][]) {
  const ga = groupBy(a), gb = groupBy(b);
  const ds = draws.map((d) => fn(d.flatMap((p) => ga.get(p) ?? [])) - fn(d.flatMap((p) => gb.get(p) ?? []))).sort((x, y) => x - y);
  const le = ds.filter((x) => x <= 0).length / ds.length, ge = ds.filter((x) => x >= 0).length / ds.length;
  return { delta: fn(a) - fn(b), lo: q(ds, 0.025), hi: q(ds, 0.975), p: Math.min(1, 2 * Math.min(le, ge)) };
}

/** Exact two-sided McNemar test on per-pair correctness (b = only A right, c = only B right). */
export function mcnemar(a: Item[], b: Item[]) {
  const key = (i: Item & { nctId?: string }) => `${i.patientId}|${(i as any).nctId}`;
  const mb = new Map(b.map((i) => [key(i), i]));
  let onlyA = 0, onlyB = 0;
  for (const x of a) {
    const y = mb.get(key(x));
    if (!y) continue;
    const ra = x.pred === x.label, rb = y.pred === y.label;
    if (ra && !rb) onlyA++;
    else if (!ra && rb) onlyB++;
  }
  const n = onlyA + onlyB, k = Math.min(onlyA, onlyB);
  let p = 0;
  if (n > 0) {
    // binomial(n, 0.5) tail via log-space to stay exact enough for n up to a few hundred
    const lf = (m: number) => { let s = 0; for (let i = 2; i <= m; i++) s += Math.log(i); return s; };
    for (let i = 0; i <= k; i++) p += Math.exp(lf(n) - lf(i) - lf(n - i) - n * Math.LN2);
    p = Math.min(1, 2 * p);
  } else p = 1;
  return { onlyA, onlyB, p };
}

export function percentile(xs: number[], p: number) {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil((p / 100) * s.length) - 1))]; // nearest rank
}
