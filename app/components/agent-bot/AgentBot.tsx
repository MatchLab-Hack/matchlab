/**
 * <AgentBot family="nemotron" size={40} state="thinking" />: the MatchLab agent avatar.
 * Data in, no global state. Layers: contact shadow, thinking halo, body (the only element that moves for breathe
 * and hop, so the fur filter is rasterized once), eyes (own SVG, so blinking never re-runs the filter), "?" badge.
 * prefers-reduced-motion: completely static.
 */
import type { CSSProperties } from "react";
import "./agent-bot.css";
import { BotAccessories, BotBadge, BotBody, BotEyes, detailFor, hashSeed, isAsleep, type BotAccessory } from "./BotSvg";
import { AGENT_GLOW, AGENT_WHITE, BOT_FAMILIES, badgeColor, botColor, botShades, type BotFamilyId, type BotState, type BotTone } from "./tokens";

export interface AgentBotProps {
  family: BotFamilyId;
  /** Box size in px (the body fills about two thirds of it). */
  size?: number;
  state?: BotState;
  /** Verdict colour when state is "done". */
  tone?: BotTone;
  /** Any stable id (trial id, agent id): desyncs the idle motion and the fur pattern between bots. */
  seed?: string | number;
  /** Accessible label; without it the bot is decorative. */
  title?: string;
  className?: string;
  /** Job accessories (never change the bot's colour): see accessoriesFor(). */
  accessories?: BotAccessory[];
}

export function AgentBot({ family, size = 40, state = "idle", tone, seed, title, className = "", accessories = [] }: AgentBotProps) {
  const color = botColor(family, state, tone);
  const h = hashSeed(seed ?? family);
  const asleep = isAsleep(state, tone);
  const style = {
    width: size,
    height: size,
    "--ab-size": `${size}px`,
    // White agent orbs: a cool rim for the thinking ring and a cool glow, so the halo reads on paper and on dark cards.
    "--ab-c": color === AGENT_WHITE ? botShades(color).deep : color,
    "--ab-glow": color === AGENT_WHITE ? AGENT_GLOW : `${botShades(color).light}`,
    "--ab-d": `${-(h % 97) / 10}s`,
  } as CSSProperties;
  return (
    <span
      className={`ab ab-${asleep ? "asleep" : state} ${className}`}
      style={style}
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      data-family={family}
    >
      <span className="ab-shadow" />
      {state === "thinking" && <span className="ab-halo" />}
      <span className="ab-body">
        <svg viewBox="0 0 100 100" className="ab-svg" aria-hidden>
          <BotBody family={family} state={state} tone={tone} seed={seed} detail={detailFor(size)} />
        </svg>
        <svg viewBox="0 0 100 100" className="ab-svg ab-face" aria-hidden>
          <BotEyes family={family} state={state} tone={tone} detail={detailFor(size)} />
        </svg>
        {accessories.length > 0 && (
          <svg viewBox="0 0 100 100" className="ab-svg ab-acc" aria-hidden>
            <BotAccessories accessories={accessories} detail={detailFor(size)} state={state} shape={BOT_FAMILIES[family].shape} color={color} />
          </svg>
        )}
      </span>
      {badgeColor(state, tone) && (
        <svg viewBox="0 0 100 100" className="ab-svg ab-badges" aria-hidden>
          <BotBadge state={state} tone={tone} />
        </svg>
      )}
    </span>
  );
}

export { BOT_FAMILIES };
