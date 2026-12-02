"use client";
/**
 * Inline mini fan-out for the agent chat's reasoning block: one small orb per subagent of a phase, in its model
 * family's colour while it works, the verdict colour when done, amber with "?" on a disagreement.
 * Data in, no global state: <MiniFanout event={agentEvent} />.
 */
import type { AgentEvent, AgentEventAgent } from "@/engine/orchestrator/events";
import { ORB_COLORS, ORB_HIGHLIGHT, type OrbTone } from "./orbs/tokens";

/** Family colours: Nemotron = NVIDIA green; Qwen = violet (triage) / indigo (judge). */
export const FAMILY_TINT = { nemotron: ORB_COLORS.nemotron.core, qwenTriage: "#8b5cf6", qwenJudge: "#4f46e5" } as const;

function tint(a: AgentEventAgent): { bg: string; glow?: string; q?: boolean } {
  if (a.status === "unclear") return { bg: ORB_COLORS.disagree.core, glow: ORB_COLORS.disagree.glow, q: true };
  if (a.status === "error") return { bg: ORB_COLORS.error.core };
  if (a.status === "running") return { bg: a.family === "qwen" ? (a.role === "judge" ? FAMILY_TINT.qwenJudge : FAMILY_TINT.qwenTriage) : FAMILY_TINT.nemotron, glow: a.family === "qwen" ? "rgba(122,90,248,0.35)" : ORB_COLORS.nemotron.glow };
  const tone: OrbTone = a.verdict === "eligible" ? "eligible" : a.verdict === "excluded" ? (a.role === "triage" ? "triage" : "excluded") : "notRelevant";
  if (a.role === "triage" && a.verdict !== "not_relevant") return { bg: a.family === "qwen" ? FAMILY_TINT.qwenTriage : FAMILY_TINT.nemotron };
  return { bg: ORB_COLORS[tone].core };
}

const VERDICT = { eligible: "eligible", excluded: "excluded", not_relevant: "not relevant" } as const;

export function MiniFanout({ event, size = 14, max = 12, className = "" }: { event: AgentEvent; size?: number; max?: number; className?: string }) {
  const shown = event.agents.slice(0, max);
  const more = event.agents.length - shown.length;
  return (
    <span className={`inline-flex items-center gap-1.5 align-middle ${className}`} role="img" aria-label={event.label}>
      <span className="shrink-0 rounded-full" style={{ width: size + 4, height: size + 4, backgroundColor: ORB_COLORS.nemotron.core, backgroundImage: ORB_HIGHLIGHT, boxShadow: `0 0 8px ${ORB_COLORS.nemotron.glow}` }} />
      <span className="h-px w-3 shrink-0 bg-line" aria-hidden />
      {shown.map((a) => {
        const t = tint(a);
        const tip = [a.nctId, a.verdict ? (a.role === "triage" ? (a.verdict === "not_relevant" ? "not relevant" : "relevant") : VERDICT[a.verdict]) : a.status, a.ms !== undefined ? `${(a.ms / 1000).toFixed(1)} s` : "", a.costUsd ? `$${a.costUsd.toFixed(5)}` : ""].filter(Boolean).join(" · ");
        return (
          <span key={a.id} title={tip} className={`relative inline-flex shrink-0 items-center justify-center rounded-full text-[9px] font-bold leading-none text-white transition-colors duration-300 ${a.status === "running" ? "motion-safe:animate-pulse" : ""}`}
            style={{ width: size, height: size, backgroundColor: t.bg, backgroundImage: ORB_HIGHLIGHT, boxShadow: t.glow ? `0 0 6px ${t.glow}` : undefined }}>
            {t.q ? "?" : null}
          </span>
        );
      })}
      {more > 0 && <span className="text-[0.8rem] text-muted">+{more}</span>}
    </span>
  );
}
