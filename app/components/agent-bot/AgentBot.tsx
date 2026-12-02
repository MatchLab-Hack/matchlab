"use client";
/**
 * <AgentBot family="nemotron" size={40} state="thinking" />: the MatchLab agent avatar, a thin wrapper around
 * <BotAvatar> from bot-avatars (MIT, libraries.dev). Consumers keep the old props; the look per role lives in
 * avatarFor() (tokens.ts). Each avatar is one 2D canvas; bot-avatars pauses offscreen canvases and honours
 * prefers-reduced-motion. At most MAX_ANIMATED avatars animate at once, the rest render a still frame.
 */
import { useEffect, useState, type CSSProperties } from "react";
import BotAvatar from "bot-avatars";
import "./agent-bot.css";
import { avatarFor, badgeColor, hashSeed, isAsleep, type BotAccessory, type BotFamilyId, type BotState, type BotTone } from "./tokens";

export interface AgentBotProps {
  family: BotFamilyId;
  /** Box size in px. */
  size?: number;
  state?: BotState;
  /** Verdict colour when state is "done" (a small badge, the body never changes colour). */
  tone?: BotTone;
  /** Any stable id (trial id, agent id): desyncs blink and glance timing between bots. */
  seed?: string | number;
  /** Accessible label; without it the bot is decorative. */
  title?: string;
  className?: string;
  /** Role accessories: they pick the avatar's role look (see avatarFor()). */
  accessories?: BotAccessory[];
  /** Render one still frame (no animation). */
  still?: boolean;
}

const MAX_ANIMATED = 12;
let animated = 0;

/** true while this avatar holds one of the MAX_ANIMATED animation slots. */
function useAnimSlot(want: boolean): boolean {
  const [has, setHas] = useState(false);
  useEffect(() => {
    if (!want || animated >= MAX_ANIMATED) return;
    animated += 1;
    setHas(true);
    return () => {
      animated -= 1;
      setHas(false);
    };
  }, [want]);
  return has;
}

export function AgentBot({ family, size = 40, state = "idle", tone, seed, title, className = "", accessories = [], still = false }: AgentBotProps) {
  const look = avatarFor(family, accessories);
  const asleep = isAsleep(state, tone);
  const working = state === "thinking";
  const live = useAnimSlot(!still);
  const badge = badgeColor(state, tone);
  // The avatar's canvas overscans its box; 0.86 keeps the body about as large as the old orbs in the same slot.
  // Headphones stick out sideways, so the orchestrator droid gets a little less to stay inside its box.
  const inner = Math.round(size * (look.headphones ? 0.76 : 0.86));
  const h = hashSeed(seed ?? family);
  return (
    <span
      className={`ab ${className}`}
      style={{ width: size, height: size } as CSSProperties}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-family={family}
      data-state={asleep ? "sleeping" : working ? "working" : "default"}
    >
      <BotAvatar
        {...look}
        size={inner}
        state={asleep ? "sleeping" : working ? "working" : "default"}
        seed={(h % 1000) / 1000}
        theme="light"
        interactive={!still}
        paused={!live}
        aria-hidden
      />
      {badge && <span className="ab-badge" style={{ background: badge }}>{state === "disagree" ? "?" : ""}</span>}
    </span>
  );
}

/** A still avatar (same look, no animation): for dense lists and static pages. */
export function StaticBot(props: Omit<AgentBotProps, "still">) {
  return <AgentBot {...props} still />;
}
