"use client";
/**
 * Minimal hook the Screen page uses for agent mode: availability (GET /api/agent), the user's toggle,
 * and a streaming run that fills the trace while the subagents work.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { OrchestratedResult, TraceStep } from "@/engine/orchestrator/types";

export type AgentInfo = { enabled: boolean; orchestratorModel: string; triage: { model: string; live: boolean; label: string }; judge: { model: string; live: boolean; label: string } };

let infoPromise: Promise<AgentInfo | null> | null = null;
const loadInfo = () => (infoPromise ??= fetch("/api/agent").then((r) => (r.ok ? (r.json() as Promise<AgentInfo>) : null)).then((d) => (d?.enabled ? d : null)).catch(() => null));

export function useAgentRun() {
  const [info, setInfo] = useState<AgentInfo | null>(null);
  const [on, setOnState] = useState(false);
  const onRef = useRef(false);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [done, setDone] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const setOn = useCallback((v: boolean) => { onRef.current = v; setOnState(v); }, []);

  useEffect(() => {
    loadInfo().then((d) => {
      if (!d) return;
      setInfo(d);
      setOn(new URLSearchParams(window.location.search).get("agent") !== "off");
    });
  }, [setOn]);

  /** Resolves once availability is known: true when agent mode is available and switched on. */
  const ready = useCallback(async () => !!(await loadInfo()) && onRef.current, []);

  /**
   * Run the orchestrator; resolves with the final result (MatchResult + trace) or throws.
   * onPartial (advisory mode): Nemotron's result as soon as it is ready, while the specialist orbs finish.
   */
  const run = useCallback(async (body: { patientId?: string; text?: string }, onPartial?: (r: OrchestratedResult) => void): Promise<OrchestratedResult> => {
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setTrace([]); setDone(false);
    const res = await fetch("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, stream: true }), signal: ac.signal });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? `Agent request failed (${res.status})`);
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = "";
    let pending: TraceStep[] = [];
    let raf = 0;
    const flush = () => { raf = 0; const p = pending; pending = []; setTrace((t) => [...t, ...p]); };
    for (;;) {
      const { value, done: end } = await reader.read();
      if (value) buf += dec.decode(value, { stream: true });
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        const msg = JSON.parse(line) as { type: "step"; step: TraceStep } | { type: "partial" | "result"; result: OrchestratedResult } | { type: "error"; error: string } | { type: "event" };
        if (msg.type === "step") { pending.push(msg.step); if (!raf) raf = requestAnimationFrame(flush); }
        else if (msg.type === "error") throw new Error(msg.error);
        else if (msg.type === "partial") onPartial?.(msg.result);
        else if (msg.type === "result") { if (raf) cancelAnimationFrame(raf); setTrace(msg.result.trace); setDone(true); return msg.result; }
        // other line types (e.g. "event" for the agent chat) are not needed here
      }
      if (end) break;
    }
    throw new Error("The agent stream ended without a result");
  }, []);

  const reset = useCallback(() => { abort.current?.abort(); setTrace([]); setDone(false); }, []);

  return { available: !!info, info, on: !!info && on, setOn, ready, trace, done, run, reset };
}
