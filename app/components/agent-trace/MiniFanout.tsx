"use client";
/**
 * Inline mini fan-out for the agent chat's reasoning block: one small orb per subagent of a phase, in its model
 * family's colour while it works, the verdict colour when done, amber with "?" on a disagreement.
 * Data in, no global state: <MiniFanout event={agentEvent} />.
 */
import type { AgentEvent, AgentEventAgent } from "@/engine/orchestrator/events";
import { ORB_COLORS, ORB_HIGHLIGHT, type OrbTone } from "./orbs/tokens";
import { AgentBot } from "../agent-bot/AgentBot";
import { useBots } from "../agent-bot/flag";
import { accessoriesFor, specialistFamily, type BotFamilyId, type BotState, type BotTone } from "../agent-bot/tokens";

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

/** Bot avatar for one subagent (MATCHLAB_BOTS=on): honest family, job accessory, state from its status / verdict. */
function MiniBot({ a, size }: { a: AgentEventAgent; size: number }) {
  const role = a.role === "triage" || a.role === "judge" ? a.role : "nemotron";
  const family: BotFamilyId = role === "nemotron" ? "nemotron" : specialistFamily(role, a.model);
  const tone: BotTone | undefined = a.status === "error" ? "error" : a.verdict === "eligible" && role !== "triage" ? "eligible" : a.verdict === "excluded" && role !== "triage" ? "excluded" : a.verdict === "not_relevant" ? "notRelevant" : undefined;
  const state: BotState = a.status === "unclear" ? "disagree" : a.status === "running" ? "thinking" : tone ? "done" : "idle";
  return <AgentBot family={family} size={size} state={state} tone={tone} seed={a.id} accessories={accessoriesFor(role)} />;
}

export function MiniFanout({ event, size = 14, max = 12, className = "", bots: botsProp }: { event: AgentEvent; size?: number; max?: number; className?: string; /** default: the MATCHLAB_BOTS flag */ bots?: boolean }) {
  const botsFlag = useBots();
  const bots = botsProp ?? botsFlag;
  const shown = event.agents.slice(0, max);
  const more = event.agents.length - shown.length;
  if (bots) {
    const s = Math.round(size * 1.7);
    return (
      <span className={`inline-flex items-center gap-0.5 align-middle ${className}`} role="img" aria-label={event.label}>
        <AgentBot family="nemotron" size={s + 6} seed="orchestrator" accessories={accessoriesFor("orchestrator")} state={event.status === "running" ? "thinking" : "idle"} />
        <span className="mx-1 h-px w-3 shrink-0 bg-line" aria-hidden />
        {shown.map((a) => <MiniBot key={a.id} a={a} size={s} />)}
        {more > 0 && <span className="ml-1 text-[0.8rem] text-muted">+{more}</span>}
      </span>
    );
  }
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
