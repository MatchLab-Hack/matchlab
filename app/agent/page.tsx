import Link from "next/link";
import type { Metadata } from "next";
import { agentChatEnabled } from "@/engine/agent-chat";
import AgentChatVoice from "@/app/components/voice/AgentChatVoice";

export const metadata: Metadata = { title: "MatchLab - Agent chat" };
export const dynamic = "force-dynamic";

/** The same screening flow in chat form: the nurse talks to the orchestrator about the current result. */
export default async function AgentPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const sp = await searchParams;
  const slide = typeof sp.slide === "string" && /^\d{1,2}$/.test(sp.slide) ? sp.slide : "";
  const fromPitch = sp.from === "pitch";
  if (!agentChatEnabled()) {
    return (
      <div className="mx-auto max-w-xl py-24 text-center">
        <h1 className="text-[1.6rem] font-semibold">Agent chat is turned off</h1>
        <p className="mt-3 text-muted">Use Ask MatchLab on the result page instead.</p>
        <Link href="/screen" className="mt-6 inline-block font-medium text-accent hover:underline">Back to screening</Link>
      </div>
    );
  }
  return (
    <>
      {fromPitch && (
        <div className="px-6 pt-4">
          <Link href={slide ? `/pitch#${slide}` : "/pitch"} className="text-[0.9rem] font-medium text-accent hover:underline">&larr; Back to pitch</Link>
        </div>
      )}
      <AgentChatVoice />
    </>
  );
}
