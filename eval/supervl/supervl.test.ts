import { describe, expect, it } from "vitest";
import { decideVotes, retrieveShots, verdictOf } from "../../engine/supervl";

describe("Super VL pipeline rules", () => {
  it("deterministic verdict: not relevant, excluded, eligible", () => {
    expect(verdictOf(false, [{ status: "met" }])).toBe(0);
    expect(verdictOf(true, [{ status: "met" }, { status: "violated" }])).toBe(1);
    expect(verdictOf(true, [{ status: "met" }, { status: "unclear" }])).toBe(2);
    expect(verdictOf(true, [{ status: "violated" }], 2)).toBe(2);
  });
  it("votes + bias offsets; ties go to eligible then excluded", () => {
    expect(decideVotes([[2, 1, 1]], [0, 0, 0]).label).toBe(1);
    expect(decideVotes([[2, 1]], [0, 0, 0]).label).toBe(2);
    expect(decideVotes([[2, 2, 1]], [0, 0.4, 0]).label).toBe(1);
    expect(decideVotes([[0, 1, 2]], [0, 0, 0]).label).toBe(2);
    // two members: weights decide; an empty (all-failed) member is ignored
    expect(decideVotes([[1, 1], [2, 2, 2]], [0, 0, 0], [1, 2]).label).toBe(2);
    expect(decideVotes([[1], []], [0, 0, 0]).label).toBe(1);
  });
  it("retrieval is balanced per label and never empty-handed", () => {
    const t = { nctId: "NCTX", title: "Asthma in adults", summary: "", conditions: ["Asthma"], eligibilityCriteria: "" };
    const shots = retrieveShots("A 40 year old man with asthma and wheezing.", t, 6);
    expect(shots).toHaveLength(6);
    expect([0, 1, 2].map((l) => shots.filter((s) => s.label === l).length)).toEqual([2, 2, 2]);
  });
});
