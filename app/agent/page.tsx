import Link from "next/link";
import type { Metadata } from "next";
import { agentChatEnabled } from "@/engine/agent-chat";
import { sans, serif } from "@/app/fonts";
import AgentChatVoice from "@/app/components/voice/AgentChatVoice";

export const metadata: Metadata = { title: "MatchLab - Agent chat" };
export const dynamic = "force-dynamic";

/** The same screening flow in chat form: the nurse talks to the orchestrator about the current result. */
export default function AgentPage() {
  if (!agentChatEnabled()) {
    return (
      <div className="mx-auto max-w-xl py-24 text-center">
        <h1 className="text-[1.6rem] font-semibold">Agent chat is turned off</h1>
        <p className="mt-3 text-muted">Use Ask MatchLab on the result page instead.</p>
        <Link href="/screen" className="mt-6 inline-block font-medium text-accent hover:underline">Back to screening</Link>
      </div>
    );
  }
  // Landing type system (Geist + Newsreader) via its font variables; the chat reads them in agent-chat.css.
  return (
    <div className={`${sans.variable} ${serif.variable}`}>
      <AgentChatVoice />
    </div>
  );
}
