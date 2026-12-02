"use client";
/**
 * Agent trace card: the orb stage plus the phase strip and the orchestrator's own words.
 * Props API (stable, data in): trace = TraceStep[] (streamed or final), done = run finished,
 * elapsedMs = live client timer while running, costUsd = final total (else summed from the trace).
 */
import { useMemo } from "react";
import { Card, Spinner, StatusIcon } from "../ui";
import { buildTraceModel, specialistModelsLine, type Phase, type TraceStep } from "./model";
import OrbStage from "./orbs/OrbStage";
import { ORB_COLORS } from "./orbs/tokens";

export type AgentTraceProps = { trace: TraceStep[]; done?: boolean; elapsedMs?: number; costUsd?: number; className?: string };

const usd = (x: number) => (x === 0 ? "$0" : x < 0.1 ? `$${x.toPrecision(3)}` : `$${x.toFixed(3)}`);

function PhaseChip({ p }: { p: Phase }) {
  const pending = p.status === "pending";
  return (
    <li className={`flex min-w-0 items-start gap-2.5 transition-opacity duration-300 ${pending ? "opacity-40" : ""}`}>
      <span className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition-colors duration-300 ${p.status === "done" ? "bg-met text-white" : p.status === "running" ? "bg-accent text-white" : p.status === "error" ? "bg-viol text-white" : p.status === "unclear" ? "bg-unc text-white" : "bg-ink/[0.08]"}`}>
        {p.status === "done" ? <StatusIcon status="met" size={12} /> : p.status === "running" ? <Spinner size={12} /> : p.status === "error" ? <StatusIcon status="violated" size={12} /> : p.status === "unclear" ? <StatusIcon status="unclear" size={12} /> : null}
      </span>
      <div className="min-w-0">
        <p className="whitespace-nowrap text-[0.9rem] font-medium text-ink">{p.label}{p.count ? <span className="tnum font-normal text-muted"> x{p.count}</span> : null}</p>
        <p className="tnum whitespace-nowrap text-[0.8rem] text-muted">{p.status === "running" ? "working" : p.ms !== undefined ? `${(p.ms / 1000).toFixed(1)} s · ${usd(p.costUsd)}` : " "}</p>
      </div>
    </li>
  );
}

export default function AgentTrace({ trace, done = false, elapsedMs, costUsd, className = "" }: AgentTraceProps) {
  const m = useMemo(() => buildTraceModel(trace, { done }), [trace, done]);
  const tri = m.rows.filter((r) => r.triage).length;
  const jud = m.rows.filter((r) => r.judge).length;
  const unclear = m.rows.filter((r) => r.disagree).length;
  const specModels = specialistModelsLine(m.rows);
  const secs = ((done ? m.elapsedMs : elapsedMs ?? m.elapsedMs) / 1000).toFixed(1);
  return (
    <Card className={`fade-up overflow-hidden ${className}`} aria-label="Agent trace" role="region">
      <div className="flex flex-wrap items-baseline justify-between gap-x-8 gap-y-2 px-7 pt-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2.5 text-[1.2rem] font-semibold">
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: ORB_COLORS.nemotron.core, boxShadow: `0 0 8px ${ORB_COLORS.nemotron.glow}` }} aria-hidden />
            Agent trace
            {m.advisory && (
              <span className="ml-1.5 inline-flex items-center gap-2 rounded-full px-3 py-1 text-[0.85rem] font-semibold leading-none" style={{ background: "rgba(118,185,0,0.12)", color: ORB_COLORS.nemotron.deep }}>
                Specialists advise, Nemotron decides
              </span>
            )}
          </h2>
          <p className="mt-1 text-[0.95rem] text-muted">
            {m.advisory
              ? `Nemotron checks ${tri || "the top"} trials criterion by criterion and gives every verdict; at the same time ${tri ? `${tri} triage${jud ? ` and ${jud} eligibility-judge` : ""}` : "the"} subagents review the same trials and flag doubts.`
              : `Nemotron orchestrates ${tri || "the"} triage${jud ? ` and ${jud} eligibility-judge` : ""} subagents in parallel, then checks the top trials criterion by criterion.`}
            {specModels && ` Specialists run on ${specModels}.`}
          </p>
        </div>
        <div className="tnum flex items-baseline gap-6 text-right">
          {unclear > 0 && <span className="rounded-full bg-unc-soft px-3 py-1 text-[0.85rem] font-semibold text-unc">{unclear} unclear, please check</span>}
          <span className="text-[1.5rem] font-semibold text-ink">{secs} s</span>
          <span className="text-[1.05rem] font-medium text-muted">{usd(costUsd ?? m.totalCostUsd)}</span>
        </div>
      </div>
      <div className="px-4 pt-3">
        <OrbStage model={m} />
      </div>
      <ol className="grid grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] gap-4 border-t border-line px-7 py-5">
        {m.phases.map((p) => <PhaseChip key={p.step} p={p} />)}
      </ol>
      {(m.orchestrator.answer || m.orchestrator.plan) && (
        <div className="border-t border-line px-7 py-5">
          <p className="text-[0.85rem] font-medium text-muted">{m.orchestrator.answer ? "Orchestrator summary" : "Orchestrator plan"}</p>
          <p className="mt-1.5 max-w-[80rem] text-[1.02rem] leading-relaxed text-ink">{m.orchestrator.answer ?? m.orchestrator.plan}</p>
        </div>
      )}
    </Card>
  );
}
