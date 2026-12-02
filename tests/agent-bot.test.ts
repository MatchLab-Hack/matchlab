import { describe, expect, it } from "vitest";
import { AGENT_WHITE, BOT_FAMILIES, accessoriesFor, badgeColor, botColor, BOT_TONES } from "../app/components/agent-bot/tokens";

describe("agent bots", () => {
  const agents = ["nemotron", "qwenTriage", "qwenJudge", "lightningTriage", "lightningJudge"] as const;

  it("all MatchLab agent bots are the same white orb, in every state", () => {
    for (const f of agents) {
      expect(BOT_FAMILIES[f].base).toBe(AGENT_WHITE);
      expect(BOT_FAMILIES[f].shape).toBe("orb");
      expect(botColor(f, "idle")).toBe(AGENT_WHITE);
      expect(botColor(f, "done", "excluded")).toBe(AGENT_WHITE);
      expect(botColor(f, "disagree")).toBe(AGENT_WHITE);
    }
  });

  it("comparison bots keep their own brand colours and plush shapes", () => {
    const comp = (["claude", "gpt", "deepseek"] as const).map((f) => BOT_FAMILIES[f]);
    expect(new Set(comp.map((b) => b.base)).size).toBe(3);
    for (const b of comp) {
      expect(b.base).not.toBe(AGENT_WHITE);
      expect(b.shape).not.toBe("orb");
    }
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
