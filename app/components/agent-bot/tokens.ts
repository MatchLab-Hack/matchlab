/**
 * MatchLab agent bots: one source of truth for the bot avatars in the app, the landing page, the deck and the video.
 * Plain values only (no React), so any renderer can import them.
 *
 * A bot is a soft plush body with two dark oval eyes (a generic bot, never a person's likeness).
 * Colour: every MatchLab agent bot (orchestrator, triage, eligibility judge) shares ONE green (AGENT_GREEN); they
 * differ only by job accessories and names. Comparison bots for the eval keep their brand colours for chart reading:
 * Claude = clay, GPT = graphite, DeepSeek = blue.
 * State: idle (breathes, looks around, blinks; the orchestrator waves), thinking (hops + pulse), done (a verdict
 * badge), disagree (a "?" badge). States never change the body colour.
 */
import { ORB_COLORS } from "../agent-trace/orbs/tokens";

export type BotShape = "squircle" | "flower" | "trefoil" | "burst" | "egg" | "drop";

export interface BotFamily {
  /** Display name of the model family. */
  label: string;
  /** Body colour (the family colour). */
  base: string;
  shape: BotShape;
  /** Eye colour; light eyes on dark bodies. */
  eye: string;
}

/** The one body colour of every MatchLab agent bot (NVIDIA-green family). */
export const AGENT_GREEN = "#76b900";
const AGENT_EYE = "#17220a";

export const BOT_FAMILIES = {
  /** MatchLab orchestrator and every Nemotron step. */
  nemotron: { label: "NVIDIA Nemotron", base: AGENT_GREEN, shape: "squircle", eye: AGENT_EYE },
  /** Specialist A, triage (Qwen3-8B). */
  qwenTriage: { label: "Qwen3-8B triage", base: AGENT_GREEN, shape: "flower", eye: AGENT_EYE },
  /** Specialist B, eligibility judge (Qwen3-32B). */
  qwenJudge: { label: "Qwen3-32B eligibility judge", base: AGENT_GREEN, shape: "trefoil", eye: AGENT_EYE },
  /** The same two specialists when they run on the Nemotron 3.5 Lightning stand-in (no specialist URL). */
  lightningTriage: { label: "Triage (Nemotron 3.5 Lightning)", base: AGENT_GREEN, shape: "flower", eye: AGENT_EYE },
  lightningJudge: { label: "Eligibility judge (Nemotron 3.5 Lightning)", base: AGENT_GREEN, shape: "trefoil", eye: AGENT_EYE },
  /** Comparison bots for /eval. */
  claude: { label: "Claude", base: "#d97757", shape: "burst", eye: "#2a130b" },
  gpt: { label: "GPT", base: "#3b3b3f", shape: "egg", eye: "#f4f4f5" },
  deepseek: { label: "DeepSeek", base: "#4d6bfe", shape: "drop", eye: "#0b1440" },
} as const satisfies Record<string, BotFamily>;

export type BotFamilyId = keyof typeof BOT_FAMILIES;

/** Job accessories per agent role (the eval's comparison bots and the Nemotron check bots have none). */
export function accessoriesFor(role: "orchestrator" | "triage" | "judge" | "nemotron" | "comparison"): ("jacket" | "quiff" | "glasses" | "hardHat" | "judgeWig")[] {
  if (role === "orchestrator") return ["jacket", "quiff", "glasses"];
  if (role === "triage") return ["hardHat"];
  if (role === "judge") return ["judgeWig"];
  return [];
}

/** Honest bot for a specialist: Qwen colours only when the fine-tuned endpoint ran, else the Lightning stand-in. */
export function specialistFamily(kind: "triage" | "judge", model?: string): BotFamilyId {
  const standin = !model || /nemotron|lightning/i.test(model);
  return kind === "triage" ? (standin ? "lightningTriage" : "qwenTriage") : standin ? "lightningJudge" : "qwenJudge";
}

export type BotState = "idle" | "thinking" | "done" | "disagree";

/** Verdict colours of the done badge (shared with the orb trace, so the two read the same). */
export const BOT_TONES = {
  eligible: ORB_COLORS.eligible.core,
  excluded: ORB_COLORS.excluded.core,
  notRelevant: ORB_COLORS.notRelevant.core,
  error: ORB_COLORS.error.core,
  disagree: ORB_COLORS.disagree.core,
} as const;

export type BotTone = keyof typeof BOT_TONES;

/** Rendered box sizes (px). The body fills about 66 % of the box; the rest is room for the hop and the shadow. */
export const BOT_SIZES = {
  /** Inline next to a line of text (header pill, chat "thinking"). */
  inline: 28,
  /** Agent list rows, trace columns. */
  list: 40,
  /** Right panel, trace orchestrator. */
  panel: 96,
  /** Landing hero, deck. */
  hero: 160,
} as const;

export const BOT_TIMINGS = {
  breatheMs: 4200,
  lookMs: 9000,
  blinkMs: 5600,
  hopMs: 980,
  pulseMs: 1600,
} as const;

/** Mix two #rrggbb colours (t = 0 -> a, 1 -> b). */
export function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const [x, y] = [p(a), p(b)];
  return `#${x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, "0")).join("")}`;
}

/** Body colour: always the family colour. Verdicts and disagreements show as badges (badgeColor), never on the body. */
export function botColor(family: BotFamilyId, _state?: BotState, _tone?: BotTone): string {
  return BOT_FAMILIES[family].base;
}

/** Badge colour for a state, or null when the state has no badge (idle, thinking, done without a tone). */
export function badgeColor(state: BotState, tone?: BotTone): string | null {
  if (state === "disagree") return BOT_TONES.disagree;
  if (state === "done" && tone) return BOT_TONES[tone];
  return null;
}

/** Shading stops for a body colour: lit top-left, base in the middle, shaded rim bottom-right. */
export function botShades(color: string) {
  return { light: mixHex(color, "#ffffff", 0.42), base: color, deep: mixHex(color, "#000000", 0.36) };
}
