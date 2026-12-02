/** Agent chat design tokens (light, calm). Orb tints follow VISION.md: orchestrator NVIDIA green, specialists own tints. */
export const ORB = {
  orchestrator: "#76b900",
  triage: "#16a3b8",
  judge: "#7b61ff",
  eligible: "#22a06b",
  excluded: "#e5484d",
  not_relevant: "#a3a8b0",
  unclear: "#f5a524",
} as const;

export type AgentId = "orchestrator" | "triage" | "judge";

export const AGENTS: { id: AgentId; name: string; model: string; role: string; tint: string }[] = [
  { id: "orchestrator", name: "MatchLab", model: "NVIDIA Nemotron 3.5 Super VL", role: "Orchestrator: plans, checks every criterion, talks to you", tint: ORB.orchestrator },
  { id: "triage", name: "Triage specialist", model: "Qwen3-8B fine-tuned", role: "Sorts each trial: relevant vs not relevant", tint: ORB.triage },
  { id: "judge", name: "Eligibility judge", model: "Qwen3-32B fine-tuned", role: "Decides eligible vs excluded", tint: ORB.judge },
];

export const VERDICT_LABEL = { eligible: "Likely eligible", excluded: "Excluded", not_relevant: "Not relevant", unclear: "Unclear, please check" } as const;

export const STORAGE_KEY = "matchlab.agentChat.v1";
