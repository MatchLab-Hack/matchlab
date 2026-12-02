/**
 * "Ask MatchLab": a small Nemotron Super agent that answers a nurse's question about ONE trial result.
 * Its only tools read that result (criteria, evidence, patient sentences). Answers must be grounded:
 * citations are validated against the data and ungrounded answers are replaced by "not in the data".
 */
import { z } from "zod";
import { chatJSON, isStubMode } from "./llm";
import { ASK_MODEL } from "./models";
import { scrubPII } from "./pii";
import type { MatchCriterion } from "./index";
import type { TrialAgentInfo } from "./orchestrator/types";
import { specialistLabel } from "./orchestrator/specialist";

export interface AskInput {
  nctId: string;
  question: string;
  /** `agent` is present on agent-mode results (specialist subagents' verdicts, Nemotron's, the follow-up question). */
  result: { nctId?: string; title?: string; criteria: MatchCriterion[]; note?: string; agent?: TrialAgentInfo };
  note?: string;
}
export interface Citation { criterion: number; text: string; evidence: string }
export interface AskResult {
  answer: string;
  citations: Citation[];
  grounded: boolean;
  costUsd: number;
  latencyMs: number;
  model: string;
  stub: boolean;
  steps: number;
}

export const NOT_IN_DATA = "This is not in the screening data (criteria, evidence and patient note), so I cannot answer it.";

const stepSchema = z.object({
  action: z.enum(["get_criteria", "get_evidence", "get_patient_sentence", "get_second_opinion", "answer"]),
  status: z.string(),
  index: z.number(),
  answer: z.string(),
  citations: z.array(z.object({ criterion: z.number(), evidence: z.string() })),
});

const SYSTEM = `You are MatchLab's assistant for a study nurse. You answer questions about ONE clinical trial screening result.
You may ONLY use these tools, which read that result:
- get_criteria(status): list criteria; status is "met", "violated", "unclear" or "" for all.
- get_evidence(index): the evidence sentence and reason of criterion number index.
- get_patient_sentence(index): sentence number index of the patient note.
Reply ONLY with JSON {"action":...,"status":"","index":0,"answer":"","citations":[]}. Fill only the fields the action needs.
Use tools first (at most 3), then action "answer" with "answer" and "citations":[{"criterion":<index>,"evidence":"<verbatim evidence sentence, or "" if that criterion has no evidence>"}].
Answer only from tool results. If the data does not contain the answer, answer exactly: ${NOT_IN_DATA}
Each criterion has a "meaning" field: trust it, never invert it (for an exclusion criterion, "met" means the exclusion does NOT apply).
For "unclear" criteria the follow-up question is the missing information: use criterion text and its question (get_evidence returns it) to say what is missing, and cite the criterion.
In "answer" always name criteria by their wording, NEVER by number or index (indices are only for tool calls and the citations field).
Never use outside medical knowledge and never guess.`;

const sentences = (note: string) => note.split(/(?<=[.!?])\s+/).filter(Boolean);
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/** Citation guard: keep only citations that point at a real criterion and quote real evidence. */
export function guardCitations(cites: { criterion: number; evidence: string }[], criteria: MatchCriterion[], note: string): Citation[] {
  const out: Citation[] = [];
  const seen = new Set<number>();
  for (const c of cites) {
    const crit = criteria[c.criterion];
    if (!crit || seen.has(c.criterion)) continue;
    const ev = norm(c.evidence ?? "");
    if (!crit.evidence) {
      // A criterion without evidence (e.g. unclear) is answerable from its text + follow-up question: cite the criterion itself.
      if (ev && !norm(note).includes(ev)) continue; // but never with an invented quote
      seen.add(c.criterion);
      out.push({ criterion: c.criterion, text: crit.text, evidence: ev ? c.evidence.trim() : "" });
      continue;
    }
    if (!ev) { // the model cited an evidenced criterion without quoting: use the criterion's own verified evidence
      seen.add(c.criterion);
      out.push({ criterion: c.criterion, text: crit.text, evidence: crit.evidence });
      continue;
    }
    if (norm(crit.evidence).includes(ev) || norm(note).includes(ev)) {
      seen.add(c.criterion);
      out.push({ criterion: c.criterion, text: crit.text, evidence: c.evidence.trim() });
    }
  }
  return out;
}

/** Plain-language meaning of a status, so the agent cannot invert exclusion semantics. */
export function meaning(c: MatchCriterion): string {
  if (c.kind === "exclusion") return c.status === "met" ? "exclusion does NOT apply to the patient (good)" : c.status === "violated" ? "exclusion APPLIES to the patient (red flag)" : "unclear whether the exclusion applies";
  return c.status === "met" ? "patient satisfies this inclusion criterion" : c.status === "violated" ? "patient FAILS this inclusion criterion" : "unclear whether the patient satisfies this";
}

/** Agent-mode tool: the specialist subagents' and Nemotron's verdicts on this trial (same data the orchestrator used). */
export const SECOND_OPINION_TOOL = `- get_second_opinion(): the specialist subagents' verdicts (each names the model that ran) on this trial (triage: relevant or not; eligibility judge: eligible or excluded, with confidence), Nemotron's verdict, whether they agree and the follow-up question when they disagree. Use it for questions about the specialists, a second opinion or a disagreement; still cite criteria for every claim.`;

export function secondOpinion(agent: TrialAgentInfo | undefined): unknown {
  if (!agent) return { error: "no specialist opinion in this result" };
  const t = agent.triage, j = agent.judge;
  return {
    triage_specialist: t ? { model: specialistLabel("triage", t.live), relevant: t.verdict !== "not_relevant", confidence: Number(t.confidence.toFixed(2)) } : null,
    eligibility_judge: j ? { model: specialistLabel("judge", j.live), verdict: j.verdict, confidence: Number(j.confidence.toFixed(2)) } : null,
    nemotron_criterion_check: agent.nemotron ?? null,
    agreement: agent.agreement,
    status: agent.status,
    follow_up_question: agent.question ?? "",
    note: "The specialists give a label only, no reasons. Explain any difference only from the criteria and their evidence; never guess why a specialist decided.",
  };
}

function runTool(step: z.infer<typeof stepSchema>, criteria: MatchCriterion[], note: string, agent?: TrialAgentInfo): unknown {
  if (step.action === "get_second_opinion") return secondOpinion(agent);
  if (step.action === "get_criteria") return criteria.map((c, i) => ({ index: i, kind: c.kind, status: c.status, meaning: meaning(c), text: c.text })).filter((c) => !step.status || c.status === step.status);
  if (step.action === "get_evidence") { const c = criteria[step.index]; return c ? { index: step.index, text: c.text, status: c.status, meaning: meaning(c), evidence: c.evidence ?? "", reason: c.reason ?? "", question: c.question ?? "" } : { error: "no such criterion" }; }
  if (step.action === "get_patient_sentence") return sentences(note)[step.index] ?? { error: "no such sentence" };
  return null;
}

/** Deterministic stub: answers from the criteria statuses, always grounded. */
function stubAgent(question: string, criteria: MatchCriterion[]) {
  const q = question.toLowerCase();
  const want = /violat|exclu|red flag|why not/.test(q) ? "violated" : /unclear|missing|unknown|ask/.test(q) ? "unclear" : "met";
  const hits = criteria.map((c, i) => ({ c, i })).filter((x) => x.c.status === want);
  const cited = hits.filter((x) => x.c.evidence).slice(0, 3);
  if (!hits.length) return { answer: NOT_IN_DATA, citations: [] as { criterion: number; evidence: string }[] };
  return { answer: `${hits.length} criteri${hits.length === 1 ? "on is" : "a are"} ${want}: ${hits.slice(0, 3).map((x) => x.c.text).join("; ")}.`, citations: cited.map((x) => ({ criterion: x.i, evidence: x.c.evidence! })) };
}

export async function askMatchLab(input: AskInput): Promise<AskResult> {
  const t0 = performance.now();
  const note = scrubPII(input.note ?? input.result.note ?? "").text;
  const question = scrubPII(input.question).text.slice(0, 500);
  const criteria = input.result.criteria ?? [];
  let cost = 0, steps = 0;
  let model = ASK_MODEL;
  const stub = isStubMode(ASK_MODEL);
  let final: { answer: string; citations: { criterion: number; evidence: string }[] } | null = null;

  if (stub) {
    final = stubAgent(question, criteria);
  } else {
    const msgs: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: input.result.agent ? SYSTEM.replace("Reply ONLY with JSON", `${SECOND_OPINION_TOOL}\nReply ONLY with JSON`) : SYSTEM },
      { role: "user", content: `Trial ${input.nctId}: ${input.result.title ?? ""}. The result has ${criteria.length} criteria and ${sentences(note).length} patient sentences.\nQUESTION: ${question}` },
    ];
    for (let i = 0; i < 5 && !final; i++) {
      if (i === 4) msgs.push({ role: "user", content: 'No more tool calls. Reply now with action "answer".' });
      const r = await chatJSON(msgs, stepSchema, { model: ASK_MODEL, maxTokens: 6000, timeoutMs: 60_000 });
      cost += r.costUsd; steps++; model = r.model;
      const s = r.output;
      if (process.env.ASK_DEBUG) console.log("step", JSON.stringify(s).slice(0, 300));
      if (s.action === "answer") { final = { answer: s.answer, citations: s.citations }; break; }
      msgs.push({ role: "assistant", content: JSON.stringify(s) }, { role: "user", content: `TOOL RESULT: ${JSON.stringify(runTool(s, criteria, note, input.result.agent)).slice(0, 6000)}` });
    }
  }
  const citations = guardCitations(final?.citations ?? [], criteria, note);
  const claimsNone = !final || !final.answer.trim() || final.answer.trim() === NOT_IN_DATA;
  const grounded = !claimsNone && citations.length > 0;
  // Ungrounded answers (no valid citation) are replaced: no free hallucination.
  const answer = grounded ? final!.answer : NOT_IN_DATA;
  return { answer, citations: grounded ? citations : [], grounded, costUsd: cost, latencyMs: Math.round(performance.now() - t0), model, stub, steps };
}
