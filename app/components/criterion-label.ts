/**
 * One wording for a criterion's status, shared by the Screen result and the agent chat.
 * The engine stores "met" for an exclusion criterion that does NOT apply (the patient is not excluded by it),
 * so a bare "Met" next to "Under 18 years of age" reads as if a 47-year-old were under 18. Exclusions therefore
 * read "Not excluded" (green) or "Excludes" (red); inclusions read "Met" or "Not met".
 */
export type CriterionKind = "inclusion" | "exclusion";
export type CriterionStatus = "met" | "violated" | "unclear";

const LABEL: Record<CriterionKind, Record<CriterionStatus, string>> = {
  inclusion: { met: "Met", violated: "Not met", unclear: "Unclear" },
  exclusion: { met: "Not excluded", violated: "Excludes", unclear: "Unclear" },
};

export function criterionLabel(kind: CriterionKind, status: CriterionStatus): string {
  return LABEL[kind === "exclusion" ? "exclusion" : "inclusion"][status];
}

/** good = counts for the patient (green), bad = blocks the patient (red). */
export function criterionTone(status: CriterionStatus): "good" | "bad" | "unclear" {
  return status === "met" ? "good" : status === "violated" ? "bad" : "unclear";
}
