/**
 * What the chat shows for a trial verdict. A "likely eligible" verdict with any violated criterion
 * (inclusion not met or exclusion applies) contradicts itself on screen, so it reads "please check" (amber)
 * and lists the conflicting criteria. Ranking: eligible without conflicts, then please check, then excluded, then not relevant.
 */
import type { MatchTrial, Verdict } from "@/engine";

export type ShownVerdict = Verdict | "unclear";

export function conflicts(t: Pick<MatchTrial, "criteria">) {
  return t.criteria.filter((c) => c.status === "violated");
}

export function shownVerdict(t: Pick<MatchTrial, "verdict" | "criteria"> & { check?: string }): ShownVerdict {
  if (t.verdict === "eligible" && (conflicts(t).length > 0 || t.check === "disagree")) return "unclear";
  return t.verdict;
}

const RANK: Record<ShownVerdict, number> = { eligible: 0, unclear: 1, excluded: 2, not_relevant: 3 };

/** Stable order for display: by shown verdict, then by score. */
export function rankForDisplay<T extends Pick<MatchTrial, "verdict" | "criteria" | "score"> & { check?: string }>(trials: T[]): T[] {
  return trials.map((t, i) => ({ t, i })).sort((a, b) => RANK[shownVerdict(a.t)] - RANK[shownVerdict(b.t)] || b.t.score - a.t.score || a.i - b.i).map((x) => x.t);
}
