import { describe, expect, it } from "vitest";
import { rankForDisplay, shownVerdict } from "./verdict";

const crit = (met: number, violated: number, unclear: number) => [
  ...Array.from({ length: met }, () => ({ status: "met" as const })),
  ...Array.from({ length: violated }, () => ({ status: "violated" as const })),
  ...Array.from({ length: unclear }, () => ({ status: "unclear" as const })),
] as never;

describe("shown verdict in the agent chat", () => {
  it("'likely eligible' with a violated criterion reads 'please check' (2/5/10 and 5/1/18 rows)", () => {
    expect(shownVerdict({ verdict: "eligible", criteria: crit(2, 5, 10) })).toBe("unclear");
    expect(shownVerdict({ verdict: "eligible", criteria: crit(5, 1, 18) })).toBe("unclear");
  });

  it("eligible without conflicts stays eligible; excluded and not relevant are unchanged", () => {
    expect(shownVerdict({ verdict: "eligible", criteria: crit(4, 0, 1) })).toBe("eligible");
    expect(shownVerdict({ verdict: "excluded", criteria: crit(1, 2, 0) })).toBe("excluded");
    expect(shownVerdict({ verdict: "not_relevant", criteria: crit(0, 0, 0) })).toBe("not_relevant");
  });

  it("ranks eligible without conflicts first, then please check, then excluded, then not relevant", () => {
    const rows = [
      { id: "a", verdict: "eligible" as const, criteria: crit(2, 5, 10), score: 0.9 },
      { id: "b", verdict: "not_relevant" as const, criteria: crit(0, 0, 0), score: 0.8 },
      { id: "c", verdict: "excluded" as const, criteria: crit(1, 1, 0), score: 0.7 },
      { id: "d", verdict: "eligible" as const, criteria: crit(4, 0, 1), score: 0.5 },
    ];
    expect(rankForDisplay(rows).map((r) => r.id)).toEqual(["d", "a", "c", "b"]);
  });
});
