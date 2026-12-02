/**
 * Ask MatchLab agent chat: the orchestrator (Nemotron 3.5 Super VL) talks to the study nurse about one screening result.
 * Multi-turn: the client keeps the conversation and sends it every turn; nothing is stored server-side.
 * Tools: list_trials, get_criteria, get_evidence (read the result), rerun_specialist, recheck_criteria (run models again),
 * what_if (hypothetical criterion check with a changed patient note, never written back to the result).
 * Grounding: answers must cite real criteria with verbatim evidence (same guard as /api/ask) or rest on a tool result
 * from this turn; anything else is replaced by "not in the data".
 */
import { z } from "zod";
import { guardCitations, meaning, NOT_IN_DATA } from "./ask";
import { checkCriteria, screenTrial } from "./cascade";
import { chatJSON, isStubMode } from "./llm";
import { SCREEN_MODEL, SUPER_VL } from "./models";
import { scrubPII } from "./pii";
import { decide, type CriterionResult } from "./ranking";
import { getTrial, parseCriteria, type Trial } from "./trials";
import type { MatchCriterion, MatchTrial, Verdict } from "./index";

export const AGENT_CHAT_MODEL = process.env.MATCHLAB_AGENT_CHAT_MODEL || SUPER_VL;
/** Stand-in for both specialist subagents until the fine-tuned endpoints land (same verdict schemas). */
export const SPECIALIST_MODEL = SCREEN_MODEL;

export type SpecialistId = "triage" | "judge";
/** The two specialists (VISION.md): triage sorts relevant / not relevant, the judge decides eligible / excluded. */
export const SPECIALISTS: Record<SpecialistId, { name: string; base: string; job: string }> = {
  // Honest labels: the chat's specialists always run on the Nemotron 3.5 Lightning stand-in (SPECIALIST_MODEL).
  triage: { name: "Triage specialist", base: "Nemotron 3.5 Lightning", job: "relevant vs not relevant" },
  judge: { name: "Eligibility judge", base: "Nemotron 3.5 Lightning", job: "eligible vs excluded" },
};

export function agentChatEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return (env.MATCHLAB_AGENT_CHAT ?? "on").toLowerCase() !== "off";
}

export type ChatTurn = { role: "user" | "assistant"; content: string };

/** Same shape as the orchestrator trace (fm/hh-orchestrator), plus optional trial info for the orbs. */
export type TraceStep = {
  step: string;
  agent: "orchestrator" | "specialist";
  model: string;
  startedMs: number;
  endedMs: number;
  costUsd: number;
  status: "running" | "done" | "error";
  summary: string;
  trialId?: string;
  verdict?: Verdict | "unclear";
};

export type CriterionCardItem = { index: number; text: string; kind: "inclusion" | "exclusion"; status: "met" | "violated" | "unclear"; evidence: string; question: string };
export type ChangeItem = { index: number; text: string; before: string; after: string; evidence: string };

export type Card =
  | { type: "trials"; rows: { nctId: string; title: string; verdict: Verdict; score: number; met: number; violated: number; unclear: number }[] }
  | { type: "criteria"; nctId: string; title: string; items: CriterionCardItem[] }
  | { type: "followups"; nctId: string; items: { index: number; text: string; question: string }[] }
  | { type: "specialist"; nctId: string; title: string; specialist: SpecialistId; says: string; reason: string; current: Verdict; agrees: boolean; model: string }
  | { type: "recheck"; nctId: string; title: string; verdictBefore: Verdict; verdictAfter: Verdict; changes: ChangeItem[] }
  | { type: "whatif"; nctId: string; title: string; change: string; verdictBefore: Verdict; verdictAfter: Verdict; changes: ChangeItem[]; hypothetical: true };

export type AgentCitation = { nctId: string; criterion: number; text: string; evidence: string };

export interface AgentReply {
  text: string;
  grounded: boolean;
  citations: AgentCitation[];
  cards: Card[];
  trace: TraceStep[];
  /** Present after recheck_criteria: the client replaces this trial in its result. */
  updatedTrial?: MatchTrial;
  focusNctId: string;
  costUsd: number;
  latencyMs: number;
  model: string;
  stub: boolean;
  steps: number;
}

export interface AgentInput {
  messages: ChatTurn[];
  result: { trials: MatchTrial[] };
  note: string;
  focusNctId?: string;
}

export const ACTIONS = ["list_trials", "get_criteria", "get_evidence", "rerun_specialist", "recheck_criteria", "what_if", "answer"] as const;
export type Action = (typeof ACTIONS)[number];

export const stepSchema = z.object({
  action: z.enum(ACTIONS),
  trial: z.string(),
  specialist: z.string(),
  status: z.string(),
  index: z.number(),
  change: z.string(),
  answer: z.string(),
  citations: z.array(z.object({ trial: z.string(), criterion: z.number(), evidence: z.string() })),
});
export type Step = z.infer<typeof stepSchema>;

const SYSTEM = `You are MatchLab, an orchestrator agent (NVIDIA Nemotron) that helps a study nurse with ONE clinical trial screening result.
You can call these tools; reply ONLY with JSON {"action":...,"trial":"","specialist":"","status":"","index":0,"change":"","answer":"","citations":[]} and fill only the fields the action needs:
- list_trials: the ranked trials with verdicts and criterion counts.
- get_criteria(trial, status): criteria of a trial; status "met", "violated", "unclear" or "" for all.
- get_evidence(trial, index): evidence sentence, reason and follow-up question of criterion number index.
- rerun_specialist(trial, specialist): send a specialist subagent to screen that trial again (second opinion). specialist "triage" (relevant vs not relevant) or "judge" (eligible vs excluded, the default).
- recheck_criteria(trial): run the criterion check for that trial again on the current note.
- what_if(trial, change): HYPOTHETICAL criterion check with the patient note plus "change" (e.g. "latest HbA1c is 7.2%"). Never changes the real result.
- answer(answer, citations): final reply. citations: [{"trial":"<NCT id>","criterion":<index>,"evidence":"<verbatim evidence sentence or "">"}].
"trial" is an NCT id; "" means the trial in focus.
Rules: use at most 3 tools, then "answer". Answer only from tool results and this conversation. If the data does not contain the answer, answer exactly: ${NOT_IN_DATA}
Each criterion has a "meaning" field: trust it (for an exclusion criterion "met" means the exclusion does NOT apply).
Name criteria by their wording, never by index. Keep answers short (1-3 sentences), plain English, no markdown tables (the app renders cards).
After what_if, say clearly that the result is hypothetical. Never use outside medical knowledge and never guess. You support the nurse; the physician decides.`;

const VERDICTS: Verdict[] = ["not_relevant", "excluded", "eligible"];
const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export function counts(t: MatchTrial) {
  return {
    met: t.criteria.filter((c) => c.status === "met").length,
    violated: t.criteria.filter((c) => c.status === "violated").length,
    unclear: t.criteria.filter((c) => c.status === "unclear").length,
  };
}

/** Resolve "NCT...", "2" / "#2" (rank) or "" (focus) to a trial of the result. */
export function resolveTrial(ref: string, trials: MatchTrial[], focus?: string): MatchTrial | undefined {
  const r = (ref ?? "").trim();
  const nct = r.match(/NCT\d{8}/i)?.[0]?.toUpperCase();
  if (nct) return trials.find((t) => t.nctId.toUpperCase() === nct);
  const rank = r.match(/^#?(\d{1,2})$/)?.[1];
  if (rank) return trials[Number(rank) - 1];
  return trials.find((t) => t.nctId === focus) ?? trials[0];
}

/**
 * Deterministic tool routing for the nurse's message, used in stub mode and as the plan the orchestrator
 * starts from. Returns the tool steps to run before answering.
 */
export function routeIntent(message: string, trials: MatchTrial[], focus?: string): Step[] {
  const m = message.trim();
  const q = m.toLowerCase();
  const t = resolveTrial(m.match(/NCT\d{8}/i)?.[0] ?? (q.match(/\btrial\s*#?(\d{1,2})\b/)?.[1] ?? ""), trials, focus);
  const trial = t?.nctId ?? "";
  const base: Step = { action: "get_criteria", trial, specialist: /\b(triage|relevan\w*)\b/.test(q) ? "triage" : "", status: "", index: 0, change: "", answer: "", citations: [] };
  const forAnswer = m.match(/^for\s+"([^"]+)"\s*:\s*(.+)$/i);
  if (forAnswer) return [{ ...base, action: "what_if", change: `${forAnswer[1]} ${forAnswer[2]}`.trim() }];
  const wi = m.match(/\b(?:what if|suppose|assume|hypothetically)\b[:,]?\s*(.+)/i);
  if (wi) return [{ ...base, action: "what_if", change: wi[1].replace(/\?+$/, "").trim() }];
  if (/\b(re-?run|rerun|specialist|second opinion|subagent|triage|judge)\b/.test(q)) return [{ ...base, action: "rerun_specialist" }];
  if (/\b(re-?check|check again|verify|double.?check)\b/.test(q)) return [{ ...base, action: "recheck_criteria" }];
  if (/\b(rank|ranking|list|all trials|which trials?|best trial|compare|overview|shortlist)\b/.test(q)) return [{ ...base, action: "list_trials" }];
  if (/\b(exclu\w*|why not|violat\w*|red flags?|fails?|disqualif\w*)\b/.test(q)) return [{ ...base, status: "violated" }];
  if (/\b(missing|unclear|qualify|need|ask|unknown|check with|follow.?up)\b/.test(q)) return [{ ...base, status: "unclear" }];
  if (/\b(met|meets|satisf\w*|fulfil\w*|good|eligible|why)\b/.test(q)) return [{ ...base, status: "met" }];
  return [base];
}

const VERDICT_WORD: Record<Verdict, string> = { eligible: "likely eligible", excluded: "excluded", not_relevant: "not relevant" };

function trialsRows(trials: MatchTrial[]) {
  return trials.map((t) => ({ nctId: t.nctId, title: t.title, verdict: t.verdict, score: t.score, ...counts(t) }));
}

function critItem(c: MatchCriterion, index: number): CriterionCardItem {
  return { index, text: c.text, kind: c.kind, status: c.status, evidence: c.evidence ?? "", question: c.question ?? "" };
}

function diffCriteria(before: MatchCriterion[], after: CriterionResult[]): ChangeItem[] {
  const out: ChangeItem[] = [];
  after.forEach((a, i) => {
    const b = before.find((x) => norm(x.text) === norm(a.text)) ?? before[i];
    if (b && b.status !== a.status) out.push({ index: i, text: a.text, before: b.status, after: a.status, evidence: a.evidence });
  });
  return out;
}

function toMatchCriteria(cs: CriterionResult[]): MatchCriterion[] {
  return cs.map((c) => ({ text: c.text, kind: c.type, status: c.status, evidence: c.evidence || undefined, question: c.question || undefined, reason: c.reason }));
}

/** Trial record for re-running models: cached ClinicalTrials.gov first, else rebuilt from the result's own criteria. */
async function trialRecord(t: MatchTrial): Promise<Trial> {
  const rec = await getTrial(t.nctId).catch(() => null);
  if (rec && parseCriteria(rec.eligibilityCriteria).length) return rec;
  const inc = t.criteria.filter((c) => c.kind === "inclusion").map((c) => `- ${c.text}`).join("\n");
  const exc = t.criteria.filter((c) => c.kind === "exclusion").map((c) => `- ${c.text}`).join("\n");
  return { nctId: t.nctId, title: t.title, summary: "", conditions: [], eligibilityCriteria: `Inclusion Criteria:\n${inc}\n\nExclusion Criteria:\n${exc}` };
}

export interface ToolContext {
  trials: MatchTrial[];
  note: string;
  focus?: string;
  now: () => number;
  emit: (s: TraceStep) => void;
  /** Swappable for tests. */
  runCheck?: (note: string, t: Trial) => Promise<{ criteria: CriterionResult[]; costUsd: number; model: string }>;
  runSpecialist?: (id: SpecialistId, note: string, t: Trial) => Promise<SpecialistOpinion>;
}

export interface ToolOutcome {
  result: unknown;
  card?: Card;
  updatedTrial?: MatchTrial;
  costUsd: number;
  /** Action tools produce their own evidence (a fresh model run), which grounds the answer. */
  grounds: boolean;
  focus?: string;
  /** Extra note text that hypothetical evidence may quote. */
  hypotheticalNote?: string;
}

const defaultCheck = async (note: string, t: Trial) => {
  const r = await checkCriteria(note, t, AGENT_CHAT_MODEL);
  return { criteria: r.criteria, costUsd: r.costUsd, model: r.model };
};
/** A specialist's second opinion: what it says and whether that agrees with the current verdict. */
export type SpecialistOpinion = { says: "relevant" | "not relevant" | "eligible" | "excluded"; reason: string; costUsd: number; model: string };

/** Does a specialist's opinion agree with the orchestrator's verdict? Triage only judges relevance; the judge only eligible vs excluded. */
export function specialistAgrees(id: SpecialistId, says: SpecialistOpinion["says"], current: Verdict): boolean {
  if (id === "triage") return (says === "relevant") === (current !== "not_relevant");
  return says === current;
}

const defaultSpecialist = async (id: SpecialistId, note: string, t: Trial): Promise<SpecialistOpinion> => {
  if (id === "triage") {
    const r = await screenTrial(note, t, SPECIALIST_MODEL);
    return { says: r.output.verdict === "likely" ? "relevant" : "not relevant", reason: r.output.reason, costUsd: r.costUsd, model: r.model };
  }
  const r = await checkCriteria(note, t, SPECIALIST_MODEL);
  const d = decide(true, r.criteria);
  const flags = d.redFlags.map((c) => c.text).slice(0, 2);
  return { says: d.label === 1 ? "excluded" : "eligible", reason: flags.length ? `Red flags: ${flags.join("; ")}.` : "No exclusion criterion applies.", costUsd: r.costUsd, model: r.model };
};

/** Run one tool step. Pure routing over the result for read tools; model calls for action tools. */
export async function runTool(step: Step, ctx: ToolContext): Promise<ToolOutcome> {
  const t = resolveTrial(step.trial, ctx.trials, ctx.focus);
  if (step.action === "list_trials") {
    const rows = trialsRows(ctx.trials);
    return { result: rows.map((r, i) => ({ rank: i + 1, ...r, score: Math.round(r.score * 100) / 100 })), card: { type: "trials", rows }, costUsd: 0, grounds: true };
  }
  if (!t) return { result: { error: "no such trial" }, costUsd: 0, grounds: false };
  if (step.action === "get_criteria") {
    const items = t.criteria.map((c, i) => ({ c, i })).filter((x) => !step.status || x.c.status === step.status);
    return {
      result: { trial: t.nctId, title: t.title, verdict: t.verdict, criteria: items.map(({ c, i }) => ({ index: i, kind: c.kind, status: c.status, meaning: meaning(c), text: c.text, evidence: c.evidence ?? "", question: c.question ?? "" })) },
      card: items.length ? { type: "criteria", nctId: t.nctId, title: t.title, items: items.slice(0, 8).map(({ c, i }) => critItem(c, i)) } : undefined,
      costUsd: 0,
      grounds: false,
      focus: t.nctId,
    };
  }
  if (step.action === "get_evidence") {
    const c = t.criteria[step.index];
    return { result: c ? { trial: t.nctId, index: step.index, text: c.text, status: c.status, meaning: meaning(c), evidence: c.evidence ?? "", reason: c.reason ?? "", question: c.question ?? "" } : { error: "no such criterion" }, costUsd: 0, grounds: false, focus: t.nctId };
  }
  const rec = await trialRecord(t);
  if (step.action === "rerun_specialist") {
    const started = ctx.now();
    const id: SpecialistId = step.specialist === "triage" ? "triage" : "judge";
    const name = SPECIALISTS[id].name;
    ctx.emit({ step: `rerun_specialist:${id}`, agent: "specialist", model: SPECIALIST_MODEL, startedMs: started, endedMs: started, costUsd: 0, status: "running", summary: `${name} re-screening ${t.nctId}`, trialId: t.nctId });
    const r = await (ctx.runSpecialist ?? defaultSpecialist)(id, ctx.note, rec);
    const agrees = specialistAgrees(id, r.says, t.verdict);
    const card: Card = { type: "specialist", nctId: t.nctId, title: t.title, specialist: id, says: r.says, reason: r.reason, current: t.verdict, agrees, model: r.model };
    ctx.emit({ step: `rerun_specialist:${id}`, agent: "specialist", model: r.model, startedMs: started, endedMs: ctx.now(), costUsd: r.costUsd, status: "done", summary: agrees ? `${name} agrees: ${r.says}` : `${name} says ${r.says}: unclear, please check`, trialId: t.nctId, verdict: agrees ? t.verdict : "unclear" });
    return { result: { trial: t.nctId, specialist: name, says: r.says, reason: r.reason, currentVerdict: t.verdict, agreesWithOrchestrator: agrees, note: agrees ? "" : "Specialist and orchestrator disagree: mark as unclear, please check." }, card, costUsd: r.costUsd, grounds: true, focus: t.nctId };
  }
  if (step.action === "recheck_criteria" || step.action === "what_if") {
    const hypo = step.action === "what_if";
    const change = scrubPII(step.change ?? "").text.slice(0, 300).trim();
    if (hypo && !change) return { result: { error: "what_if needs a change" }, costUsd: 0, grounds: false };
    const addition = hypo ? `Hypothetical update for this check only: ${/[.!?]$/.test(change) ? change : `${change}.`}` : "";
    const note = hypo ? `${ctx.note}\n${addition}` : ctx.note;
    const started = ctx.now();
    ctx.emit({ step: step.action, agent: "orchestrator", model: AGENT_CHAT_MODEL, startedMs: started, endedMs: started, costUsd: 0, status: "running", summary: hypo ? `What if: ${change}` : `Re-checking ${t.criteria.length} criteria of ${t.nctId}`, trialId: t.nctId });
    const r = await (ctx.runCheck ?? defaultCheck)(note, rec);
    const d = decide(true, r.criteria);
    const after = VERDICTS[d.label];
    const changes = diffCriteria(t.criteria, r.criteria);
    ctx.emit({ step: step.action, agent: "orchestrator", model: r.model, startedMs: started, endedMs: ctx.now(), costUsd: r.costUsd, status: "done", summary: `${changes.length} criteri${changes.length === 1 ? "on" : "a"} changed, verdict ${VERDICT_WORD[after]}${hypo ? " (hypothetical)" : ""}`, trialId: t.nctId, verdict: after });
    const result = { trial: t.nctId, hypothetical: hypo, change: hypo ? change : undefined, verdictBefore: t.verdict, verdictAfter: after, changedCriteria: changes.map((c) => ({ text: c.text, before: c.before, after: c.after, evidence: c.evidence })) };
    if (hypo) return { result, card: { type: "whatif", nctId: t.nctId, title: t.title, change, verdictBefore: t.verdict, verdictAfter: after, changes, hypothetical: true }, costUsd: r.costUsd, grounds: true, focus: t.nctId, hypotheticalNote: addition };
    const updatedTrial: MatchTrial = { ...t, verdict: after, score: Math.max(0, Math.min(1, d.score)), criteria: toMatchCriteria(r.criteria), redFlags: d.redFlags.length };
    return { result, card: { type: "recheck", nctId: t.nctId, title: t.title, verdictBefore: t.verdict, verdictAfter: after, changes }, updatedTrial, costUsd: r.costUsd, grounds: true, focus: t.nctId };
  }
  return { result: null, costUsd: 0, grounds: false };
}

/** Grounding guard for the agent: citations must name a real trial + criterion and quote real evidence. */
export function guardAgentCitations(cites: Step["citations"], trials: MatchTrial[], note: string, focus?: string): AgentCitation[] {
  const out: AgentCitation[] = [];
  const byTrial = new Map<string, { criterion: number; evidence: string }[]>();
  for (const c of cites ?? []) {
    const t = resolveTrial(c.trial, trials, focus);
    if (!t) continue;
    byTrial.set(t.nctId, [...(byTrial.get(t.nctId) ?? []), { criterion: c.criterion, evidence: c.evidence ?? "" }]);
  }
  for (const [nctId, cs] of byTrial) {
    const t = trials.find((x) => x.nctId === nctId)!;
    for (const g of guardCitations(cs, t.criteria, note)) out.push({ nctId, ...g });
  }
  return out;
}

/** Deterministic grounded answer text from tool outcomes (stub mode, and the fallback when the model fails). */
export function composeAnswer(steps: { step: Step; out: ToolOutcome }[], trials: MatchTrial[]): { text: string; citations: Step["citations"] } {
  const last = steps[steps.length - 1];
  if (!last) return { text: NOT_IN_DATA, citations: [] };
  const r = last.out.result as Record<string, unknown> | null;
  const card = last.out.card;
  if (card?.type === "trials") {
    const elig = card.rows.filter((x) => x.verdict === "eligible");
    return { text: `I screened ${card.rows.length} trials: ${elig.length} likely eligible${elig[0] ? `, best match ${elig[0].nctId} (${elig[0].title})` : ""}.`, citations: [] };
  }
  if (card?.type === "specialist") {
    const name = SPECIALISTS[card.specialist].name;
    return { text: card.agrees ? `The ${name.toLowerCase()} re-screened ${card.nctId} and agrees: ${card.says}. ${card.reason}` : `The ${name.toLowerCase()} re-screened ${card.nctId} and says "${card.says}", which disagrees with the current verdict (${VERDICT_WORD[card.current]}). Unclear, please check. ${card.reason}`, citations: [] };
  }
  if (card?.type === "recheck") {
    return { text: card.changes.length ? `I re-checked ${card.nctId}: ${card.changes.length} criteri${card.changes.length === 1 ? "on" : "a"} changed, the verdict is now ${VERDICT_WORD[card.verdictAfter]}.` : `I re-checked ${card.nctId}: no criterion changed, the verdict stays ${VERDICT_WORD[card.verdictAfter]}.`, citations: [] };
  }
  if (card?.type === "whatif") {
    const moved = card.verdictBefore !== card.verdictAfter;
    return { text: `Hypothetically, if ${card.change.replace(/\.$/, "")}, ${card.nctId} would be ${VERDICT_WORD[card.verdictAfter]}${moved ? ` instead of ${VERDICT_WORD[card.verdictBefore]}` : " (no change)"}; ${card.changes.length} criteri${card.changes.length === 1 ? "on changes" : "a change"}. This does not change the real result.`, citations: [] };
  }
  if (card?.type === "criteria" && r) {
    const t = trials.find((x) => x.nctId === card.nctId)!;
    const status = last.step.status as "met" | "violated" | "unclear" | "";
    const word = status === "violated" ? "count against the patient" : status === "unclear" ? "are unclear and need a check" : status === "met" ? "are met" : "were checked";
    const first = card.items.slice(0, 3).map((x) => x.text.replace(/\.$/, "")).join("; ");
    return { text: `${card.items.length} criteri${card.items.length === 1 ? "on" : "a"} of ${t.nctId} ${word}: ${first}.`, citations: card.items.slice(0, 3).map((x) => ({ trial: t.nctId, criterion: x.index, evidence: x.evidence })) };
  }
  return { text: NOT_IN_DATA, citations: [] };
}

function followupsFor(t: MatchTrial | undefined): Card | undefined {
  if (!t) return undefined;
  const items = t.criteria.map((c, i) => ({ index: i, text: c.text, question: c.question ?? "" })).filter((x, i) => t.criteria[i].status === "unclear" && x.question).slice(0, 3);
  return items.length ? { type: "followups", nctId: t.nctId, items } : undefined;
}

function contextMessage(trials: MatchTrial[], note: string, focus?: string) {
  const rows = trials.map((t, i) => `${i + 1}. ${t.nctId} "${t.title}" verdict=${t.verdict} met=${counts(t).met} violated=${counts(t).violated} unclear=${counts(t).unclear}`).join("\n");
  return `SCREENING RESULT (ranked):\n${rows}\nTrial in focus: ${focus ?? trials[0]?.nctId ?? ""}\n\nPATIENT NOTE (pseudonymized):\n${note.slice(0, 4000)}`;
}

export async function runAgentTurn(input: AgentInput, emit: (s: TraceStep) => void = () => {}, overrides: Pick<ToolContext, "runCheck" | "runSpecialist"> = {}): Promise<AgentReply> {
  const t0 = performance.now();
  const now = () => Math.round(performance.now() - t0);
  const trials = input.result.trials ?? [];
  const note = scrubPII(input.note ?? "").text;
  // PII scrubber before every model call: every turn of the conversation, not only the newest.
  const history = input.messages.slice(-12).map((m) => ({ role: m.role, content: scrubPII(String(m.content ?? "")).text.slice(0, 1500) }));
  const question = history.filter((m) => m.role === "user").pop()?.content ?? "";
  let focus = resolveTrial(input.focusNctId ?? "", trials, input.focusNctId)?.nctId;
  const trace: TraceStep[] = [];
  const push = (s: TraceStep) => { trace.push(s); emit(s); };
  const ctx: ToolContext = { trials, note, focus, now, emit: push, ...overrides };

  const stub = isStubMode(AGENT_CHAT_MODEL);
  let cost = 0, steps = 0, model = AGENT_CHAT_MODEL;
  const ran: { step: Step; out: ToolOutcome }[] = [];
  let final: { answer: string; citations: Step["citations"] } | null = null;
  const composed = () => { const c = composeAnswer(ran, trials); return { answer: c.text, citations: c.citations }; };

  const planStart = now();
  push({ step: "plan", agent: "orchestrator", model, startedMs: planStart, endedMs: planStart, costUsd: 0, status: "running", summary: "Reading the question" });
  const exec = async (s: Step) => {
    const out = await runTool(s, { ...ctx, focus });
    if (out.focus) focus = out.focus;
    cost += out.costUsd;
    ran.push({ step: s, out });
    if (!["rerun_specialist", "recheck_criteria", "what_if"].includes(s.action)) push({ step: s.action, agent: "orchestrator", model: "tool", startedMs: now(), endedMs: now(), costUsd: 0, status: "done", summary: toolSummary(s, out), trialId: out.focus });
    return out;
  };

  if (!trials.length) {
    final = { answer: "There is no screening result yet. Pick a patient and run a screening first.", citations: [] };
  } else if (stub) {
    for (const s of routeIntent(question, trials, focus)) await exec(s);
    final = composed();
  } else {
    const msgs: { role: "system" | "user" | "assistant"; content: string }[] = [
      { role: "system", content: SYSTEM },
      { role: "user", content: contextMessage(trials, note, focus) },
      { role: "assistant", content: "Understood. I will answer only from this result and my tools." },
      ...history,
    ];
    const called = new Set<string>();
    try {
      for (let i = 0; i < 5 && !final; i++) {
        if (i === 4) msgs.push({ role: "user", content: 'No more tool calls. Reply now with action "answer".' });
        const r = await chatJSON(msgs, stepSchema, { model: AGENT_CHAT_MODEL, maxTokens: 4000, timeoutMs: 60_000, thinking: false, noCache: true });
        cost += r.costUsd; steps++; model = r.model;
        const s = r.output;
        if (s.action === "answer") { final = { answer: s.answer, citations: s.citations }; break; }
        const key = JSON.stringify([s.action, s.trial || focus, s.specialist, s.status, s.index, s.change]);
        if (called.has(key)) {
          // Same call again: no new information, so do not run it twice; nudge the model to answer.
          msgs.push({ role: "assistant", content: JSON.stringify(s) }, { role: "user", content: 'TOOL RESULT: identical to your earlier call above. Reply now with action "answer".' });
          continue;
        }
        called.add(key);
        const out = await exec(s);
        msgs.push({ role: "assistant", content: JSON.stringify(s) }, { role: "user", content: `TOOL RESULT: ${JSON.stringify(out.result).slice(0, 6000)}` });
      }
    } catch (e) {
      push({ step: "error", agent: "orchestrator", model, startedMs: now(), endedMs: now(), costUsd: 0, status: "error", summary: e instanceof Error ? e.message.slice(0, 120) : "model error" });
    }
    // Model failed or gave nothing usable: fall back to deterministic routing so the nurse still gets a grounded answer.
    if (!final || !final.answer.trim()) {
      if (!ran.length) for (const s of routeIntent(question, trials, focus)) await exec(s);
      final = composed();
    }
  }

  const hypo = ran.map((x) => x.out.hypotheticalNote ?? "").join("\n");
  const fullNote = `${note}\n${hypo}`;
  const toolGrounded = ran.some((x) => x.out.grounds);
  const isGrounded = (f: { answer: string; citations: Step["citations"] }, cites: AgentCitation[]) => {
    const claimsNone = !f.answer.trim() || f.answer.trim() === NOT_IN_DATA;
    return !claimsNone && (cites.length > 0 || toolGrounded || !trials.length);
  };
  let citations = guardAgentCitations(final.citations, trials, fullNote, focus);
  let grounded = isGrounded(final, citations);
  // The model claimed something its citations do not support: use the deterministic answer from the tools it read instead.
  if (!grounded && ran.length && final.answer.trim() !== NOT_IN_DATA) {
    const alt = composed();
    const altCites = guardAgentCitations(alt.citations, trials, fullNote, focus);
    if (isGrounded(alt, altCites)) { final = alt; citations = altCites; grounded = true; }
  }
  const text = grounded ? tidy(final.answer) : NOT_IN_DATA;

  // Cards: tool cards in order (one per type+trial), cited criteria, then one-tap follow-ups for unclear criteria.
  const cards: Card[] = [];
  const seen = new Set<string>();
  for (const { out } of ran) {
    if (!out.card) continue;
    const key = `${out.card.type}:${"nctId" in out.card ? out.card.nctId : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push(out.card);
  }
  if (grounded && citations.length && !cards.some((c) => c.type === "criteria")) {
    const t = trials.find((x) => x.nctId === citations[0].nctId)!;
    cards.push({ type: "criteria", nctId: t.nctId, title: t.title, items: citations.filter((c) => c.nctId === t.nctId).map((c) => critItem(t.criteria[c.criterion], c.criterion)) });
  }
  const focusTrial = trials.find((x) => x.nctId === focus);
  const fu = followupsFor(focusTrial);
  if (fu && grounded && !cards.some((c) => c.type === "whatif")) cards.push(fu);
  push({ step: "plan", agent: "orchestrator", model, startedMs: planStart, endedMs: now(), costUsd: 0, status: "done", summary: `Used ${ran.length} tool${ran.length === 1 ? "" : "s"} in ${steps || 1} model step${steps === 1 ? "" : "s"}` });

  const updatedTrial = ran.map((x) => x.out.updatedTrial).filter(Boolean).pop();
  push({ step: "answer", agent: "orchestrator", model, startedMs: now(), endedMs: now(), costUsd: cost, status: "done", summary: grounded ? `Answered with ${citations.length} citation(s)` : "Not in the data", trialId: focus });
  return { text, grounded, citations, cards, trace, updatedTrial, focusNctId: focus ?? "", costUsd: cost, latencyMs: now(), model, stub, steps };
}

/** House style for answers: plain dashes, no markdown emphasis. */
export function tidy(s: string): string {
  let t = s.trim().replace(/\s*[—–]\s*/g, " - ").replace(/\*\*(.+?)\*\*/g, "$1");
  // A reply cut off mid-sentence ends at its last complete sentence.
  if (!/[.!?)"'”]$/.test(t)) {
    const end = Math.max(t.lastIndexOf(". "), t.lastIndexOf("? "), t.lastIndexOf("! "));
    if (end > 0) t = t.slice(0, end + 1);
  }
  return t;
}

function toolSummary(s: Step, out: ToolOutcome): string {
  if (s.action === "list_trials") return "Read the ranked trials";
  if (s.action === "get_criteria") return `Read ${s.status || "all"} criteria of ${out.focus ?? "the trial"}`;
  if (s.action === "get_evidence") return `Read evidence for criterion ${s.index + 1} of ${out.focus ?? "the trial"}`;
  return s.action;
}

