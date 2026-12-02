import { NextResponse } from "next/server";
import { candidatesForText, candidateTrials, samplePatients } from "@/lib/cases";
import { runCascade } from "@/lib/cascade";

export const runtime = "nodejs";
export const maxDuration = 120;

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { patientId?: string; text?: string };
    let text = (body.text ?? "").trim();
    let trials;
    let source = "cache";
    let embedCost = 0;
    if (body.patientId) {
      const p = samplePatients().find((x) => x.id === body.patientId);
      if (!p) return NextResponse.json({ error: "Unknown patient" }, { status: 404 });
      text = p.text;
      trials = await candidateTrials(p.id);
    } else {
      if (text.length < 20) return NextResponse.json({ error: "Enter a patient summary (at least a sentence)" }, { status: 400 });
      const c = await candidatesForText(text);
      trials = c.trials;
      source = c.source;
      embedCost = c.embedCostUsd;
    }
    if (!trials.length) return NextResponse.json({ error: "No candidate trials found" }, { status: 404 });
    const result = await runCascade(text, trials);
    result.stats.costUsd += embedCost;
    return NextResponse.json({ source, ...result });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
  }
}
