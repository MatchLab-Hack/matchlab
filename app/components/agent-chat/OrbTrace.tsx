"use client";
/**
 * Live orb view of the agent's work (placeholder with the same inputs as the orchestrator's agent-trace component:
 * trials + trace steps). The large green orb is the orchestrator; small orbs are the trials, tinted by verdict;
 * specialist orbs fly out to a trial while they work and flow back when done.
 */
import { useEffect, useState } from "react";
import type { MatchTrial } from "@/engine";
import type { TraceStep } from "@/engine/agent-chat";
import { ORB, VERDICT_LABEL } from "./tokens";
import { AgentBot } from "../agent-bot/AgentBot";
import { useBots } from "../agent-bot/flag";
import { accessoriesFor } from "../agent-bot/tokens";

const W = 340, H = 214, CX = W / 2, CY = H / 2 - 4;

function positions(n: number) {
  return Array.from({ length: n }, (_, i) => {
    const a = -Math.PI / 2 + (i * 2 * Math.PI) / Math.max(1, n);
    return { x: CX + Math.cos(a) * 128, y: CY + Math.sin(a) * 70 };
  });
}

function Flight({ to, tint, done }: { to: { x: number; y: number }; tint: string; done: boolean }) {
  const [out, setOut] = useState(false);
  useEffect(() => { const r = requestAnimationFrame(() => setOut(true)); return () => cancelAnimationFrame(r); }, []);
  const there = out && !done;
  return (
    <g className="ac-fly" style={{ transform: there ? `translate(${to.x - CX}px, ${to.y - CY}px)` : "translate(0px, 0px)", opacity: done ? 0 : 1 }}>
      <circle cx={CX} cy={CY} r={6.5} style={{ fill: tint }} />
      <circle cx={CX} cy={CY} r={6.5} fill="none" style={{ stroke: tint }} strokeOpacity=".5" className="ac-halo" />
    </g>
  );
}

export function OrbTrace({ trials, trace, focus, thinking, level = 0 }: { trials: MatchTrial[]; trace: TraceStep[]; focus?: string; thinking?: boolean; level?: number }) {
  const bots = useBots();
  const shown = trials.slice(0, 8);
  const pos = positions(shown.length);
  // Latest state per trial from the trace (re-runs can flip a trial to "unclear").
  const state = new Map<string, TraceStep>();
  // Hypothetical (what-if) results never recolour the real trial; they only show as activity.
  // Read steps carry no verdict, so the last real verdict (e.g. "unclear" after a disagreement) stays visible.
  for (const s of trace) {
    if (!s.trialId) continue;
    const prev = state.get(s.trialId)?.verdict;
    state.set(s.trialId, { ...s, verdict: s.step === "what_if" ? prev : (s.verdict ?? prev) });
  }
  const flights = trace
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => s.agent === "specialist" || s.step === "what_if" || s.step === "recheck_criteria")
    .reduce((m, { s, i }) => { m.set(`${s.step}:${s.trialId}:${s.startedMs}`, { s, i }); return m; }, new Map<string, { s: TraceStep; i: number }>());
  const r0 = 26 + Math.min(0.2, level) * 30;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full" role="img" aria-label="Agent trace: orchestrator and trial orbs">
      <defs>
        <radialGradient id="ac-core" cx="36%" cy="30%" r="75%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="28%" stopColor="#c9ccd3" />
          <stop offset="70%" style={{ stopColor: ORB.orchestrator }} />
          <stop offset="100%" stopColor="#0b0c0e" />
        </radialGradient>
        <radialGradient id="ac-glow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" style={{ stopColor: ORB.orchestrator, stopOpacity: 0.45 }} />
          <stop offset="100%" style={{ stopColor: ORB.orchestrator, stopOpacity: 0 }} />
        </radialGradient>
      </defs>
      {shown.map((t, i) => (
        <line key={`l-${t.nctId}`} x1={CX} y1={CY} x2={pos[i].x} y2={pos[i].y} stroke="#ffffff" strokeOpacity={t.nctId === focus ? 0.28 : 0.08} strokeWidth={t.nctId === focus ? 1.4 : 1} strokeDasharray={t.nctId === focus ? undefined : "2 4"} />
      ))}
      <circle cx={CX} cy={CY} r={r0 * 2.1} fill="url(#ac-glow)" />
      {bots ? (
        // MATCHLAB_BOTS=on: the orchestrator bot (with its accessories) in place of the green orb
        <foreignObject x={CX - r0 * 1.5} y={CY - r0 * 1.5} width={r0 * 3} height={r0 * 3}>
          <AgentBot family="nemotron" size={Math.round(r0 * 3)} state={thinking ? "thinking" : "idle"} seed="orchestrator" accessories={accessoriesFor("orchestrator")} />
        </foreignObject>
      ) : (
        <>
          <g className={thinking ? "ac-orb-think" : ""} style={{ transformOrigin: `${CX}px ${CY}px` }}>
            <circle cx={CX} cy={CY} r={r0} fill="url(#ac-core)" />
          </g>
          {thinking && <circle cx={CX} cy={CY} r={r0} fill="none" style={{ stroke: ORB.orchestrator }} strokeOpacity=".6" className="ac-halo" />}
        </>
      )}
      {shown.map((t, i) => {
        const s = state.get(t.nctId);
        const v = s?.verdict === "unclear" ? "unclear" : (s?.verdict ?? t.verdict);
        const running = s?.status === "running";
        const tint = ORB[v];
        const isFocus = t.nctId === focus;
        return (
          <g key={t.nctId}>
            <title>{`${t.nctId}: ${VERDICT_LABEL[v]} · confidence ${Math.round(t.score * 100)}%${s ? ` · ${s.summary}${s.costUsd ? ` · $${s.costUsd.toFixed(4)}` : ""}${s.endedMs > s.startedMs ? ` · ${((s.endedMs - s.startedMs) / 1000).toFixed(1)} s` : ""}` : ""}`}</title>
            {isFocus && <circle cx={pos[i].x} cy={pos[i].y} r={15} fill="none" stroke="#ffffff" strokeOpacity=".55" strokeWidth="1.2" />}
            <circle cx={pos[i].x} cy={pos[i].y} r={10} style={{ fill: tint }} />
            <circle cx={pos[i].x - 3} cy={pos[i].y - 3.5} r={3} fill="#ffffff" fillOpacity=".55" />
            {running && <circle cx={pos[i].x} cy={pos[i].y} r={10} fill="none" style={{ stroke: tint }} className="ac-halo" />}
            {v === "unclear" && <text x={pos[i].x} y={pos[i].y + 4} textAnchor="middle" fontSize="11" fontWeight="700" fill="#fafbf7">?</text>}
            <text x={pos[i].x} y={pos[i].y + (pos[i].y > CY ? 26 : -17)} textAnchor="middle" fontSize="9.5" fill="#ffffff" fillOpacity={isFocus ? 0.9 : 0.5} style={{ fontFamily: "var(--ml-font-sans)" }}>{t.nctId.slice(-4)}</text>
          </g>
        );
      })}
      {[...flights.values()].map(({ s }) => {
        const i = shown.findIndex((t) => t.nctId === s.trialId);
        if (i < 0) return null;
        const tint = s.agent === "specialist" ? (s.step.endsWith("triage") ? ORB.triage : ORB.judge) : ORB.orchestrator;
        return <Flight key={`${s.step}:${s.trialId}:${s.startedMs}`} to={pos[i]} tint={tint} done={s.status !== "running"} />;
      })}
    </svg>
  );
}
