/**
 * Agent mode: NVIDIA Nemotron 3.5 Super VL as the ORCHESTRATOR (function calling). It plans, calls
 * search_trials, fans out one specialist subagent per candidate (screen_trial), sends the top trials to
 * the Nemotron deep check, asks the nurse where specialist and Nemotron disagree, and explains the result.
 * A controller guards the demo: whatever the orchestrator skips (or if it fails) is completed
 * deterministically, so the result is always a full, contract-compatible MatchResult plus a trace.
 */
import OpenAI from "openai";
import { createClient, isStubMode } from "../llm";
import { costUsd, CRITERIA_MODEL, getModel, SUPER_120B, SUPER_VL } from "../models";
import { VERDICT_MODEL } from "../verdict";
import { scrubPII } from "../pii";
import { getTrial } from "../trials";
import { combine, UNCLEAR_PLEASE_CHECK } from "./reconcile";
import { specialistConfig, specialistModelId } from "./specialist";
import { disagreements, endStep, fanOut, now, recommendedDeep, relevantTrials, runTool, startStep, TOOL_SCHEMAS, toolAskNurse, toolDeepCheck, toolJudgeTrial, toolReadDocument, toolScreenTrial, toolSearchTrials, verdictMode, type DocumentReader, type RunState } from "./tools";
import { DEFAULT_COMBINE, type AgentTrial, type CombineConfig, type OrchestratedResult, type SpecialistKind, type TraceStep } from "./types";

export const ORCHESTRATOR_MODEL = process.env.MATCHLAB_ORCHESTRATOR_MODEL || SUPER_VL;
export const MAX_TURNS = 8;
const criteriaModelNow = () => (verdictMode() === "hybrid" ? SUPER_120B : CRITERIA_MODEL);

/** Feature flag: MATCHLAB_AGENT_MODE=orchestrator enables agent mode; default "pipeline" (today's Nemotron pipeline). */
export function agentMode(): "orchestrator" | "pipeline" {
  return process.env.MATCHLAB_AGENT_MODE === "orchestrator" ? "orchestrator" : "pipeline";
}

export const ORCHESTRATOR_SYSTEM = `You are the MatchLab orchestrator. You screen ONE patient for clinical trials for a study nurse at a hospital trial site.
You never judge trials yourself: you plan, delegate to tools, collect and explain.
Tools:
- read_document: only when documents were uploaded.
- search_trials: retrieve candidate trials.
- screen_trial: fan-out, one fine-tuned TRIAGE specialist subagent per candidate trial in parallel (relevant or not). Run it on all candidates.
- judge_trial: fan-out, one fine-tuned ELIGIBILITY JUDGE specialist subagent per relevant trial in parallel (eligible or excluded).
- deep_check: Nemotron checks every criterion with the quoted evidence sentence. Run it on recommended_deep_check.
- ask_nurse: only for trials where the specialists and Nemotron disagree.
Order: (read_document) -> search_trials -> screen_trial -> judge_trial -> deep_check -> ask_nurse (if disagreements) -> final answer.
In your first reply, before the first tool call, write your plan in ONE short sentence.
Final answer (no tool call): 1-3 plain sentences for the nurse: how many trials were checked, the best match and why, and what to ask next. Use only tool results; never invent facts.`;

export interface OrchestrateInput {
  note?: string;
  images?: string[];
}
export interface OrchestrateOptions {
  cfg?: Partial<CombineConfig>;
  onStep?: (s: TraceStep) => void;
  readDocument?: DocumentReader;
  /** false = skip the orchestrator model and let the controller run the plan (eval hook, stub mode). */
  planner?: boolean;
  /** Pipeline mode (MATCHLAB_AGENT_MODE=pipeline): no specialists, no orchestrator model; only the Nemotron checks, streamed. */
  pipeline?: boolean;
  /** Advisory mode: called with the Nemotron result as soon as it is ready, before the specialists finish. */
  onPartial?: (r: OrchestratedResult) => void;
}

type ToolCall = { id: string; name: string; arguments: string };
export type PlannerReply = { content: string; toolCalls: ToolCall[]; usage: { inputTokens: number; outputTokens: number } };
export type PlannerLLM = (messages: OpenAI.Chat.ChatCompletionMessageParam[]) => Promise<PlannerReply>;

const realPlanner: PlannerLLM = async (messages) => {
  const res = await createClient("nebius").chat.completions.create(
    { model: ORCHESTRATOR_MODEL, messages, tools: TOOL_SCHEMAS as unknown as OpenAI.Chat.ChatCompletionTool[], tool_choice: "auto", temperature: 0, max_tokens: 1200, chat_template_kwargs: { enable_thinking: false } } as OpenAI.Chat.ChatCompletionCreateParamsNonStreaming,
    { timeout: 30_000, maxRetries: 1 },
  );
  const m = res.choices[0]?.message;
  return {
    content: (m?.content ?? "").trim(),
    toolCalls: (m?.tool_calls ?? []).filter((t) => t.type === "function").map((t) => ({ id: t.id, name: (t as { function: { name: string } }).function.name, arguments: (t as { function: { arguments: string } }).function.arguments || "{}" })),
    usage: { inputTokens: res.usage?.prompt_tokens ?? 0, outputTokens: res.usage?.completion_tokens ?? 0 },
  };
};

let plannerOverride: PlannerLLM | null = null;
/** Test hook: replace the orchestrator model. */
export function __setPlanner(p: PlannerLLM | null) {
  plannerOverride = p;
}

const parseArgs = (s: string): Record<string, unknown> => {
  try {
    const j = JSON.parse(s || "{}");
    return j && typeof j === "object" ? j : {};
  } catch {
    return {};
  }
};

const NAME = { eligible: "likely eligible", excluded: "excluded", not_relevant: "not relevant" } as const;

function fallbackExplanation(trials: AgentTrial[], checked: number, candidates: number): string {
  const best = trials.find((t) => t.verdict === "eligible");
  const open = trials.filter((t) => t.agent?.status === UNCLEAR_PLEASE_CHECK).length;
  const specialists = trials.some((t) => t.agent?.triage || t.agent?.judge);
  const head = specialists ? `${candidates} trials screened by specialist subagents, ${checked} checked criterion by criterion by Nemotron.` : `${candidates} candidate trials retrieved, ${checked} checked criterion by criterion by Nemotron.`;
  const mid = best ? ` Best match: ${best.nctId} (${best.title}), ${NAME[best.verdict]}.` : " No trial came out eligible.";
  const tail = open ? ` ${open} trial(s) need a nurse check where the specialist and Nemotron disagree.` : "";
  return head + mid + tail;
}

function initState(input: OrchestrateInput, opts: OrchestrateOptions): RunState {
  const cfg = { ...DEFAULT_COMBINE, ...(opts.cfg ?? {}) };
  const sc = scrubPII(input.note ?? "");
  return {
    t0: performance.now(), cfg, patient: sc.text, images: input.images ?? [], trials: new Map(), order: [], retrievalSource: "cache", embedCostUsd: 0, embedded: false,
    triage: new Map(), judge: new Map(), deep: new Map(), questions: new Map(), trace: [], used: new Set(), fallbacks: new Set(), errors: 0,
    onStep: opts.onStep, readDocument: opts.readDocument, scrub: scrubPII, redactions: sc.redactions,
  };
}

/** One specialist fan-out with its parent summary (used by advisory mode and chat follow-ups). */
async function specialistFan(s: RunState, kind: SpecialistKind, ids: string[]) {
  const { parent, cost } = await fanOut(s, kind, ids);
  const n = kind === "triage" ? ids.filter((id) => s.triage.get(id)?.verdict !== "not_relevant").length : ids.filter((id) => s.judge.get(id)?.verdict === "eligible").length;
  endStep(s, parent, { costUsd: cost, summary: kind === "triage" ? `${ids.length} triage subagents: ${n} relevant, ${ids.length - n} not relevant` : `${ids.length} judge subagents: ${n} eligible, ${ids.length - n} excluded` });
}

export type RerunKind = "triage" | "judge" | "deep";
export interface RerunInput {
  /** The patient note as it stands now (for a what-if: the note plus the changed fact). */
  note: string;
  nctId: string;
  /** Which agents to run again (default: all three). */
  kinds?: RerunKind[];
}

/**
 * Chat follow-up: run only the affected subagents again for ONE trial (e.g. after a what-if changed the note),
 * concurrently, with the same trace / event stream as a full run. Returns an orchestrated result with that one trial.
 */
export async function rerunTrial(input: RerunInput, opts: Pick<OrchestrateOptions, "onStep" | "cfg"> = {}): Promise<OrchestratedResult> {
  const s = initState({ note: input.note }, opts);
  if (!s.patient.trim()) throw new Error("Provide the patient note");
  const t = await getTrial(input.nctId);
  if (!t) throw new Error(`Unknown trial ${input.nctId}`);
  s.trials.set(t.nctId, t);
  s.order.push(t.nctId);
  const kinds: RerunKind[] = input.kinds?.length ? [...new Set(input.kinds)] : ["triage", "judge", "deep"];
  const plan = startStep(s, { step: "plan", agent: "orchestrator", model: "controller", summary: "Planning the follow-up", mode: s.cfg.gate > 1 ? "advisory" : "gate" });
  endStep(s, plan, { summary: `Follow-up on ${t.nctId}: running ${kinds.map((k) => (k === "deep" ? "the Nemotron check" : `the ${k === "triage" ? "triage" : "judge"} subagent`)).join(", ")} again` });
  await Promise.all([
    ...(kinds.includes("triage") ? [specialistFan(s, "triage", [t.nctId])] : []),
    ...(kinds.includes("judge") && s.cfg.judge ? [specialistFan(s, "judge", [t.nctId])] : []),
    ...(kinds.includes("deep") ? [toolDeepCheck(s, { nct_ids: [t.nctId] })] : []),
  ]);
  await toolAskNurse(s, {});
  const d = s.deep.get(t.nctId), tri = s.triage.get(t.nctId), jud = s.judge.get(t.nctId), q = s.questions.get(t.nctId);
  const parts = [
    d && !d.error ? `Nemotron: ${NAME[d.verdict]}` : d?.error ? "Nemotron check failed" : "",
    tri && tri.confidence > 0 ? `triage: ${tri.verdict === "not_relevant" ? "not relevant" : "relevant"}` : "",
    jud && jud.confidence > 0 ? `judge: ${NAME[jud.verdict]}` : "",
  ].filter(Boolean);
  const explanation = `${t.nctId}: ${parts.join("; ")}.${q ? ` Unclear, please check: ${q}` : ""}`;
  return assemble(s, { usePlanner: false, plannerError: "", planText: plan.summary, explanation, turns: 0, orchCost: 0, planCostUsd: 0, completed: [], lastToolEnd: -1, final: true });
}

export async function orchestrate(input: OrchestrateInput, opts: OrchestrateOptions = {}): Promise<OrchestratedResult> {
  const s = initState(input, opts);
  const { cfg } = s;
  if (!s.patient.trim() && !s.images.length) throw new Error("Provide a patient note or document images");

  const usePlanner = opts.planner !== false && (!!plannerOverride || !isStubMode(ORCHESTRATOR_MODEL));
  const planner = plannerOverride ?? realPlanner;
  const advisory = cfg.gate > 1;
  if (opts.pipeline) return orchestratePipeline(s);
  if (advisory) return orchestrateAdvisory(s, opts, usePlanner ? planner : null);
  const plan = startStep(s, { step: "plan", agent: "orchestrator", model: ORCHESTRATOR_MODEL, summary: "Planning the screening", mode: advisory ? "advisory" : "gate" });
  let planText = "";
  let explanation = "";
  let turns = 0;
  let orchCost = 0;
  let plannerError = "";
  let lastToolEnd = -1; // the final orchestrator turn (the answer) starts after the last tool returned

  if (usePlanner) {
    const intro = s.images.length ? `${s.images.length} document page(s) were uploaded; no summary yet.` : `PATIENT SUMMARY (pseudonymized):\n${s.patient.slice(0, 6000)}`;
    const msgs: OpenAI.Chat.ChatCompletionMessageParam[] = [{ role: "system", content: ORCHESTRATOR_SYSTEM }, { role: "user", content: `Screen this patient for clinical trials.\n${intro}` }];
    try {
      for (; turns < MAX_TURNS; ) {
        const r = await planner(msgs);
        turns++;
        const c = costUsd(getModel(ORCHESTRATOR_MODEL), r.usage);
        orchCost += c;
        if (!planText && r.content) planText = r.content.split("\n")[0].slice(0, 300);
        if (!r.toolCalls.length) { explanation = r.content; break; }
        msgs.push({ role: "assistant", content: r.content || null, tool_calls: r.toolCalls.map((t) => ({ id: t.id, type: "function", function: { name: t.name, arguments: t.arguments } })) } as OpenAI.Chat.ChatCompletionMessageParam);
        if (plan.status === "running") endStep(s, plan, { costUsd: orchCost, summary: planText || `Plan: ${r.toolCalls.map((t) => t.name).join(", ")}` });
        for (const tc of r.toolCalls) {
          const out = await runTool(s, tc.name, parseArgs(tc.arguments));
          msgs.push({ role: "tool", tool_call_id: tc.id, content: JSON.stringify(out).slice(0, 8000) });
        }
        lastToolEnd = now(s);
        if (turns === MAX_TURNS - 1) msgs.push({ role: "user", content: "No more tool calls. Give the final answer now." });
      }
    } catch (e) {
      plannerError = e instanceof Error ? e.message : String(e);
      s.errors++;
    }
  }
  if (plan.status === "running") endStep(s, plan, { costUsd: orchCost, summary: usePlanner ? (plannerError ? `Orchestrator unavailable (${plannerError.slice(0, 80)}); the controller runs the plan` : planText || "Plan ready") : "Plan: search -> specialist fan-out -> Nemotron deep check -> follow-ups", ...(plannerError ? { status: "error" as const } : {}) });

  // Controller: complete whatever the orchestrator did not do, in the canonical order.
  const completed: string[] = [];
  if (s.images.length && !s.trace.some((t) => t.step === "read_document")) { completed.push("read_document"); await toolReadDocument(s); }
  if (!s.order.length) { completed.push("search_trials"); await toolSearchTrials(s, {}); }
  if (!s.order.length) throw new Error("No candidate trials found");
  if (s.order.some((id) => !s.triage.has(id))) { completed.push("screen_trial"); await toolScreenTrial(s, {}); }
  if (cfg.judge && relevantTrials(s).some((id) => !s.judge.has(id))) { completed.push("judge_trial"); await toolJudgeTrial(s, {}); }
  if (recommendedDeep(s).some((id) => !s.deep.has(id)) && s.deep.size < cfg.maxDeep) { completed.push("deep_check"); await toolDeepCheck(s, {}); }
  if (disagreements(s).some((id) => !s.questions.has(id))) { completed.push("ask_nurse"); await toolAskNurse(s, {}); }

  return assemble(s, { usePlanner, plannerError, planText, explanation, turns, orchCost, planCostUsd: plan.costUsd, completed, lastToolEnd, final: true });
}

/**
 * Pipeline mode stream (MATCHLAB_AGENT_MODE=pipeline): the product's fast path with a live trace for the chat.
 * read_document (if any) -> retrieve the top trials -> Nemotron check of each (direct verdict + criterion breakdown,
 * in parallel) -> done. No specialist fan-out, no orchestrator model call.
 */
async function orchestratePipeline(s: RunState): Promise<OrchestratedResult> {
  const { cfg } = s;
  const plan = startStep(s, { step: "plan", agent: "orchestrator", model: "controller", summary: "Planning the screening", mode: "pipeline" });
  endStep(s, plan, { summary: `Plan: retrieve the top ${cfg.maxDeep} trials, then Nemotron checks each one criterion by criterion.` });
  if (s.images.length) await toolReadDocument(s);
  await toolSearchTrials(s, { k: cfg.maxDeep });
  if (!s.order.length) throw new Error("No candidate trials found");
  await toolDeepCheck(s, { nct_ids: [...s.order] });
  return assemble(s, { usePlanner: false, plannerError: "", planText: plan.summary, explanation: "", turns: 0, orchCost: 0, planCostUsd: 0, completed: [], lastToolEnd: -1, final: true });
}

/**
 * Advisory mode (MATCHLAB_TRIAGE_GATE > 1): the specialists are never on the critical path. Nemotron checks the
 * top trials while the triage and eligibility-judge subagents review the SAME trials concurrently; the Nemotron
 * result is handed out (onPartial) as soon as it is ready, the disagreements and the orchestrator's summary follow.
 */
async function orchestrateAdvisory(s: RunState, opts: OrchestrateOptions, planner: PlannerLLM | null): Promise<OrchestratedResult> {
  const { cfg } = s;
  const plan = startStep(s, { step: "plan", agent: "orchestrator", model: "controller", summary: "Planning the screening", mode: "advisory" });
  endStep(s, plan, { summary: `Plan: Nemotron checks the top ${cfg.maxDeep} trials while the triage and eligibility-judge specialists review the same trials in parallel; disagreements become follow-up questions.` });
  if (s.images.length) await toolReadDocument(s);
  await toolSearchTrials(s, { k: cfg.maxDeep });
  if (!s.order.length) throw new Error("No candidate trials found");
  const ids = [...s.order];
  const specialists = Promise.all([specialistFan(s, "triage", ids), ...(cfg.judge ? [specialistFan(s, "judge", ids)] : [])]).catch(() => { s.errors++; });
  await toolDeepCheck(s, { nct_ids: ids });
  const base = { usePlanner: false, plannerError: "", planText: plan.summary, explanation: "", turns: 0, orchCost: 0, planCostUsd: 0, completed: [] as string[], lastToolEnd: -1 };
  opts.onPartial?.(assemble(s, { ...base, final: false }));
  await specialists;
  await toolAskNurse(s, {});

  // The orchestrator's summary: off the critical path (the nurse already sees the Nemotron result).
  const answerStartMs = now(s);
  let explanation = "", orchCost = 0, turns = 0;
  if (planner) {
    const facts = assemble(s, { ...base, final: false }).trials.map((t) => ({ nct_id: t.nctId, title: t.title, verdict: t.criteria.length ? t.verdict : "not checked", status: t.agent?.status, follow_up: t.agent?.question }));
    try {
      const r = await Promise.race([
        planner([
          { role: "system", content: "You are the MatchLab orchestrator. Nemotron has checked the trials below; the specialist subagents only advised. Write the final answer for the study nurse in 2-3 plain sentences: the best match, other likely eligible trials, and any open follow-up question. Use only these facts. Do not call tools." },
          { role: "user", content: JSON.stringify(facts) },
        ]),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error("summary timeout")), 8000)),
      ]);
      turns = 1;
      orchCost = costUsd(getModel(ORCHESTRATOR_MODEL), r.usage);
      if (!r.toolCalls.length) explanation = r.content;
    } catch {
      s.errors++;
    }
  }
  const usedOrchestrator = !!explanation.trim();
  return assemble(s, { ...base, usePlanner: usedOrchestrator, explanation, turns, orchCost, answerStartMs, final: true });
}

interface Assembly {
  usePlanner: boolean;
  plannerError: string;
  planText: string;
  explanation: string;
  turns: number;
  orchCost: number;
  planCostUsd: number;
  completed: string[];
  lastToolEnd: number;
  /** false = the early result (no answer step yet). */
  final: boolean;
  answerStartMs?: number;
}

/** One combined verdict per trial, the costs and the meta. */
function assemble(s: RunState, x: Assembly): OrchestratedResult {
  const { cfg } = s;
  const advisory = cfg.gate > 1;
  const { usePlanner, plannerError, planText, turns, orchCost, completed, lastToolEnd } = x;
  let explanation = x.explanation;
  const plan = { costUsd: x.planCostUsd };
  // Collect: one combined verdict per trial.
  const trials: AgentTrial[] = s.order.map((id) => {
    const t = s.trials.get(id)!;
    const tri = s.triage.get(id);
    const jud = s.judge.get(id);
    const d = s.deep.get(id);
    const deepOk = d && !d.error ? d : null;
    const c = combine(tri, jud, deepOk ? { verdict: deepOk.verdict, score: deepOk.score } : null, cfg);
    const question = s.questions.get(id);
    const ranked = !!deepOk;
    const why = [
      tri && tri.confidence > 0 ? `Triage: ${tri.verdict === "not_relevant" ? "not relevant" : "relevant"} (${Math.round(tri.confidence * 100)}%).` : "",
      jud && jud.confidence > 0 ? `Judge: ${NAME[jud.verdict]} (${Math.round(jud.confidence * 100)}%).` : "",
    ].filter(Boolean).join(" ");
    return {
      nctId: id,
      title: t.title,
      score: c.score,
      verdict: c.verdict,
      criteria: deepOk?.criteria ?? [],
      screen: ranked ? { verdict: "likely", reason: c.info.status === UNCLEAR_PLEASE_CHECK ? `${why} Nemotron: ${NAME[deepOk.verdict]}. Unclear, please check: ${question ?? ""}`.trim() : why } : { verdict: "unlikely", reason: d?.error ? `${why} Criterion check failed.` : c.info.status === "screened out" ? `${why} Ruled out before the deep check.` : advisory ? `${why} Specialists' view only: they ranked it below the top ${cfg.maxDeep} that Nemotron checked.` : `${why} Not deep-checked (outside the top ${cfg.maxDeep}).` },
      redFlags: deepOk?.redFlags ?? 0,
      ...(deepOk?.check ? { check: deepOk.check, verdictReason: deepOk.verdictReason } : {}),
      agent: { ...c.info, question },
    };
  });
  trials.sort((a, b) => Number(b.screen?.verdict === "likely") - Number(a.screen?.verdict === "likely") || b.score - a.score || a.nctId.localeCompare(b.nctId));

  const triCost = [...s.triage.values()].reduce((a, v) => a + v.costUsd, 0);
  const judCost = [...s.judge.values()].reduce((a, v) => a + v.costUsd, 0);
  const specCost = triCost + judCost;
  const deepCost = [...s.deep.values()].reduce((a, v) => a + v.costUsd, 0);
  const docCost = s.trace.filter((t) => t.step === "read_document").reduce((a, t) => a + t.costUsd, 0);
  const checked = [...s.deep.values()].filter((d) => !d.error).length;
  explanation = explanation.trim() || fallbackExplanation(trials, checked, s.order.length);
  if (x.final) {
    const ans = startStep(s, { step: "answer", agent: "orchestrator", model: usePlanner && !plannerError ? ORCHESTRATOR_MODEL : "controller", summary: explanation });
    if (x.answerStartMs !== undefined) ans.startedMs = x.answerStartMs;
    else if (usePlanner && !completed.length && lastToolEnd >= 0) ans.startedMs = lastToolEnd;
    endStep(s, ans, { costUsd: Math.max(0, orchCost - plan.costUsd) }); // orchestrator turns after the plan
    if (usePlanner) s.used.add(ORCHESTRATOR_MODEL);
  }

  const models = [...new Set([...(s.embedded ? ["Qwen/Qwen3-Embedding-8B"] : []), ...(usePlanner ? [ORCHESTRATOR_MODEL] : []), ...[...s.used].filter((m) => m !== ORCHESTRATOR_MODEL)])];
  return {
    trials,
    costUsd: s.embedCostUsd + specCost + deepCost + orchCost + docCost,
    latencyMs: now(s),
    models,
    meta: {
      note: s.patient,
      redactions: s.redactions,
      stub: isStubMode(CRITERIA_MODEL),
      retrievalSource: s.retrievalSource,
      candidates: s.order.length,
      survivors: checked,
      stage0CostUsd: s.embedCostUsd,
      stage1CostUsd: specCost,
      stage2CostUsd: deepCost,
      verdictMode: verdictMode(),
      verdictCostUsd: 0, // the direct verdict is part of the Nemotron check here (stage2CostUsd)
      ...(verdictMode() === "hybrid" ? { verdictModel: VERDICT_MODEL } : {}),
      errors: s.errors,
      fallbacksUsed: [...s.fallbacks],
      fewShot: { enabled: false, cases: 0, costUsd: 0 },
      preFilter: s.triage.size > 0,
      screenModel: specialistModelId("triage"),
      criteriaModel: criteriaModelNow(),
    },
    trace: s.trace.map((t) => ({ ...t })),
    agent: {
      mode: s.trace.some((t) => t.step === "plan" && t.mode === "pipeline") ? "pipeline" : "orchestrator",
      advisory,
      orchestratorModel: ORCHESTRATOR_MODEL,
      triageModel: specialistModelId("triage"),
      triageLive: specialistConfig("triage").live,
      judgeModel: specialistModelId("judge"),
      judgeLive: specialistConfig("judge").live,
      criteriaModel: criteriaModelNow(),
      plan: planText,
      explanation,
      turns,
      controllerCompleted: completed,
      disagreements: disagreements(s).length,
      orchestratorCostUsd: orchCost,
      triageCostUsd: triCost,
      judgeCostUsd: judCost,
      deepCheckCostUsd: deepCost,
      ...(x.final ? {} : { partial: true }),
    },
  };
}
