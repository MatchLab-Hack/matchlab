/** Agent chat design tokens (light, calm). Orb tints follow VISION.md: orchestrator NVIDIA green, specialists own tints. */
/** Verdict colours come from the landing tokens (met / viol / unc); the orchestrator stays NVIDIA green. */
export const ORB = {
  orchestrator: "#76b900",
  triage: "#5f87a3",
  judge: "#8a6a9a",
  eligible: "#6d8352",
  excluded: "#c35e49",
  not_relevant: "#a5a29c",
  unclear: "#cc9c42",
} as const;

export type AgentId = "orchestrator" | "triage" | "judge";

export const AGENTS: { id: AgentId; name: string; model: string; role: string; tint: string }[] = [
  { id: "orchestrator", name: "MatchLab", model: "NVIDIA Nemotron 3.5 Super VL", role: "Orchestrator: plans, checks every criterion, talks to you", tint: ORB.orchestrator },
  { id: "triage", name: "Triage specialist", model: "Qwen3-8B fine-tuned", role: "Sorts each trial: relevant vs not relevant", tint: ORB.triage },
  { id: "judge", name: "Eligibility judge", model: "Qwen3-32B fine-tuned", role: "Decides eligible vs excluded", tint: ORB.judge },
];

export const VERDICT_LABEL = { eligible: "Likely eligible", excluded: "Excluded", not_relevant: "Not relevant", unclear: "Unclear, please check" } as const;

export const STORAGE_KEY = "matchlab.agentChat.v1";
