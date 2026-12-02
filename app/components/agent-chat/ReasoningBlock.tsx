"use client";
/**
 * Collapsible "Thinking" block in the chat: one line per phase of the orchestrator's chat event contract
 * (engine/orchestrator/events.ts: read_document -> retrieve -> triage_fanout -> judge_fanout -> deep_check -> done),
 * with the inline subagent fan-out, while the agents work; one line when done.
 */
import { useEffect, useState } from "react";
import { eventsFor, type AgentEvent } from "@/engine/orchestrator/events";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { MiniFanout } from "@/app/components/agent-trace";
import { Orb } from "./Orb";
import { ORB } from "./tokens";
import { workSummary } from "./reasoning";

const FANOUT = new Set<AgentEvent["step"]>(["triage_fanout", "judge_fanout", "deep_check"]);
const DOT: Record<AgentEvent["step"], string> = {
  read_document: ORB.orchestrator,
  retrieve: "var(--ml-ink-subtle)",
  triage_fanout: ORB.triage,
  judge_fanout: ORB.judge,
  deep_check: ORB.orchestrator,
  done: ORB.orchestrator,
};

const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);

export function ReasoningBlock({ steps, running, elapsedMs }: { steps: AgentStep[]; running: boolean; elapsedMs: number }) {
  const [open, setOpen] = useState(true);
  // Auto-collapse to one line when the work is done; the nurse can expand it again.
  useEffect(() => { setOpen(running); }, [running]);
  const events = eventsFor(steps);
  const plan = [...steps].reverse().find((s) => s.step === "plan");
  const sum = workSummary(steps, elapsedMs);
  return (
    <div className="ac-in w-full max-w-[680px]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-[10px] rounded-full py-[4px] pl-[2px] pr-[10px] text-left text-[15px] text-[var(--ac-sub)] transition-colors duration-150 hover:text-[var(--ac-ink)]">
        <Orb tint={ORB.orchestrator} family="nemotron" size={22} thinking={running} />
        {running ? (
          <span className="tnum">Thinking · {(elapsedMs / 1000).toFixed(1)} s</span>
        ) : (
          <span className="tnum">Worked for {sum.seconds.toFixed(1)} s · {sum.agents} agents · {usd(sum.costUsd)} <span className="text-[var(--ac-faint)]">- {open ? "hide" : "show"} reasoning</span></span>
        )}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && (plan || events.length > 0) && (
        <ol className="ml-[12px] mt-[6px] flex flex-col gap-[9px] border-l border-[var(--ac-line)] pb-[4px] pl-[18px]" aria-live="polite">
          {plan && (
            <li className="ac-in flex items-center gap-[9px] text-[14.5px] leading-snug">
              <span className={`h-[10px] w-[10px] shrink-0 rounded-full ${plan.status === "running" ? "pulse-dot" : ""}`} style={{ background: ORB.orchestrator }} aria-hidden />
              <span className="text-[var(--ac-sub)]">{plan.status === "running" ? "Planning the screening" : plan.mode === "advisory" ? "Planned: specialists advise, Nemotron decides" : "Planned the screening"}</span>
            </li>
          )}
          {events.map((e) => (
            <li key={e.step} className="ac-in">
              <div className="flex items-center gap-[9px] text-[14.5px] leading-snug">
                <span className={`h-[10px] w-[10px] shrink-0 rounded-full ${e.status === "running" ? "pulse-dot" : ""}`} style={{ background: e.status === "error" ? ORB.excluded : DOT[e.step] }} aria-hidden />
                <span className={e.status === "running" ? "text-[var(--ac-ink)]" : "text-[var(--ac-sub)]"}>{e.label}</span>
              </div>
              {FANOUT.has(e.step) && e.agents.length > 1 && <MiniFanout event={e} size={12} max={12} className="ml-[19px] mt-[6px]" />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
