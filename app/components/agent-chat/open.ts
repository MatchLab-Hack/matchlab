import type { MatchResult } from "@/engine";
import { STORAGE_KEY } from "./tokens";

export type AgentSession = { note: string; result: MatchResult; patientLabel: string };

/** Serialise the Screen result for the agent; only what the agent needs (patient note, trials, label). */
export function encodeSession(s: AgentSession): string {
  return JSON.stringify({ note: s.note, result: s.result, patientLabel: s.patientLabel });
}

/** Parse a stored session; null when it is missing, broken or has no screened trials. */
export function decodeSession(raw: string | null | undefined): AgentSession | null {
  if (!raw) return null;
  try {
    const s = JSON.parse(raw) as Partial<AgentSession>;
    if (!s || typeof s.note !== "string" || !s.result || !Array.isArray(s.result.trials) || !s.result.trials.length) return null;
    return { note: s.note, result: s.result, patientLabel: typeof s.patientLabel === "string" && s.patientLabel ? s.patientLabel : "Custom note" };
  } catch {
    return null;
  }
}

/** Carry the current patient and result into /agent (this tab only, nothing goes to the server). */
export function openAgentChat(s: AgentSession) {
  try {
    sessionStorage.setItem(STORAGE_KEY, encodeSession(s));
  } catch { /* storage full or blocked: the chat page falls back to its start screen */ }
  window.location.assign("/agent");
}
