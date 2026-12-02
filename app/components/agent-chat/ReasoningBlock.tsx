"use client";
/** Collapsible "Thinking" block in the chat: live phases with agent avatars while the agents work, one line when done. */
import { useEffect, useState } from "react";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { Orb } from "./Orb";
import { ORB } from "./tokens";
import { phases, workSummary, type Phase } from "./reasoning";

const TINT: Record<Phase["agent"], string> = {
  orchestrator: ORB.orchestrator,
  nemotron: ORB.orchestrator,
  reader: ORB.orchestrator,
  retrieval: "var(--ml-ink-subtle)",
  triage: ORB.triage,
  judge: ORB.judge,
};

function dotColor(d: NonNullable<Phase["fan"]>[number]) {
  if (d.status === "running") return "color-mix(in oklab, var(--ac-ink) 18%, transparent)";
  if (d.status === "error") return ORB.excluded;
  if (d.status === "unclear") return ORB.unclear;
  return d.verdict ? ORB[d.verdict] : ORB.not_relevant;
}

const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);

export function ReasoningBlock({ steps, running, elapsedMs }: { steps: AgentStep[]; running: boolean; elapsedMs: number }) {
  const [open, setOpen] = useState(true);
  // Auto-collapse to one line when the work is done; the nurse can expand it again.
  useEffect(() => { setOpen(running); }, [running]);
  const list = phases(steps);
  const sum = workSummary(steps, elapsedMs);
  return (
    <div className="ac-in w-full max-w-[680px]">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex items-center gap-[10px] rounded-full py-[4px] pl-[2px] pr-[10px] text-left text-[15px] text-[var(--ac-sub)] transition-colors duration-150 hover:text-[var(--ac-ink)]">
        <Orb tint={ORB.orchestrator} size={22} thinking={running} />
        {running ? (
          <span className="tnum">Thinking · {(elapsedMs / 1000).toFixed(1)} s</span>
        ) : (
          <span className="tnum">Worked for {sum.seconds.toFixed(1)} s · {sum.agents} agents · {usd(sum.costUsd)} <span className="text-[var(--ac-faint)]">- {open ? "hide" : "show"} reasoning</span></span>
        )}
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={`transition-transform duration-200 ${open ? "rotate-180" : ""}`}><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && list.length > 0 && (
        <ol className="ml-[12px] mt-[6px] flex flex-col gap-[9px] border-l border-[var(--ac-line)] pb-[4px] pl-[18px]">
          {list.map((p) => (
            <li key={p.key} className="ac-in">
              <div className="flex items-center gap-[9px] text-[14.5px] leading-snug">
                <span className={`h-[10px] w-[10px] shrink-0 rounded-full ${p.status === "running" ? "pulse-dot" : ""}`} style={{ background: p.status === "error" ? ORB.excluded : TINT[p.agent] }} aria-hidden />
                <span className={p.status === "running" ? "text-[var(--ac-ink)]" : "text-[var(--ac-sub)]"}>{p.label}</span>
              </div>
              {p.fan && p.fan.length > 0 && (
                <div className="ml-[19px] mt-[6px] flex flex-wrap items-center gap-[5px]" aria-label={`${p.fan.length} subagents`}>
                  {p.fan.map((d) => (
                    <span key={d.id} title={`${d.id}${d.title ? `: ${d.title}` : ""}`} className={`h-[9px] w-[9px] rounded-full transition-colors duration-300 ${d.status === "running" ? "pulse-dot" : ""}`} style={{ background: dotColor(d) }} />
                  ))}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
