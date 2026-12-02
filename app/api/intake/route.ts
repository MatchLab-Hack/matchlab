import { NextResponse } from "next/server";
import { scrubPII } from "@/engine/pii";
import { extractIntake } from "./extract";

export const runtime = "nodejs";
export const maxDuration = 120;

const IMAGE = /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/;
const MAX_PAGES = 5;
const MAX_CHARS = 8_000_000; // ~6 MB per page after base64

/** POST { images: dataUrl[] } (1-5 pages, PNG/JPEG/WebP; PDFs are rendered to page images in the browser).
 * One Super VL call per request; the nurse confirms the note in the UI, which then calls /api/match. */
export async function POST(req: Request) {
  try {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_PAGES * MAX_CHARS) return NextResponse.json({ error: "Upload too large" }, { status: 413 });
    const body = (await req.json()) as { images?: unknown };
    const images = Array.isArray(body.images) ? body.images : [];
    if (images.length < 1 || images.length > MAX_PAGES) return NextResponse.json({ error: `Upload 1 to ${MAX_PAGES} page images` }, { status: 400 });
    if (!images.every((u) => typeof u === "string" && u.length < MAX_CHARS && IMAGE.test(u))) return NextResponse.json({ error: "Pages must be PNG, JPEG or WebP images under 6 MB" }, { status: 400 });
    const r = await extractIntake(images as string[]);
    if (r.stub) return NextResponse.json({ error: "Vision intake needs NEBIUS_API_KEY" }, { status: 503 });
    // The page images reach Super VL as they are; the transcribed note is scrubbed before it is shown or matched.
    const note = scrubPII(r.intake.note).text;
    const out = { ...r.intake, note, costUsd: r.costUsd, latencyMs: r.latencyMs, model: r.model, usage: r.usage };
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}
