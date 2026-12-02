"use client";
import AgentChat from "@/app/components/agent-chat/AgentChat";
import VoiceButton, { useVoiceEnabled } from "./VoiceButton";

/**
 * The agent chat with the optional voice button in the composer's mic slot.
 * Voice off (default): exactly the plain AgentChat. Voice on: the blue mic starts an OpenAI Realtime session whose
 * every answer comes from the Nemotron orchestrator: a described patient runs the live screening in the chat (with its
 * reasoning block), questions become chat turns, so answers and evidence also show as text.
 */
export default function AgentChatVoice() {
  const voice = useVoiceEnabled();
  return (
    <AgentChat
      composerAccessory={voice ? (api) => (
        <VoiceButton
          chat={api}
          size={38}
          color={{ base: "#2257d6", strong: "#1a46b0" }}
          onStatus={(s, d) => {
            if (s === "live") api.notify("Listening. Voice by OpenAI Realtime - reasoning and decisions by NVIDIA Nemotron. Use synthetic patients only.");
            else if (s === "error") api.notify(d ? `Voice: ${d}` : "Voice could not start. You can keep typing.");
            else if (s === "idle") api.notify(d && d !== "stopped" ? `Voice ended: ${d}.` : null);
          }}
        />
      ) : undefined}
    />
  );
}
