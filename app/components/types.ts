import type { MatchResult } from "@/engine";
export type { MatchResult, MatchTrial, MatchCriterion } from "@/engine";
export type MatchResponse = MatchResult & { error?: string };
export const VERDICT_NAME = { eligible: "Eligible", excluded: "Excluded", not_relevant: "Not relevant" } as const;
