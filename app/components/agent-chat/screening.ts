/**
 * Live screening from the agent chat: the same orchestrator run as the Screen page (POST /api/agent, streamed),
 * with the plain pipeline (POST /api/match) as the fallback when agent mode is off or the run fails.
 */
import type { MatchResult } from "@/engine";
import type { TraceStep } from "@/engine/agent-chat";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";

export type ScreeningInput = { patientId?: string; text?: string };

/** Request body for a screening, or an error message the nurse can act on. */
export function screeningBody(input: ScreeningInput): { body: ScreeningInput } | { error: string } {
  if (input.patientId) return { body: { patientId: input.patientId } };
  const text = (input.text ?? "").trim();
  if (text.length < 20) return { error: "Type or paste a patient summary (at least a sentence), or upload a document." };
  return { body: { text } };
}

/** Orchestrator trace step -> the chat's live-panel step (specialist steps end in ":triage" / ":judge"). */
export function agentStepToChat(s: AgentStep): TraceStep {
  const specialist = s.agent === "triage" || s.agent === "judge";
  return {
    step: specialist ? `${s.step}:${s.agent}` : s.step,
    agent: specialist ? "specialist" : "orchestrator",
    model: s.model,
    startedMs: s.startedMs,
    endedMs: s.endedMs ?? s.startedMs,
    costUsd: s.costUsd,
    status: s.status === "running" ? "running" : s.status === "error" ? "error" : "done",
    summary: s.summary,
    trialId: s.nctId,
    verdict: s.status === "unclear" ? "unclear" : s.verdict,
  };
}

type Fetch = typeof fetch;

/** Run the orchestrator, streaming each step to onStep; resolves with the result. */
export async function screenWithAgent(body: ScreeningInput, onStep: (s: AgentStep) => void, f: Fetch = fetch): Promise<MatchResult> {
  const res = await f("/api/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...body, stream: true }) });
  if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error ?? `Agent request failed (${res.status})`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (value) buf += dec.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, i).trim();
      buf = buf.slice(i + 1);
      if (!line) continue;
      const msg = JSON.parse(line) as { type: string; step?: AgentStep; result?: MatchResult; error?: string };
      // Other line types ("event", "partial") are derived views of the same run; the steps carry everything we show.
      if (msg.type === "step" && msg.step) onStep(msg.step);
      else if (msg.type === "error") throw new Error(msg.error ?? "Agent error");
      else if (msg.type === "result" && msg.result) return msg.result;
    }
    if (done) break;
  }
  throw new Error("The agent stream ended without a result");
}

/** Plain pipeline (no orchestrator). */
export async function screenWithPipeline(body: ScreeningInput, f: Fetch = fetch): Promise<MatchResult> {
  const r = await f("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? `Screening failed (${r.status})`);
  return d as MatchResult;
}

let agentInfo: Promise<boolean> | null = null;
/** Whether the orchestrator (agent mode) is on for this deployment; asked once per page. */
export function agentModeOn(f: Fetch = fetch): Promise<boolean> {
  agentInfo ??= f("/api/agent").then((r) => (r.ok ? r.json() : null)).then((d) => !!d?.enabled).catch(() => false);
  return agentInfo;
}
