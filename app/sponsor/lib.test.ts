import { describe, expect, it } from "vitest";
import type { MatchResult } from "@/engine";
import { rankPatients, reduceResult, trialIndex } from "./lib";

const res = (trials: Array<[string, MatchResult["trials"][number]["verdict"], number]>): MatchResult => ({
  trials: trials.map(([nctId, verdict, score]) => ({
    nctId,
    title: `Trial ${nctId}`,
    score,
    verdict,
    criteria: [
      { text: "Age 18 or older", kind: "inclusion", status: "met" },
      { text: "Pregnancy", kind: "exclusion", status: verdict === "excluded" ? "violated" : "met", evidence: "She is pregnant." },
      { text: "HbA1c above 7%", kind: "inclusion", status: "unclear", question: "What is the latest HbA1c?" },
      { text: "No prior chemo", kind: "inclusion", status: "unclear" },
    ],
  })),
  costUsd: 0.004,
  latencyMs: 1000,
  models: ["m"],
});

const a = reduceResult("2", "A 40-year-old woman  with   diabetes.", res([["NCT1", "eligible", 0.6], ["NCT2", "excluded", 0.9]]));
const b = reduceResult("10", "A man.", res([["NCT1", "eligible", 0.8], ["NCT3", "not_relevant", 0.1]]));
const c = reduceResult("3", "A child.", res([["NCT1", "excluded", 0.95]]));
const pairs = [...a.pairs, ...b.pairs, ...c.pairs];

describe("sponsor lib", () => {
  it("trims a patient result to the sponsor fields and splits the cost across its trials", () => {
    expect(a.patient).toMatchObject({ id: "2", snippet: "A 40-year-old woman with diabetes.", costUsd: 0.004 });
    expect(a.pairs[0]).toMatchObject({ nctId: "NCT1", met: 2, violated: [], questions: ["What is the latest HbA1c?", "Check: No prior chemo"], costUsd: 0.002 });
    expect(a.pairs[1].violated).toEqual([{ text: "Pregnancy", evidence: "She is pregnant." }]);
  });

  it("ranks eligible before excluded regardless of score, then by score", () => {
    expect(rankPatients(pairs, "NCT1").map((p) => p.patientId)).toEqual(["10", "2", "3"]);
    expect(rankPatients(pairs, "NCT9")).toEqual([]);
  });

  it("indexes trials by eligible count with verdict totals", () => {
    const idx = trialIndex(pairs);
    expect(idx[0]).toMatchObject({ nctId: "NCT1", screened: 3, eligible: 2, excluded: 1, notRelevant: 0, questions: 4 });
    expect(idx.map((t) => t.nctId)).toEqual(["NCT1", "NCT2", "NCT3"]);
  });
});
