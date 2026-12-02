import { NextResponse } from "next/server";
import { samplePatients } from "@/engine/cases";
import { agentMode, orchestrate, ORCHESTRATOR_MODEL, specialistConfig, specialistModelId, warmSpecialists } from "@/engine/orchestrator";
import { CRITERIA_MODEL } from "@/engine/models";

export const runtime = "nodejs";
export const maxDuration = 180;

/** Agent mode availability for the UI (the "Agent mode" toggle only shows when the flag allows it). */
export function GET() {
  const tri = specialistConfig("triage"), jud = specialistConfig("judge");
  if (agentMode() === "orchestrator") warmSpecialists(); // the page asks on load: wake Modal before the nurse clicks
  return NextResponse.json({
    mode: agentMode(),
    enabled: agentMode() === "orchestrator",
    orchestratorModel: ORCHESTRATOR_MODEL,
    criteriaModel: CRITERIA_MODEL,
    triage: { model: specialistModelId("triage"), live: tri.live, label: tri.label },
    judge: { model: specialistModelId("judge"), live: jud.live, label: jud.label },
  });
}

/**
 * POST { patientId? | text? | images?: string[] (data URLs), stream?: boolean }.
 * stream=true: NDJSON lines {"type":"step","step":TraceStep} while the agents work, in advisory mode one
 * {"type":"partial","result":OrchestratedResult} as soon as Nemotron's verdicts are in, then {"type":"result","result":OrchestratedResult}
 * (or {"type":"error","error":string}). Otherwise one JSON OrchestratedResult (MatchResult + trace + agent).
 */
export async function POST(req: Request) {
  if (agentMode() !== "orchestrator") return NextResponse.json({ error: "Agent mode is off (MATCHLAB_AGENT_MODE=pipeline)" }, { status: 403 });
  let note = "";
  let images: string[] = [];
  let stream = false;
  try {
    const body = (await req.json()) as { patientId?: string; text?: string; images?: string[]; stream?: boolean };
    note = (body.text ?? "").trim();
    images = Array.isArray(body.images) ? body.images.filter((x) => typeof x === "string" && x.startsWith("data:image/")).slice(0, 4) : [];
    stream = !!body.stream;
    if (body.patientId) {
      const p = samplePatients().find((x) => x.id === body.patientId);
      if (!p) return NextResponse.json({ error: "Unknown patient" }, { status: 404 });
      note = p.text;
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (note.length < 20 && !images.length) return NextResponse.json({ error: "Enter a patient summary (at least a sentence) or upload a document" }, { status: 400 });

  if (!stream) {
    try {
      return NextResponse.json(await orchestrate({ note, images }));
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
    }
  }

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      const send = (o: unknown) => { try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* client went away */ } };
      try {
        const result = await orchestrate({ note, images }, { onStep: (step) => send({ type: "step", step }), onPartial: (r) => send({ type: "partial", result: r }) });
        send({ type: "result", result });
      } catch (e) {
        send({ type: "error", error: e instanceof Error ? e.message : "error" });
      } finally {
        try { ctrl.close(); } catch { /* already closed */ }
      }
    },
  });
  return new Response(body, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
