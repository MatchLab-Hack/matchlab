import { parseCriteria, tokens } from "./deps";

export const K1 = 1.5;
export const B = 0.75;

/** Plain Okapi BM25 over a fixed corpus of token lists. No model, no network. */
export class Bm25 {
  private df = new Map<string, number>();
  private avgdl: number;
  constructor(private docs: string[][]) {
    for (const d of docs) for (const w of new Set(d)) this.df.set(w, (this.df.get(w) ?? 0) + 1);
    this.avgdl = docs.reduce((a, d) => a + d.length, 0) / Math.max(1, docs.length);
  }
  idf(w: string): number {
    const n = this.df.get(w) ?? 0;
    return Math.log(1 + (this.docs.length - n + 0.5) / (n + 0.5));
  }
  /** Score of a doc (given as tokens) for the query tokens. Corpus stats come from the index. */
  score(query: string[], doc: string[]): number {
    const tf = new Map<string, number>();
    for (const w of doc) tf.set(w, (tf.get(w) ?? 0) + 1);
    let s = 0;
    for (const w of new Set(query)) {
      const f = tf.get(w);
      if (!f) continue;
      s += this.idf(w) * ((f * (K1 + 1)) / (f + K1 * (1 - B + (B * doc.length) / (this.avgdl || 1))));
    }
    return s;
  }
  /** Highest score a doc could reach for this query (every term, tf -> inf). Used to normalise across patients. */
  maxScore(query: string[]): number {
    let s = 0;
    for (const w of new Set(query)) s += this.idf(w) * (K1 + 1);
    return s;
  }
}

export interface BmFeatures { rel: number; exc: number }
export interface BmTrial { title: string; conditions: string[]; summary: string; eligibilityCriteria: string }

export function trialDocs(t: BmTrial) {
  const crit = parseCriteria(t.eligibilityCriteria);
  const full = tokens(`${t.title} ${t.conditions.join(" ")} ${t.summary} ${t.eligibilityCriteria}`);
  const exclusion = tokens(crit.filter((c) => c.type === "exclusion").map((c) => c.text).join(" "));
  return { full, exclusion };
}

/** rel = normalised BM25 of patient vs whole trial; exc = normalised BM25 of patient vs the exclusion section only. */
export function bm25Features(index: Bm25, patient: string, t: BmTrial): BmFeatures {
  const q = tokens(patient);
  const m = index.maxScore(q) || 1;
  const d = trialDocs(t);
  return { rel: index.score(q, d.full) / m, exc: d.exclusion.length ? index.score(q, d.exclusion) / m : 0 };
}

export interface BmParams { relMin: number; excMin: number }
export function bm25Predict(f: BmFeatures, p: BmParams): 0 | 1 | 2 {
  if (f.rel < p.relMin) return 0;
  return f.exc >= p.excMin ? 1 : 2;
}
