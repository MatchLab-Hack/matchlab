import { NextResponse } from "next/server";
import { agentChatEnabled, runAgentTurn, type AgentInput } from "@/engine/agent-chat";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * One agent-chat turn. The client sends the whole conversation, the screening result and the note every turn;
 * nothing is stored here. Response: NDJSON stream of {type:"trace",step} lines, then one {type:"reply",reply} line
 * (or {type:"error",error}).
 */
export async function POST(req: Request) {
  if (!agentChatEnabled()) return NextResponse.json({ error: "Agent chat is turned off" }, { status: 404 });
  let body: Partial<AgentInput>;
  try {
    body = (await req.json()) as Partial<AgentInput>;
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }
  const messages = Array.isArray(body.messages) ? body.messages.filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.content === "string") : [];
  if (!messages.length || messages[messages.length - 1].role !== "user" || !messages[messages.length - 1].content.trim()) {
    return NextResponse.json({ error: "Send the conversation ending with the nurse's message" }, { status: 400 });
  }
  if (!body.result || !Array.isArray(body.result.trials)) return NextResponse.json({ error: "Send the screening result" }, { status: 400 });
  const input: AgentInput = { messages, result: { trials: body.result.trials }, note: String(body.note ?? ""), focusNctId: body.focusNctId };

  const enc = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => controller.enqueue(enc.encode(JSON.stringify(o) + "\n"));
      try {
        const reply = await runAgentTurn(input, (step) => send({ type: "trace", step }));
        send({ type: "reply", reply });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : "error" });
      } finally {
        controller.close();
      }
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
