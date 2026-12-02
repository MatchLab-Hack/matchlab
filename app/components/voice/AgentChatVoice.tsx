"use client";
import AgentChat from "@/app/components/agent-chat/AgentChat";
import { STORAGE_KEY } from "@/app/components/agent-chat/tokens";
import VoiceButton, { useVoiceEnabled } from "./VoiceButton";
import type { VoiceContext } from "./tools";

/** The screening the agent chat has open (it keeps it in sessionStorage). */
function chatSession(): VoiceContext | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const s = raw ? (JSON.parse(raw) as VoiceContext) : null;
    return s?.result?.trials?.length ? { note: s.note, result: s.result } : null;
  } catch {
    return null;
  }
}

/**
 * The agent chat with the optional voice button in the composer's mic slot.
 * Voice off (default): exactly the plain AgentChat. Voice on: the blue mic starts an OpenAI Realtime session whose
 * every answer comes from the Nemotron orchestrator (/api/agent-chat) about the screening on screen.
 */
export default function AgentChatVoice() {
  const voice = useVoiceEnabled();
  return (
    <AgentChat
      composerAccessory={voice ? (api) => <VoiceButton chat={api} getContext={chatSession} size={38} color={{ base: "#3972d1", strong: "#2f63bd" }} /> : undefined}
    />
  );
}
