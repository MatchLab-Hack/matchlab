import { NextResponse } from "next/server";
import { z } from "zod";
import { chatJSON, type Message } from "@/engine/llm";
import { scrubPII } from "@/engine/pii";
import { SCREEN_MODEL, SUPER_120B, SUPER_VL } from "@/engine/models";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Free conversation with one MatchLab agent on Nebius Token Factory (no cached or prepared answers).
 * POST { agent: "orchestrator" | "triage" | "judge", messages: [{role, content}], context?: { note?, trial? } }
 * The orchestrator (Nemotron 3.5 Super VL) decides itself whether the nurse described a patient: then it returns
 * action "screen" with a clean English patient summary and the page runs the live screening (the screen_patient tool).
 * Personal data is scrubbed from every message before the model call.
 */
const AGENTS = {
  orchestrator: { model: SUPER_VL, label: "NVIDIA Nemotron 3.5 Super VL", thinking: false },
  triage: { model: SCREEN_MODEL, label: "NVIDIA Nemotron 3.5 Lightning (stand-in for the fine-tuned Qwen3-8B triage specialist)", thinking: false },
  judge: { model: SUPER_120B, label: "NVIDIA Nemotron 3 Super 120B, thinking off", thinking: false },
} as const;
type AgentId = keyof typeof AGENTS;

const SYSTEM: Record<AgentId, string> = {
  orchestrator: `You are MatchLab, the orchestrator agent of a clinical trial screening tool for study nurses. You talk like a calm, competent colleague: short, natural, English only, at most three sentences.
You have one tool, screen_patient. You MUST use it (action "screen") whenever the latest message describes a patient with an age or a diagnosis, even briefly and even without a request; never ask for more details first; put a clean English clinical summary of everything they said about the patient into patient_summary, in full sentences, without names or identifiers.
For greetings, small talk or questions about how MatchLab works, answer briefly (action "chat") and, if no patient is open yet, invite the nurse to describe a patient or attach a document with +.
If a patient screening is already open (context below), answer questions about it from that context only; never invent trials, criteria or numbers. You never make the clinical decision; the physician decides.
Reply ONLY with JSON: {"action":"chat"|"screen","reply":"...","patient_summary":"..."} (patient_summary "" unless action is "screen").`,
  triage: `You are the MatchLab triage specialist subagent. Your job: sort each candidate trial fast into relevant or not relevant for the patient (condition and population fit), nothing more. Answer the nurse briefly and plainly (at most three sentences, English), only from the context below. Say when the context does not contain the answer.
Reply ONLY with JSON: {"action":"chat","reply":"...","patient_summary":""}.`,
  judge: `You are the MatchLab eligibility judge subagent. Your job: decide likely eligible vs excluded for one patient-trial pair from the inclusion and exclusion criteria and the quoted patient evidence. Answer the nurse briefly and plainly (at most four sentences, English), only from the context below; name the deciding criterion. Say when the context does not contain the answer. The physician decides.
Reply ONLY with JSON: {"action":"chat","reply":"...","patient_summary":""}.`,
};

const schema = z.object({ action: z.enum(["chat", "screen"]), reply: z.string(), patient_summary: z.string() });

type Body = { agent?: string; messages?: { role?: string; content?: string }[]; context?: { note?: string; trial?: string } };

export async function POST(req: Request) {
  let body: Body;
  try { body = (await req.json()) as Body; } catch { return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 }); }
  const id: AgentId = body.agent === "triage" || body.agent === "judge" ? body.agent : "orchestrator";
  const a = AGENTS[id];
  const turns = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim())
    .slice(-12)
    .map((m) => ({ role: m.role as "user" | "assistant", content: scrubPII(String(m.content).slice(0, 4000)).text }));
  if (!turns.length || turns[turns.length - 1].role !== "user") return NextResponse.json({ error: "Send a message" }, { status: 400 });
  const note = body.context?.note ? scrubPII(String(body.context.note).slice(0, 6000)).text : "";
  const trial = body.context?.trial ? String(body.context.trial).slice(0, 6000) : "";
  const ctx = note || trial ? `\n\nContext (current screening):\n${note ? `Patient note: ${note}\n` : ""}${trial ? `Trial in focus:\n${trial}` : ""}` : "\n\nNo patient is open yet.";
  const messages: Message[] = [{ role: "system", content: SYSTEM[id] + ctx }, ...turns];
  try {
    const r = await chatJSON(messages, schema, {
      model: a.model,
      thinking: a.thinking,
      maxTokens: 700,
      timeoutMs: 45_000,
      noCache: true,
      temperature: 0,
      stubJson: () => ({ action: "chat", reply: "Demo mode without a model key: describe a patient and I will screen the open trials.", patient_summary: "" }),
    });
    const out = r.output;
    const screen = id === "orchestrator" && out.action === "screen" && out.patient_summary.trim().length >= 20;
    return NextResponse.json({
      agent: id,
      action: screen ? "screen" : "chat",
      reply: out.reply.trim(),
      patientSummary: screen ? out.patient_summary.trim() : "",
      model: r.model,
      label: a.label,
      costUsd: r.costUsd,
      latencyMs: r.latencyMs,
      stub: r.stub,
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "The model did not answer" }, { status: 502 });
  }
}
