export function normalize(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "number") return String(Number(v.toPrecision(10)));
  const s = String(v).trim().toLowerCase().replace(/\s+/g, " ").replace(/,/g, ".");
  if (s !== "" && !Number.isNaN(Number(s))) return String(Number(Number(s).toPrecision(10)));
  return s;
}

/** Field-level normalized match: fraction of expected fields whose normalized value matches. */
export function fieldScore(output: unknown, expected: Record<string, unknown>): number {
  const keys = Object.keys(expected);
  if (keys.length === 0) return 1;
  if (typeof output !== "object" || output === null) return 0;
  const o = output as Record<string, unknown>;
  const lower: Record<string, unknown> = {};
  for (const k of Object.keys(o)) lower[k.toLowerCase()] = o[k];
  let hit = 0;
  for (const k of keys) if (normalize(lower[k.toLowerCase()]) === normalize(expected[k])) hit++;
  return hit / keys.length;
}

export function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)];
}
