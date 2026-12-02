import Screener from "@/app/components/Screener";
import { agentChatEnabled } from "@/engine/agent-chat";

export default function ScreenPage() {
  return <Screener agentChat={agentChatEnabled()} />;
}
