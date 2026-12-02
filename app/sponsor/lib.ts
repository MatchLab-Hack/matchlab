// Trial-first view over patient-first matchPatient results (contract in VISION.md). Pure, runs in the browser and in the precompute script.
import type { MatchResult, Verdict } from "@/engine";

export type Violation = { text: string; evidence?: string };

/** One patient screened against one trial, trimmed to what the sponsor view shows. */
export type Pair = {
  patientId: string;
  nctId: string;
  title: string;
  score: number;
  verdict: Verdict;
  met: number;
  violated: Violation[]; // criteria the patient fails, with the quoted evidence
  questions: string[]; // follow-up question per unclear criterion
  costUsd: number; // this trial's share of the patient's screening cost
};

export type PatientRun = { id: string; snippet: string; costUsd: number; latencyMs: number; stub: boolean };

export type Snapshot = { createdAt: string; verdictMode?: "pipeline" | "hybrid"; models: string[]; patients: PatientRun[]; pairs: Pair[] };

export type TrialSummary = { nctId: string; title: string; screened: number; eligible: number; excluded: number; notRelevant: number; questions: number; costUsd: number };

export const snippet = (text: string, n = 140) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length <= n ? t : t.slice(0, n).replace(/\s\S*$/, "") + "...";
};

export function reduceResult(patientId: string, text: string, res: MatchResult): { patient: PatientRun; pairs: Pair[] } {
  const share = res.costUsd / Math.max(1, res.trials.length);
  return {
    patient: { id: patientId, snippet: snippet(text), costUsd: res.costUsd, latencyMs: res.latencyMs, stub: !!res.meta?.stub },
    pairs: res.trials.map((t) => ({
      patientId,
      nctId: t.nctId,
      title: t.title,
      score: t.score,
      verdict: t.verdict,
      met: t.criteria.filter((c) => c.status === "met").length,
      violated: t.criteria.filter((c) => c.status === "violated").map((c) => ({ text: c.text, evidence: c.evidence })),
      questions: [...new Set(t.criteria.filter((c) => c.status === "unclear").map((c) => c.question || `Check: ${c.text}`))],
      costUsd: share,
    })),
  };
}

const ORDER: Record<Verdict, number> = { eligible: 0, excluded: 1, not_relevant: 2 };

/** Ranked patients for one trial: eligible first, then excluded, then not relevant; higher score and fewer open questions first. */
export function rankPatients(pairs: Pair[], nctId: string): Pair[] {
  return pairs
    .filter((p) => p.nctId === nctId)
    .sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || b.score - a.score || a.questions.length - b.questions.length || Number(a.patientId) - Number(b.patientId));
}

/** One row per trial that at least one patient was screened against, most eligible patients first. */
export function trialIndex(pairs: Pair[]): TrialSummary[] {
  const m = new Map<string, TrialSummary>();
  for (const p of pairs) {
    const s = m.get(p.nctId) ?? { nctId: p.nctId, title: p.title, screened: 0, eligible: 0, excluded: 0, notRelevant: 0, questions: 0, costUsd: 0 };
    s.screened++;
    s.costUsd += p.costUsd;
    if (p.verdict === "eligible") { s.eligible++; s.questions += p.questions.length; }
    else if (p.verdict === "excluded") s.excluded++;
    else s.notRelevant++;
    m.set(p.nctId, s);
  }
  return [...m.values()].sort((a, b) => b.eligible - a.eligible || b.screened - a.screened || a.nctId.localeCompare(b.nctId));
}
