import { describe, expect, it } from "vitest";
import { statusFromHolds } from "@/engine/cascade";
import { criterionLabel, criterionTone } from "./criterion-label";

/**
 * The model judges whether the criterion's statement is true of the patient ("holds"); code maps that to met / violated.
 * For an exclusion criterion "met" means "does not apply": the label must say so, never a bare "Met".
 */
describe("criterion status labels", () => {
  it("47-year-old vs exclusion 'Under 18 years of age': the statement is false, so the patient is not excluded", () => {
    const status = statusFromHolds("exclusion", "no");
    expect(status).toBe("met");
    expect(criterionLabel("exclusion", status)).toBe("Not excluded");
    expect(criterionTone(status)).toBe("good");
  });

  it("fibrotic ILD patient vs exclusion 'Non-fibrotic ILD': the statement is false, so the exclusion does not apply", () => {
    const status = statusFromHolds("exclusion", "no");
    expect(criterionLabel("exclusion", status)).toBe("Not excluded");
  });

  it("an exclusion that applies reads 'Excludes' (red)", () => {
    const status = statusFromHolds("exclusion", "yes");
    expect(status).toBe("violated");
    expect(criterionLabel("exclusion", status)).toBe("Excludes");
    expect(criterionTone(status)).toBe("bad");
  });

  it("inclusion criteria read Met / Not met", () => {
    expect(criterionLabel("inclusion", statusFromHolds("inclusion", "yes"))).toBe("Met");
    expect(criterionLabel("inclusion", statusFromHolds("inclusion", "no"))).toBe("Not met");
  });

  it("unclear stays unclear for both kinds", () => {
    expect(criterionLabel("inclusion", "unclear")).toBe("Unclear");
    expect(criterionLabel("exclusion", statusFromHolds("exclusion", "unclear"))).toBe("Unclear");
  });

  it("an exclusion label never says 'Met'", () => {
    for (const s of ["met", "violated", "unclear"] as const) expect(criterionLabel("exclusion", s)).not.toMatch(/\bmet\b/i);
  });
});
