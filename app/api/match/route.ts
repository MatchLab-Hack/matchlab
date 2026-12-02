import { NextResponse } from "next/server";
import { matchPatient } from "@/engine";
import { samplePatients } from "@/engine/cases";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { patientId?: string; text?: string };
    let note = (body.text ?? "").trim();
    if (body.patientId) {
      const p = samplePatients().find((x) => x.id === body.patientId);
      if (!p) return NextResponse.json({ error: "Unknown patient" }, { status: 404 });
      note = p.text;
    }
    if (note.length < 20) return NextResponse.json({ error: "Enter a patient summary (at least a sentence)" }, { status: 400 });
    return NextResponse.json(await matchPatient(note));
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}
