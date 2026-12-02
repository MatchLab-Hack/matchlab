/** Agent chat design tokens (light, calm). Orb tints follow VISION.md: orchestrator NVIDIA green, specialists own tints. */
import type { BotFamilyId } from "../agent-bot/tokens";

/** Orb tints from the shared tokens (app/design-tokens.css); the orchestrator is NVIDIA green. */
export const ORB = {
  orchestrator: "var(--ml-nv)",
  triage: "var(--ml-slate)",
  judge: "var(--ml-mauve)",
  eligible: "var(--ml-met)",
  excluded: "var(--ml-viol)",
  not_relevant: "var(--ml-ink-subtle)",
  unclear: "var(--ml-copper)",
} as const;

export type AgentId = "orchestrator" | "triage" | "judge";

/** `bot`: the avatar with MATCHLAB_BOTS=on (the chat's specialists run on the Lightning stand-in, so Lightning bots). */
export const AGENTS: { id: AgentId; name: string; model: string; role: string; tint: string; bot: BotFamilyId }[] = [
  { id: "orchestrator", name: "MatchLab", model: "NVIDIA Nemotron 3.5 Super VL", role: "Orchestrator: plans, checks every criterion, talks to you", tint: ORB.orchestrator, bot: "nemotron" },
  { id: "triage", name: "Triage specialist", model: "Nemotron 3.5 Lightning (stand-in for the fine-tuned Qwen3-8B on Modal)", role: "Sorts each trial: relevant vs not relevant", tint: ORB.triage, bot: "lightningTriage" },
  { id: "judge", name: "Eligibility judge", model: "Nemotron 3 Super 120B, thinking off", role: "Decides eligible vs excluded", tint: ORB.judge, bot: "lightningJudge" },
];

export const VERDICT_LABEL = { eligible: "Likely eligible", excluded: "Excluded", not_relevant: "Not relevant", unclear: "Unclear, please check" } as const;

export const STORAGE_KEY = "matchlab.agentChat.v1";

/**
 * Stage-friendly demo patients (TREC CT 2022 demo set), picked because a real hybrid-mode screening gives clear
 * "likely eligible" trials plus at least one other verdict. Same ids as the Screen page examples.
 */
export const DEMO_PATIENTS: { id: string; label: string }[] = [
  { id: "50", label: "70-year-old man with progressive memory loss" },
  { id: "12", label: "47-year-old man with chronic cough and dyspnea" },
  { id: "30", label: "47-year-old woman with knee pain" },
  { id: "44", label: "48-year-old man with heartburn and acid reflux" },
];
