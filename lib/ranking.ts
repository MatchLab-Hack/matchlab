export type Status = "met" | "violated" | "unknown";
export interface CriterionResult {
  type: "inclusion" | "exclusion";
  text: string;
  status: Status;
  reason: string;
  /** Verbatim sentence/phrase from the patient note supporting the decision ("" if none). */
  evidence: string;
  /** For "unknown": concrete question for the study nurse. */
  question: string;
}

export type Label = 0 | 1 | 2; // 0 not relevant, 1 excluded, 2 eligible (TREC CT labels)

/**
 * Turn stage results into a label and ranking score.
 * Status semantics: inclusion "met" = patient satisfies it; exclusion "met" = exclusion does not apply;
 * "violated" on an exclusion = patient HAS the excluded feature (red flag); "violated" on an inclusion = patient fails it.
 */
export interface DecideParams {
  /** violated exclusion criteria needed to call the trial "excluded". */
  minExclViolated: number;
  /** violated inclusion criteria needed to demote an otherwise clean trial to "not relevant". */
  minInclViolated: number;
}
import calibration from "./calibration.json";
/** Defaults come from lib/calibration.json, written by `npm run eval -- --calibrate` (fit on TREC CT 2021). */
export const DEFAULT_PARAMS: DecideParams = calibration.params;

export function decide(likely: boolean, criteria: CriterionResult[], params: DecideParams = DEFAULT_PARAMS): { label: Label; score: number; redFlags: CriterionResult[] } {
  const redFlags = criteria.filter((c) => c.type === "exclusion" && c.status === "violated");
  if (!likely) return { label: 0, score: 0, redFlags };
  const exclLabel = redFlags.length >= params.minExclViolated;
  const n = Math.max(1, criteria.length);
  const met = criteria.filter((c) => c.status === "met").length;
  const unknown = criteria.filter((c) => c.status === "unknown").length;
  const incViolated = criteria.filter((c) => c.type === "inclusion" && c.status === "violated").length;
  const base = (met + 0.3 * unknown) / n;
  if (exclLabel) return { label: 1, score: Math.min(base, 0.3) * 0.5, redFlags };
  if (incViolated >= params.minInclViolated) return { label: 0, score: Math.min(base, 0.3) * 0.25, redFlags };
  return { label: 2, score: 0.4 + 0.6 * base, redFlags };
}
