/**
 * Function-call router for the voice layer.
 * OpenAI Realtime only decides WHICH MatchLab tool to call; this router runs the tool against our own
 * NVIDIA Nemotron APIs and returns a compact, grounded result that the voice is told to read back verbatim.
 */
import type { MatchCriterion, MatchResult, MatchTrial } from "@/engine";

export type VoiceToolName = "screen_patient" | "ask_matchlab" | "what_if";
export const VOICE_TOOL_NAMES: VoiceToolName[] = ["screen_patient", "ask_matchlab", "what_if"];

/** Our own API routes the tools call. The agent chat can repoint these (for example to /api/agent-chat). */
export type VoiceEndpoints = { match: string; ask: string; patients: string };
export const DEFAULT_ENDPOINTS: VoiceEndpoints = { match: "/api/match", ask: "/api/ask", patients: "/api/patients" };

/** What the voice knows about the screen: the patient note and the last screening result. */
export type VoiceContext = { note?: string; result?: MatchResult | null };

export type ToolOutcome = {
  name: VoiceToolName | string;
  args: Record<string, unknown>;
  ok: boolean;
  /** JSON-serialisable payload handed back to the Realtime session as function_call_output. */
  output: Record<string, unknown>;
  /** Raw API response, for the host UI (live panel, trial cards). */
  raw?: unknown;
};

/** A grounded answer from the agent chat's Nemotron orchestrator (shape of AgentReply, only what voice needs). */
export type AgentAnswer = { text: string; grounded?: boolean; citations?: { nctId?: string; text: string; evidence: string }[]; model?: string };

export type RouterDeps = {
  fetch: typeof fetch;
  endpoints?: Partial<VoiceEndpoints>;
  getContext: () => VoiceContext;
  /** Called when screen_patient produced a new baseline (new note + result). */
  setContext?: (ctx: VoiceContext) => void;
  /**
   * Agent chat mode: send the nurse's spoken question as a chat turn to the Nemotron orchestrator,
   * so it shows in the conversation and the trace. Resolves to the reply, or null/undefined to fall back to /api/ask.
   */
  askAgent?: (text: string) => unknown;
  /**
   * Agent chat mode: run the screening in the chat (visible with its reasoning block) instead of a silent /api/match call.
   * Resolves to the result and its patient note, or null to fall back to the direct route.
   */
  screenPatient?: (input: { patientId?: string; text?: string }) => Promise<{ note: string; result: MatchResult } | null>;
};

export const AGENT_CHAT_ENDPOINT = "/api/agent-chat";

/**
 * Asks the agent chat's Nemotron orchestrator (/api/agent-chat, NDJSON stream of trace lines then one reply line)
 * one question about the screening on screen. Resolves to null when there is no screening or the call fails,
 * so the router falls back to /api/ask.
 */
export function agentChatAsker(f: typeof fetch, getContext: () => VoiceContext, url = AGENT_CHAT_ENDPOINT) {
  return async (text: string): Promise<AgentAnswer | null> => {
    const ctx = getContext();
    if (!ctx.result?.trials.length) return null;
    const res = await f(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: text }], result: { trials: ctx.result.trials }, note: ctx.note ?? "" }),
    });
    if (!res.ok) return null;
    let reply: AgentAnswer | null = null;
    for (const line of (await res.text()).split("\n")) {
      if (!line.trim()) continue;
      try {
        const ev = JSON.parse(line) as { type?: string; reply?: AgentAnswer };
        if (ev.type === "reply" && ev.reply) reply = ev.reply;
      } catch { /* partial line */ }
    }
    return reply;
  };
}

function asAnswer(v: unknown): AgentAnswer | null {
  return v && typeof v === "object" && typeof (v as AgentAnswer).text === "string" && (v as AgentAnswer).text.trim() ? (v as AgentAnswer) : null;
}

const SPEAK_RULE = "Speak only what is in this result. Do not add facts. Reasoning by NVIDIA Nemotron.";

const clip = (s: string | undefined, n: number) => {
  const t = (s ?? "").replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function compactTrial(t: MatchTrial) {
  const by = (s: MatchCriterion["status"]) => t.criteria.filter((c) => c.status === s);
  return {
    nct_id: t.nctId,
    title: clip(t.title, 110),
    verdict: t.verdict,
    score: Math.round(t.score * 100) / 100,
    criteria_met: by("met").length,
    red_flags: by("violated").slice(0, 2).map((c) => ({ kind: c.kind, criterion: clip(c.text, 160), evidence: clip(c.evidence, 200) || "no quoted evidence" })),
    open_questions: by("unclear").slice(0, 2).map((c) => ({ criterion: clip(c.text, 160), question: clip(c.question, 160) || "not stated" })),
  };
}

export function compactResult(r: MatchResult, maxTrials = 5) {
  return {
    trials: r.trials.slice(0, maxTrials).map(compactTrial),
    trials_total: r.trials.length,
    cost_usd: Math.round(r.costUsd * 10000) / 10000,
    latency_seconds: Math.round(r.latencyMs / 100) / 10,
    models: r.models,
    rule: SPEAK_RULE,
  };
}

/** Verdict and criterion changes between a baseline screening and a what-if screening. */
export function diffResults(before: MatchResult, after: MatchResult, nctId?: string) {
  const ids = nctId ? [nctId] : [...new Set([...before.trials.slice(0, 5), ...after.trials.slice(0, 5)].map((t) => t.nctId))];
  const find = (r: MatchResult, id: string) => r.trials.find((t) => t.nctId === id);
  const changes = ids.flatMap((id) => {
    const a = find(before, id);
    const b = find(after, id);
    if (!a && !b) return [];
    const crit = (b?.criteria ?? [])
      .map((c) => ({ c, old: a?.criteria.find((x) => x.text === c.text) }))
      .filter((x) => x.old && x.old.status !== x.c.status)
      .slice(0, 3)
      .map((x) => ({ criterion: clip(x.c.text, 160), before: x.old!.status, after: x.c.status, evidence: clip(x.c.evidence, 200) || "no quoted evidence" }));
    const vb = a?.verdict ?? "not ranked";
    const va = b?.verdict ?? "not ranked";
    return vb === va && !crit.length ? [] : [{ nct_id: id, title: clip((b ?? a)!.title, 110), verdict_before: vb, verdict_after: va, criteria_changed: crit }];
  });
  return { changes, unchanged: changes.length === 0 };
}

function parseArgs(json: string): Record<string, unknown> {
  try {
    const v = JSON.parse(json || "{}");
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

async function post<T>(f: typeof fetch, url: string, body: unknown): Promise<T> {
  const res = await f(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok || data?.error) throw new Error(data?.error || `HTTP ${res.status}`);
  return data;
}

function pickTrial(r: MatchResult, nctId: string): MatchTrial | undefined {
  if (!nctId) return r.trials[0];
  const want = nctId.toUpperCase().replace(/\s+/g, "");
  return r.trials.find((t) => t.nctId.toUpperCase() === want) ?? r.trials.find((t) => t.nctId.toUpperCase().endsWith(want.replace(/^NCT/, "")));
}

export function createVoiceToolRouter(deps: RouterDeps) {
  const ep = { ...DEFAULT_ENDPOINTS, ...deps.endpoints };

  async function viaAgent(name: VoiceToolName, args: Record<string, unknown>, text: string, extra: Record<string, unknown> = {}): Promise<ToolOutcome | null> {
    if (!deps.askAgent) return null;
    let a: AgentAnswer | null;
    try {
      a = asAnswer(await deps.askAgent(text));
    } catch {
      a = null; // chat busy or failed: fall back to the direct Nemotron route
    }
    if (!a) return null;
    return {
      name,
      args,
      ok: true,
      output: {
        ...extra,
        answer: a.text,
        grounded: a.grounded ?? true,
        citations: (a.citations ?? []).slice(0, 3).map((c) => ({ ...(c.nctId ? { nct_id: c.nctId } : {}), criterion: clip(c.text, 160), evidence: clip(c.evidence, 200) || "no quoted evidence" })),
        model: a.model ?? "NVIDIA Nemotron orchestrator",
        rule: SPEAK_RULE,
      },
      raw: a,
    };
  }

  async function screen(args: Record<string, unknown>): Promise<ToolOutcome> {
    const pid = str(args.patient_id).replace(/^(patient|#)\s*/i, "");
    const summary = str(args.patient_summary).slice(0, 4000);
    const ctx = deps.getContext();
    // A described patient (or a named demo patient) in the agent chat: the chat runs the live screening on screen.
    if ((pid || summary.length >= 20) && deps.screenPatient) {
      const got = await deps.screenPatient(pid ? { patientId: pid } : { text: summary }).catch(() => null);
      if (got?.result?.trials?.length) {
        deps.setContext?.(got);
        return { name: "screen_patient", args, ok: true, output: { patient: pid ? `synthetic demo patient ${pid}` : "the patient you described", ...compactResult(got.result) }, raw: got.result };
      }
    }
    if (!pid && summary.length >= 20) {
      const result = await post<MatchResult>(deps.fetch, ep.match, { text: summary });
      deps.setContext?.({ note: summary, result });
      return { name: "screen_patient", args, ok: true, output: { patient: "the patient you described", ...compactResult(result) }, raw: result };
    }
    // The patient on screen is already screened: read that result back instead of paying for a second run.
    if (!pid && ctx.result?.trials.length) {
      return { name: "screen_patient", args, ok: true, output: { patient: "patient on screen", ...compactResult(ctx.result) }, raw: ctx.result };
    }
    if (!pid && !(ctx.note && ctx.note.trim().length >= 20)) {
      return { name: "screen_patient", args, ok: false, output: { error: "No patient is open on screen. Ask which synthetic demo patient (1 to 50) to screen." } };
    }
    const result = await post<MatchResult>(deps.fetch, ep.match, pid ? { patientId: pid } : { text: ctx.note });
    let note = ctx.note;
    if (pid) {
      const list = await deps.fetch(ep.patients).then((r) => r.json()).catch(() => null) as { patients?: { id: string; text: string }[] } | null;
      note = list?.patients?.find((p) => p.id === pid)?.text ?? note;
    }
    deps.setContext?.({ note, result });
    return { name: "screen_patient", args, ok: true, output: { patient: pid ? `synthetic demo patient ${pid}` : "patient on screen", ...compactResult(result) }, raw: result };
  }

  async function ask(args: Record<string, unknown>): Promise<ToolOutcome> {
    const question = str(args.question);
    const ctx = deps.getContext();
    const nctArg = str(args.nct_id);
    if (question) {
      const viaChat = await viaAgent("ask_matchlab", args, nctArg ? `${question} (trial ${nctArg})` : question, nctArg ? { nct_id: nctArg } : {});
      if (viaChat) return viaChat;
    }
    if (!ctx.result?.trials.length) return { name: "ask_matchlab", args, ok: false, output: { error: "No screening result yet. Screen a patient first." } };
    if (!question) return { name: "ask_matchlab", args, ok: false, output: { error: "No question given." } };
    const trial = pickTrial(ctx.result, str(args.nct_id));
    if (!trial) return { name: "ask_matchlab", args, ok: false, output: { error: `Trial ${str(args.nct_id)} is not in the current screening result.`, trials: ctx.result.trials.slice(0, 5).map((t) => t.nctId) } };
    const res = await post<{ answer: string; citations: { text: string; evidence: string }[]; grounded: boolean; model: string; costUsd: number }>(deps.fetch, ep.ask, {
      nctId: trial.nctId,
      question,
      result: { nctId: trial.nctId, title: trial.title, criteria: trial.criteria },
      note: ctx.note ?? "",
    });
    return {
      name: "ask_matchlab",
      args,
      ok: true,
      output: {
        nct_id: trial.nctId,
        answer: res.answer,
        grounded: res.grounded,
        citations: (res.citations ?? []).slice(0, 3).map((c) => ({ criterion: clip(c.text, 160), evidence: clip(c.evidence, 200) || "no quoted evidence" })),
        model: res.model,
        rule: SPEAK_RULE,
      },
      raw: { ...res, nctId: trial.nctId },
    };
  }

  async function whatIf(args: Record<string, unknown>): Promise<ToolOutcome> {
    const change = str(args.change).slice(0, 300);
    const ctx = deps.getContext();
    if (change) {
      const nctArg = str(args.nct_id);
      const viaChat = await viaAgent("what_if", args, `What if ${change.replace(/[.?!]+$/, "")}?${nctArg ? ` For trial ${nctArg}.` : ""}`, { change });
      if (viaChat) return { ...viaChat, output: { ...viaChat.output, rule: `This is hypothetical, not the patient's record. ${SPEAK_RULE}` } };
    }
    if (!ctx.note || !ctx.result) return { name: "what_if", args, ok: false, output: { error: "No screening result yet. Screen a patient first." } };
    if (!change) return { name: "what_if", args, ok: false, output: { error: "No hypothetical change given." } };
    const nct = str(args.nct_id);
    const target = nct ? pickTrial(ctx.result, nct)?.nctId ?? nct : undefined;
    const after = await post<MatchResult>(deps.fetch, ep.match, { text: `${ctx.note.trim()}\n\nHypothetical update for a what-if check: ${change}` });
    return {
      name: "what_if",
      args,
      ok: true,
      output: { change, ...diffResults(ctx.result, after, target), cost_usd: Math.round(after.costUsd * 10000) / 10000, models: after.models, rule: `This is hypothetical, not the patient's record. ${SPEAK_RULE}` },
      raw: after,
    };
  }

  /** Runs one Realtime function call; never throws, errors come back as a speakable output. */
  return async function run(name: string, argsJson: string): Promise<ToolOutcome> {
    const args = parseArgs(argsJson);
    try {
      if (name === "screen_patient") return await screen(args);
      if (name === "ask_matchlab") return await ask(args);
      if (name === "what_if") return await whatIf(args);
      return { name, args, ok: false, output: { error: `Unknown tool ${name}.` } };
    } catch (e) {
      return { name, args, ok: false, output: { error: `MatchLab could not answer: ${e instanceof Error ? e.message : "error"}` } };
    }
  };
}
