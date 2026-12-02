import { NextResponse } from "next/server";
import { chat, isStubMode, DEFAULT_MODEL } from "@/engine/llm";
import { getModel } from "@/engine/models";
import { scrubPII } from "@/engine/pii";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Generic text call (used by the German letter safety net). Every input is PII-scrubbed before any model call,
 * like all other call sites. Images are not accepted here: documents go through /api/document, which scrubs its output.
 */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { text?: string; model?: string };
    const raw = (body.text ?? "").trim();
    if (!raw) return NextResponse.json({ error: "Provide text" }, { status: 400 });
    const text = scrubPII(raw).text;
    // Only registered text models (no arbitrary model ids from the client).
    const model = body.model && getModel(body.model) && getModel(body.model)!.provider === "nebius" ? body.model : DEFAULT_MODEL;
    return NextResponse.json(await chat([{ role: "user", content: text }], { model }));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ stub: isStubMode() });
}
