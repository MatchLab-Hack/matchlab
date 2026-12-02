import { NextResponse } from "next/server";
import { chat, vision, isStubMode, DEFAULT_MODEL } from "@/engine/llm";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { text?: string; fileDataUrl?: string; model?: string };
    const text = (body.text ?? "").trim();
    if (!text && !body.fileDataUrl) return NextResponse.json({ error: "Provide text and/or a file" }, { status: 400 });
    const model = body.model;
    const result = body.fileDataUrl
      ? await vision(text || "Transcribe and summarize this document.", body.fileDataUrl, model ? { model } : {})
      : await chat([{ role: "user", content: text }], { model: model ?? DEFAULT_MODEL });
    return NextResponse.json(result);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({ stub: isStubMode() });
}
