import { NextResponse } from "next/server";
import { DocumentInputError, MAX_PAGES, MAX_TOTAL_BYTES, readDocument } from "@/engine/document";

// Contract: see the header of engine/document.ts. Nothing is stored.
export const runtime = "nodejs";
export const maxDuration = 180;

async function imagesFrom(req: Request): Promise<string[]> {
  const type = req.headers.get("content-type") ?? "";
  // Reject oversized bodies before reading them (base64 JSON is ~4/3 of the file size, plus slack for multipart framing).
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_TOTAL_BYTES * 1.4 + 64 * 1024) throw new DocumentInputError("Upload is larger than the 8 MB limit.", 413);
  if (type.startsWith("multipart/form-data")) {
    const form = await req.formData();
    const files = form.getAll("file").filter((f): f is File => typeof f !== "string");
    if (files.length > MAX_PAGES) throw new DocumentInputError(`Upload at most ${MAX_PAGES} pages at once.`, 400);
    return Promise.all(files.map(async (f) => `data:${f.type || "application/octet-stream"};base64,${Buffer.from(await f.arrayBuffer()).toString("base64")}`));
  }
  const body = (await req.json().catch(() => ({}))) as { image?: unknown; images?: unknown };
  const list = Array.isArray(body.images) ? body.images : body.image ? [body.image] : [];
  return list.filter((x): x is string => typeof x === "string");
}

export async function POST(req: Request) {
  try {
    const images = await imagesFrom(req);
    return NextResponse.json(await readDocument(images));
  } catch (e) {
    if (e instanceof DocumentInputError) return NextResponse.json({ error: e.message }, { status: e.status });
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}
