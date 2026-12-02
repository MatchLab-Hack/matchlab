import { describe, expect, it } from "vitest";
import { plainAnswer, shortAnswer } from "./answer";

describe("Ask MatchLab answer shaping", () => {
  it("keeps a short answer whole", () => {
    const r = shortAnswer("The patient is excluded because of active smoking.");
    expect(r).toEqual({ short: "The patient is excluded because of active smoking.", full: "The patient is excluded because of active smoking.", truncated: false });
  });

  it("strips markdown emphasis and bullets", () => {
    expect(plainAnswer("**Excluded:** smoking.\n- criterion 3 applies")).toBe("Excluded: smoking. criterion 3 applies");
  });

  it("keeps at most three sentences within the budget", () => {
    const r = shortAnswer("One is met. Two is unclear. Three is violated. Four is met.");
    expect(r.short).toBe("One is met. Two is unclear. Three is violated.");
    expect(r.truncated).toBe(true);
  });

  it("does not split on abbreviations", () => {
    const r = shortAnswer("Some criteria, e.g. age, are met. Smoking is unclear.");
    expect(r.short).toBe("Some criteria, e.g. age, are met. Smoking is unclear.");
  });

  it("cuts a long quoted criterion at a word boundary", () => {
    const long = "2 criteria are met: " + "Any Clinical Center inpatients and outpatients with known or suspected dysphagia on any other protocol ".repeat(4);
    const r = shortAnswer(long);
    expect(r.truncated).toBe(true);
    expect(r.short.length).toBeLessThanOrEqual(283);
    expect(r.short.endsWith("...")).toBe(true);
    expect(long.trim().startsWith(r.short.slice(0, -3))).toBe(true);
    expect(r.short.slice(0, -3)).not.toMatch(/\s$/);
  });
});
