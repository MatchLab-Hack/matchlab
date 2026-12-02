/**
 * MatchLab orb language: one source of truth for the Agent trace, the agent chat, the landing page,
 * the demo video and the slide deck. Plain values only (no React), so any renderer can import them.
 *
 * Orchestrator = large NVIDIA-green orb (Nemotron). Specialists = small orbs in their own tint that fly out
 * to their trial (fan-out) and send a pulse back (fan-in). Done orbs take the verdict colour; a disagreement
 * with Nemotron turns amber with a "?".
 */

export const ORB_COLORS = {
  /** NVIDIA green: the orchestrator and every Nemotron step (deep check). */
  nemotron: { core: "#76b900", light: "#c7f06a", deep: "#3f6b00", glow: "rgba(118,185,0,0.42)" },
  /** Specialist A: triage (Qwen3-8B, relevant vs not). */
  triage: { core: "#1aa3c4", light: "#9be7f7", deep: "#0b5f75", glow: "rgba(26,163,196,0.38)" },
  /** Specialist B: eligibility judge (Qwen3-32B, eligible vs excluded). */
  judge: { core: "#7a5af8", light: "#cfc2ff", deep: "#4320b8", glow: "rgba(122,90,248,0.38)" },
  /** Verdicts (match the app's met / violated / unclear palette). */
  eligible: { core: "#1f9d61", light: "#a7ebc8", deep: "#0f5c38", glow: "rgba(31,157,97,0.38)" },
  excluded: { core: "#d0453b", light: "#f8b9b3", deep: "#8a1f18", glow: "rgba(208,69,59,0.36)" },
  notRelevant: { core: "#a3acb9", light: "#e6e9ee", deep: "#6b7585", glow: "rgba(107,117,133,0.22)" },
  disagree: { core: "#e8a317", light: "#fde3a0", deep: "#8a5600", glow: "rgba(232,163,23,0.42)" },
  error: { core: "#c3c8d0", light: "#f2f3f5", deep: "#8a919c", glow: "rgba(138,145,156,0.18)" },
} as const;

export type OrbTone = keyof typeof ORB_COLORS;

export const ORB_SIZES = {
  orchestrator: 84,
  specialist: 26,
  deep: 30,
  /** Hit area around small orbs (pointer + keyboard focus). */
  hit: 40,
} as const;

export const ORB_TIMINGS = {
  /** Fly-out from the orchestrator to the trial slot. */
  spawnMs: 520,
  /** Delay between siblings in a fan-out. */
  staggerMs: 45,
  /** Colour settle when a verdict lands. */
  settleMs: 320,
  /** One breath of the thinking pulse. */
  pulseMs: 1600,
  /** Fan-in pulse travelling back to the orchestrator. */
  returnMs: 700,
  /** Line draw for fan-out connections. */
  lineMs: 460,
} as const;

/** Curves (CSS cubic-bezier). Same ease-out as the app's --ease-out. */
export const ORB_EASING = {
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  inOut: "cubic-bezier(0.77, 0, 0.175, 1)",
  spring: "cubic-bezier(0.34, 1.36, 0.64, 1)",
} as const;

/** Glass orb fill: a soft light spot top-left over the core colour, darker rim bottom-right. */
export function orbBackground(tone: OrbTone): string {
  const c = ORB_COLORS[tone];
  return `radial-gradient(circle at 32% 28%, rgba(255,255,255,0.95) 0%, ${c.light} 22%, ${c.core} 62%, ${c.deep} 100%)`;
}

/** Tone-independent glass highlight, layered over a solid core colour (so colour changes can transition). */
export const ORB_HIGHLIGHT = "radial-gradient(circle at 32% 28%, rgba(255,255,255,0.92) 0%, rgba(255,255,255,0.4) 24%, rgba(255,255,255,0) 58%), radial-gradient(circle at 70% 78%, rgba(0,0,0,0.16) 0%, rgba(0,0,0,0) 60%)";

/** Outer glow + inner rim, for box-shadow. */
export function orbShadow(tone: OrbTone, strength = 1): string {
  const c = ORB_COLORS[tone];
  return `0 0 ${Math.round(18 * strength)}px ${Math.round(2 * strength)}px ${c.glow}, inset 0 -2px 6px rgba(0,0,0,0.18), inset 0 1px 2px rgba(255,255,255,0.7)`;
}

/** Tone of a specialist or deep-check orb from its state. */
export function toneFor(p: { agent: "orchestrator" | "triage" | "judge" | "nemotron" | string; status: string; verdict?: "eligible" | "excluded" | "not_relevant"; disagree?: boolean }): OrbTone {
  if (p.status === "error") return "error";
  if (p.disagree) return "disagree";
  if (p.agent === "orchestrator") return "nemotron";
  if (p.status === "running") return p.agent === "triage" ? "triage" : p.agent === "judge" ? "judge" : "nemotron";
  if (p.agent === "triage") return p.verdict === "not_relevant" ? "notRelevant" : "triage";
  if (p.verdict === "eligible") return "eligible";
  if (p.verdict === "excluded") return "excluded";
  return "notRelevant";
}

export const ORB_LABELS = {
  orchestrator: "Nemotron 3.5 Super VL orchestrator",
  triage: "Triage specialist",
  judge: "Eligibility judge",
  nemotron: "Nemotron criterion check",
} as const;
