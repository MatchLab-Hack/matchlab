import { NextResponse } from "next/server";
import { samplePatients } from "@/engine/cases";
import { agentMode, eventFor, eventStepOf, orchestrate, ORCHESTRATOR_MODEL, rerunTrial, specialistConfig, specialistModelId, warmSpecialists, type RerunKind, type TraceStep } from "@/engine/orchestrator";
import { CRITERIA_MODEL } from "@/engine/models";

export const runtime = "nodejs";
export const maxDuration = 180;

/** Pipeline mode has no specialists: a follow-up re-runs only the Nemotron check. */
const rerunInput = (note: string, f: { nctId: string; kinds?: RerunKind[] }, pipeline: boolean) =>
  ({ note, nctId: f.nctId, kinds: pipeline ? (["deep"] as RerunKind[]) : f.kinds });

/** Agent mode availability for the UI (the "Agent mode" toggle only shows when the flag allows it). */
export function GET() {
  const tri = specialistConfig("triage"), jud = specialistConfig("judge");
  if (agentMode() === "orchestrator") warmSpecialists(); // the page asks on load: wake Modal before the nurse clicks
  return NextResponse.json({
    mode: agentMode(),
    /** The Screen page's "Agent mode" toggle (specialist fan-out): orchestrator mode only. */
    enabled: agentMode() === "orchestrator",
    /** POST always streams: pipeline mode = retrieve -> Nemotron checks -> done (no specialists). */
    stream: agentMode() === "orchestrator" ? "orchestrator" : "pipeline",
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
 * Every step also yields {"type":"event","event":AgentEvent} (engine/orchestrator/events.ts) for the chat's live reasoning block.
 * Chat follow-up: add followUp {nctId, kinds?: ("triage"|"judge"|"deep")[]} with text = the (changed) note: only those agents
 * run again for that one trial, same stream.
 */
export async function POST(req: Request) {
  // MATCHLAB_AGENT_MODE=pipeline (default): the fast stream (retrieve -> Nemotron checks -> done), no specialists.
  // Specialist fan-out (advisory / gate) only with MATCHLAB_AGENT_MODE=orchestrator.
  const pipeline = agentMode() !== "orchestrator";
  let note = "";
  let images: string[] = [];
  let stream = false;
  let followUp: { nctId: string; kinds?: RerunKind[] } | null = null;
  try {
    const body = (await req.json()) as { patientId?: string; text?: string; images?: string[]; stream?: boolean; followUp?: { nctId?: unknown; kinds?: unknown } };
    note = (body.text ?? "").trim();
    if (body.followUp) {
      const nctId = String(body.followUp.nctId ?? "");
      if (!/^NCT\d{8}$/.test(nctId)) return NextResponse.json({ error: "followUp.nctId must be an NCT id" }, { status: 400 });
      const kinds = Array.isArray(body.followUp.kinds) ? body.followUp.kinds.filter((k): k is RerunKind => k === "triage" || k === "judge" || k === "deep") : undefined;
      followUp = { nctId, kinds };
    }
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
      return NextResponse.json(followUp ? await rerunTrial(rerunInput(note, followUp, pipeline)) : await orchestrate({ note, images }, { pipeline }));
    } catch (e) {
      return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 500 });
    }
  }

  const enc = new TextEncoder();
  const body = new ReadableStream<Uint8Array>({
    async start(ctrl) {
      const send = (o: unknown) => { try { ctrl.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* client went away */ } };
      try {
        const trace: TraceStep[] = [];
        const onStep = (step: TraceStep) => {
          send({ type: "step", step });
          // chat-friendly phase event (engine/orchestrator/events.ts), latest per `step` wins
          trace.push(step);
          const phase = eventStepOf(step);
          const event = phase && eventFor(trace, phase);
          if (event) send({ type: "event", event });
        };
        const result = followUp
          ? await rerunTrial(rerunInput(note, followUp, pipeline), { onStep })
          : await orchestrate({ note, images }, { pipeline, onStep, onPartial: (r) => send({ type: "partial", result: r }) });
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
