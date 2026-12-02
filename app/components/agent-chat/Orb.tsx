"use client";
import { AgentBot } from "../agent-bot/AgentBot";
import { useBots } from "../agent-bot/flag";
import { accessoriesFor, type BotFamilyId } from "../agent-bot/tokens";

/**
 * A glass-and-light orb: the face of an agent. No faces, no mascot.
 * With MATCHLAB_BOTS=on and a `family`, the agent's bot avatar instead (same size slot, thinking = hop).
 */
export function Orb({ tint, size = 36, thinking = false, level = 0, className = "", family }: { tint: string; size?: number; thinking?: boolean; level?: number; className?: string; family?: BotFamilyId }) {
  const bots = useBots();
  const accessories = !family ? [] : family === "nemotron" ? accessoriesFor("orchestrator") : /triage/i.test(family) ? accessoriesFor("triage") : /judge/i.test(family) ? accessoriesFor("judge") : [];
  if (bots && family) {
    // the bot's body fills about two thirds of its box: give it a larger box centred on the orb's slot
    const box = Math.round(size * 1.45);
    return (
      <span aria-hidden className={`relative inline-block shrink-0 ${className}`} style={{ width: size, height: size }}>
        <AgentBot family={family} size={box} state={thinking ? "thinking" : "idle"} seed={family} accessories={accessories} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
      </span>
    );
  }
  const scale = 1 + Math.min(0.18, Math.max(0, level) * 0.18);
  return (
    <span
      aria-hidden
      className={`ac-orb relative inline-block shrink-0 rounded-full ${thinking ? "ac-orb-think" : ""} ${className}`}
      style={{
        width: size,
        height: size,
        transform: level ? `scale(${scale})` : undefined,
        background: `radial-gradient(circle at 34% 28%, #ffffff 0%, color-mix(in oklab, ${tint} 35%, white) 22%, ${tint} 62%, color-mix(in oklab, ${tint} 70%, black) 100%)`,
        boxShadow: `0 0 0 1px color-mix(in oklab, ${tint} 30%, transparent), 0 ${Math.round(size / 10)}px ${Math.round(size / 3)}px color-mix(in oklab, ${tint} 38%, transparent)`,
        ["--orb-tint" as string]: tint,
      }}
    />
  );
}
