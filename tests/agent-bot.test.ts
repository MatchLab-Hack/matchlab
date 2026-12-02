import { describe, expect, it } from "vitest";
import { AGENT_GREEN, BOT_FAMILIES, accessoriesFor, badgeColor, botColor, BOT_TONES } from "../app/components/agent-bot/tokens";

describe("agent bots", () => {
  it("all MatchLab agent bots share one body colour, in every state", () => {
    const agents = ["nemotron", "qwenTriage", "qwenJudge", "lightningTriage", "lightningJudge"] as const;
    for (const f of agents) {
      expect(BOT_FAMILIES[f].base).toBe(AGENT_GREEN);
      expect(botColor(f, "idle")).toBe(AGENT_GREEN);
      expect(botColor(f, "done", "excluded")).toBe(AGENT_GREEN);
      expect(botColor(f, "disagree")).toBe(AGENT_GREEN);
    }
  });

  it("comparison bots keep their own brand colours", () => {
    const comp = new Set<string>((["claude", "gpt", "deepseek"] as const).map((f) => BOT_FAMILIES[f].base));
    expect(comp.size).toBe(3);
    expect(comp.has(AGENT_GREEN)).toBe(false);
  });

  it("verdicts and disagreements show as badges", () => {
    expect(badgeColor("idle")).toBeNull();
    expect(badgeColor("thinking")).toBeNull();
    expect(badgeColor("done", "eligible")).toBe(BOT_TONES.eligible);
    expect(badgeColor("disagree")).toBe(BOT_TONES.disagree);
  });

  it("roles are told apart by accessories", () => {
    expect(accessoriesFor("orchestrator")).toEqual(["jacket", "quiff", "glasses"]);
    expect(accessoriesFor("triage")).toEqual(["hardHat"]);
    expect(accessoriesFor("judge")).toEqual(["judgeWig"]);
    expect(accessoriesFor("comparison")).toEqual([]);
  });
});
