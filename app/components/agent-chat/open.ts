import type { MatchResult } from "@/engine";
import { STORAGE_KEY } from "./tokens";

/** Carry the current patient and result into /agent (this tab only, nothing goes to the server). */
export function openAgentChat(s: { note: string; result: MatchResult; patientLabel: string }) {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch { /* storage full or blocked: the chat page falls back to its patient picker */ }
  window.location.assign("/agent");
}
