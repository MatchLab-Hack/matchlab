import { cosine, embed } from "./embed";
import fs from "fs";
import path from "path";
import { DATA_DIR, bundle, getTrial, loadPairs, loadPatients, retrieveLive, retrieveLocal, type Trial } from "./trials";

export function candidateIds(patientId: string): string[] {
  const fromPairs = loadPairs().filter((p) => p.patientId === patientId).map((p) => p.nctId);
  if (fromPairs.length) return [...new Set(fromPairs)];
  try {
    const rows = DATA_DIR ? fs.readFileSync(path.join(DATA_DIR, "candidates.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : bundle.candidates;
    return rows.filter((r) => String(r.patientId) === patientId).map((r) => r.nctId);
  } catch {
    return [];
  }
}

export async function candidateTrials(patientId: string): Promise<Trial[]> {
  const ts = await Promise.all(candidateIds(patientId).map(getTrial));
  return ts.filter((t): t is Trial => !!t);
}

/** Candidates for pasted free text: local cache by overlap, live API only as fallback. */
export async function candidatesForText(text: string, k = 8): Promise<{ trials: Trial[]; source: "cache" | "live"; embedCostUsd: number; embedded: boolean }> {
  const pre = retrieveLocal(text, 30);
  if (pre.length >= 3) {
    // Stage 0: embedding rerank of the lexical shortlist (Qwen3-Embedding-8B; deterministic vectors in stub mode).
    try {
      const e = await embed([text, ...pre.map((t) => `${t.title}. ${t.conditions.join(", ")}. ${t.summary}`)]);
      const ranked = pre.map((t, i) => ({ t, s: cosine(e.vectors[0], e.vectors[i + 1]) })).sort((a, b) => b.s - a.s).slice(0, k).map((x) => x.t);
      return { trials: ranked, source: "cache", embedCostUsd: e.costUsd, embedded: true };
    } catch {
      return { trials: pre.slice(0, k), source: "cache", embedCostUsd: 0, embedded: false };
    }
  }
  const local = pre;
  const live = await retrieveLive(text, k);
  return { trials: live.length ? live : local, source: live.length ? "live" : "cache", embedCostUsd: 0, embedded: false };
}

export function samplePatients() {
  return loadPatients();
}
