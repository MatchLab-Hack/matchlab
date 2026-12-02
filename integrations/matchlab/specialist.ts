/**
 * TrialMatch specialist for MatchLab's specialist slot (LoRA of Qwen3-Nemotron-32B-RLBFF, trained in
 * MatchLab-Hack/nemotron-training). Drop-in: copy to engine/orchestrator/trialmatch.ts, then in
 * engine/orchestrator/specialist.ts callLive(), after `const c = specialistConfig(kind);`, add
 *     if (isTrialMatch()) return callTrialMatch(kind, patient, t, c);
 * and set MATCHLAB_SPECIALIST_FORMAT=trialmatch plus MATCHLAB_TRIAGE_URL/_MODEL/_TOKEN (and the same for JUDGE).
 *
 * - The prompt is byte-identical to training (trialmatch/core.py STUDENT_SYSTEM + user_message, with the app Trial
 *   converted exactly like trialmatch/testsets.py to_trial); tests/test_specialist.py checks both against Python.
 * - One model call per (patient, trial): the answer carries relevance AND eligibility, so triage and judge share
 *   it (cached); the judge's reuse costs nothing.
 * - Confidence from token logprobs: the three label values at the label token (softmax over top_logprobs), and
 *   P(relevant) at the "relevant" token for triage. Without logprobs: 1 for a readable label.
 * - Unreadable output -> confidence 0 (the app's "no signal" convention: never gates, never disagrees, the
 *   Super VL deep check decides). Endpoint errors throw, so runSpecialist falls back to the stand-in as before.
 */
import type { Verdict } from "../index";
import type { Trial } from "../trials";
import type { SpecialistKind, SpecialistVerdict } from "./types";

// ------------------------------------------------------------------ prompt (keep byte-identical to core.py)
export const STUDENT_SYSTEM =
  "You screen patients for clinical trials. Judge every numbered criterion against the patient note only; " +
  "never assume facts that are not stated. Verdicts: met | not_met | unknown | n/a. For exclusion criteria, " +
  "met means the exclusion applies to the patient. Label: not_relevant if the patient does not have the " +
  "condition the trial targets; excluded if relevant but an inclusion criterion is not_met or an exclusion " +
  "criterion is met; otherwise eligible (unknown does not exclude). Reply with JSON only: " +
  '{"relevant": bool, "criteria": [{"id": "I1", "v": "met", "why": "<=12 words"}], "label": "eligible|excluded|not_relevant"}';

export const LABELS = ["eligible", "excluded", "not_relevant"] as const;
const VERDICTS = ["met", "not_met", "unknown", "n/a"];
const MAX_CRITERIA_PER_SECTION = 30;
const MAX_CRITERION_CHARS = 320;

// Python str.split()/strip()/splitlines() semantics, so the rendered text matches core.py exactly.
const WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const WS_RUN = new RegExp(`[${WS}]+`, "u");
const LINE_BREAK = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/u;
const squash = (s: string) => s.split(WS_RUN).filter(Boolean).join(" ");
const strip = (s: string) => s.replace(new RegExp(`^[${WS}]+|[${WS}]+$`, "gu"), "");
const cut = (s: string, n: number) => Array.from(s).slice(0, n).join(""); // code points, like Python slicing
const BULLET = new RegExp(`^[${WS}]*(?:[-*•·]|\\p{Nd}{1,2}[${WS}]*[.)]|[a-z][${WS}]*[.)]|\\([\\p{L}\\p{N}_]{1,3}\\))[${WS}]+`, "u");
const HEADER = new RegExp(`^[${WS}]*(inclusion|exclusion)\\b[^:\\n]{0,40}:?[${WS}]*$`, "iu");

export function splitCriteria(text: string): [string[], string[]] {
  const sections: Record<"inclusion" | "exclusion", string[]> = { inclusion: [], exclusion: [] };
  let current: "inclusion" | "exclusion" = "inclusion";
  const item: string[] = [];
  const flush = () => {
    if (item.length) {
      const s = squash(item.join(" "));
      if (Array.from(s).length > 3) sections[current].push(cut(s, MAX_CRITERION_CHARS));
      item.length = 0;
    }
  };
  const lines = (text || "").split(LINE_BREAK);
  if (lines.length && lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    if (!strip(line)) { flush(); continue; }
    const h = HEADER.exec(line);
    if (h) { flush(); current = h[1].toLowerCase() as "inclusion" | "exclusion"; continue; }
    if (BULLET.test(line)) { flush(); item.push(line.replace(BULLET, "")); }
    else item.push(strip(line));
  }
  flush();
  return [sections.inclusion.slice(0, MAX_CRITERIA_PER_SECTION), sections.exclusion.slice(0, MAX_CRITERIA_PER_SECTION)];
}

/** This repo's trial dict (trialmatch/testsets.py to_trial), from an app Trial or a snake_case ClinicalTrials.gov row. */
export interface TMTrial {
  nct_id: string; title: string; conditions: string[]; summary: string; sex: string;
  min_age: string; max_age: string; healthy_volunteers: string; inclusion: string[]; exclusion: string[];
}

type Loose = Record<string, unknown>;
const missing = (v: unknown) => v === null || v === undefined || ["", "None", "null"].includes(strip(String(v)));
const pyTitle = (s: string) => s.toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_m, a: string, b: string) => a + b.toUpperCase());

function conditionsOf(v: unknown): string[] {
  if (Array.isArray(v)) return v.map(String);
  if (typeof v === "string" && v.startsWith("[")) {
    const out = [...v.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"/g)].map((m) => (m[1] ?? m[2]).replace(/\\(.)/g, "$1"));
    if (out.length || /^\[\s*\]$/.test(v)) return out;
  }
  return v ? [String(v)] : [];
}

export function toTrialMatchTrial(t: Trial | Loose): TMTrial {
  const r = t as Loose;
  const g = (camel: string, snake: string) => (r[camel] !== undefined ? r[camel] : r[snake]);
  const [inclusion, exclusion] = splitCriteria(String(g("eligibilityCriteria", "eligibility_criteria") ?? ""));
  const hv = g("healthyVolunteers", "healthy_volunteers");
  const sex = g("sex", "sex");
  return {
    nct_id: String(g("nctId", "nct_id")),
    title: squash(String(r.title ?? "")),
    conditions: conditionsOf(r.conditions),
    summary: cut(squash(String(g("summary", "brief_summary") ?? "")), 800),
    sex: missing(sex) ? "All" : pyTitle(String(sex)),
    min_age: missing(g("minAge", "min_age")) ? "N/A" : String(g("minAge", "min_age")),
    max_age: missing(g("maxAge", "max_age")) ? "N/A" : String(g("maxAge", "max_age")),
    healthy_volunteers: hv === true || hv === "True" ? "Accepts Healthy Volunteers" : hv === false || hv === "False" ? "No" : "N/A",
    inclusion,
    exclusion,
  };
}

export function renderTrial(t: TMTrial): string {
  const lines = [
    `TRIAL ${t.nct_id}: ${t.title}`,
    `Conditions: ${t.conditions.join(", ") || "not listed"}`,
    `Sex: ${t.sex} | Age: ${t.min_age} to ${t.max_age} | Healthy volunteers: ${t.healthy_volunteers}`,
  ];
  if (t.summary) lines.push(`Summary: ${t.summary}`);
  lines.push("INCLUSION CRITERIA:");
  lines.push(...(t.inclusion.length ? t.inclusion.map((c, i) => `I${i + 1}. ${c}`) : ["(none listed)"]));
  lines.push("EXCLUSION CRITERIA:");
  lines.push(...(t.exclusion.length ? t.exclusion.map((c, i) => `E${i + 1}. ${c}`) : ["(none listed)"]));
  return lines.join("\n");
}

export const userMessage = (note: string, t: TMTrial) => `PATIENT NOTE:\n${strip(note || "")}\n\n${renderTrial(t)}`;

export function trialMatchMessages(note: string, t: Trial | Loose) {
  return [
    { role: "system" as const, content: STUDENT_SYSTEM },
    { role: "user" as const, content: userMessage(note, toTrialMatchTrial(t)) },
  ];
}

// ------------------------------------------------------------------ output parsing (core.parse_output / validate)
type Crit = { id?: string; v?: string; why?: string };
type Out = { relevant?: unknown; criteria?: unknown; label?: unknown };

export function parseOutput(text: string): Out | null {
  const a = (text || "").indexOf("{"), b = (text || "").lastIndexOf("}");
  if (a < 0 || b < a) return null;
  try {
    const o = JSON.parse(text.slice(a, b + 1));
    return o && typeof o === "object" && !Array.isArray(o) ? (o as Out) : null;
  } catch { return null; }
}

export function validate(o: Out | null, t: TMTrial): [boolean, string] {
  if (!o) return [false, "unparseable"];
  if (!LABELS.includes(o.label as Verdict)) return [false, "bad_label"];
  if (typeof o.relevant !== "boolean") return [false, "bad_relevant"];
  if (!Array.isArray(o.criteria)) return [false, "no_criteria"];
  const crit = o.criteria as Crit[];
  const want = [...t.inclusion.map((_, i) => `I${i + 1}`), ...t.exclusion.map((_, i) => `E${i + 1}`)];
  const got = crit.filter((c) => c && typeof c === "object").map((c) => c.id);
  if (got.length !== want.length || got.some((id, i) => id !== want[i])) return [false, "criteria_ids_mismatch"];
  if (crit.some((c) => !VERDICTS.includes(String(c?.v)))) return [false, "bad_verdict"];
  const implied = o.relevant === false ? "not_relevant"
    : crit.some((c) => (String(c.id).startsWith("I") && c.v === "not_met") || (String(c.id).startsWith("E") && c.v === "met")) ? "excluded" : "eligible";
  return implied === o.label ? [true, "ok"] : [false, "label_inconsistent"];
}

// ------------------------------------------------------------------ logprobs -> confidence
type TopLP = { token?: string; logprob?: number };
type TokLP = TopLP & { top_logprobs?: TopLP[] | null };

function valueDist(content: TokLP[], spans: [number, number][], joined: string, start: number, emitted: string, cands: readonly string[]) {
  const end = start + emitted.length;
  const idx = spans.flatMap(([a, b], i) => (a < end && b > start ? [i] : []));
  if (!idx.length) return null;
  const pEmitted = Math.exp(idx.reduce((s, i) => s + Number(content[i].logprob ?? 0), 0));
  const dist = (k: number, soFar: string): Record<string, number> | null => {
    const tok = content[idx[k]];
    const alts = [...(tok.top_logprobs ?? [])];
    if (!alts.length) return null;
    if (!alts.some((a) => a.token === tok.token)) alts.push({ token: tok.token, logprob: tok.logprob ?? 0 });
    const lead = k === 0 ? joined.slice(spans[idx[k]][0], start) : "";
    const mass: Record<string, number> = Object.fromEntries(cands.map((c) => [c, 0]));
    for (const a of alts) {
      const s = a.token ?? "";
      if (!s.startsWith(lead) || s.length === lead.length) continue;
      const val = soFar + s.slice(lead.length);
      const cons = cands.filter((c) => c.startsWith(val) || val.startsWith(c));
      if (!cons.length) continue;
      const p = Math.exp(Number(a.logprob ?? -1e9));
      if (cons.length > 1 && a.token === tok.token && k + 1 < idx.length) {
        const sub = dist(k + 1, val);
        if (sub) { for (const c of cands) mass[c] += p * sub[c]; continue; }
      }
      for (const c of cons) mass[c] += p / cons.length;
    }
    const total = Object.values(mass).reduce((x, y) => x + y, 0);
    return total > 0 ? Object.fromEntries(cands.map((c) => [c, mass[c] / total])) : null;
  };
  return { pEmitted, dist: dist(0, "") };
}

export interface LogprobInfo { probs?: Record<Verdict, number>; pLabelTokens?: number; pRelevant?: number }

export function logprobConfidence(content: TokLP[] | null | undefined, label: Verdict, relevant: unknown): LogprobInfo {
  if (!content?.length) return {};
  const spans: [number, number][] = [];
  let pos = 0;
  for (const t of content) { const n = (t.token ?? "").length; spans.push([pos, pos + n]); pos += n; }
  const joined = content.map((t) => t.token ?? "").join("");
  const out: LogprobInfo = {};
  const lm = [...joined.matchAll(/"label"\s*:\s*"/g)].pop();
  if (lm && joined.startsWith(label, lm.index! + lm[0].length)) {
    const r = valueDist(content, spans, joined, lm.index! + lm[0].length, label, LABELS);
    if (r) { out.pLabelTokens = r.pEmitted; if (r.dist) out.probs = r.dist as Record<Verdict, number>; }
  }
  if (typeof relevant === "boolean") {
    const re = /"relevant"\s*:\s*/g;
    re.lastIndex = Math.max(joined.lastIndexOf("</think>"), 0);
    const rm = re.exec(joined);
    const emitted = relevant ? "true" : "false";
    if (rm && joined.startsWith(emitted, rm.index + rm[0].length)) {
      const r = valueDist(content, spans, joined, rm.index + rm[0].length, emitted, ["true", "false"]);
      if (r) out.pRelevant = r.dist ? r.dist.true : relevant ? r.pEmitted : 1 - r.pEmitted;
    }
  }
  return out;
}

// ------------------------------------------------------------------ the slot
export interface TrialMatchAnswer {
  verdict: Verdict | "unknown";
  confidence: number;
  probs?: Record<Verdict, number>;
  pRelevant?: number;
  valid: boolean;
  check: string;
  criteria: Crit[];
  usage: { inputTokens: number; outputTokens: number };
}

type Choice = { message?: { content?: string | null }; finish_reason?: string; logprobs?: { content?: TokLP[] | null } | null };
export type ChatResponse = { choices?: Choice[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };

/** One chat-completions response -> verdict + confidence (mirrors trialmatch/specialist.py interpret). */
export function interpret(j: ChatResponse, t: TMTrial): TrialMatchAnswer {
  const ch = j.choices?.[0] ?? {};
  const o = parseOutput(ch.message?.content ?? "");
  const usage = { inputTokens: j.usage?.prompt_tokens ?? 0, outputTokens: j.usage?.completion_tokens ?? 0 };
  if (!o || !LABELS.includes(o.label as Verdict)) {
    return { verdict: "unknown", confidence: 0, valid: false, check: ch.finish_reason === "length" ? "truncated" : o ? "bad_label" : "unparseable", criteria: [], usage };
  }
  const label = o.label as Verdict;
  const [ok, check] = validate(o, t);
  const lp = logprobConfidence(ch.logprobs?.content, label, o.relevant);
  const confidence = lp.probs ? lp.probs[label] : lp.pLabelTokens ?? 1;
  return { verdict: label, confidence, probs: lp.probs, pRelevant: lp.pRelevant, valid: ok, check, criteria: Array.isArray(o.criteria) ? (o.criteria as Crit[]) : [], usage };
}

/** The endpoint fields of MatchLab's specialistConfig(kind) this module uses. */
export interface EndpointConfig { url: string; token: string; requestModel: string; model: string; inputPer1M: number; outputPer1M: number; timeoutMs: number }

const env = (k: string) => (typeof process !== "undefined" ? process.env[k]?.trim() : "") || "";
export const isTrialMatch = () => env("MATCHLAB_SPECIALIST_FORMAT").toLowerCase() === "trialmatch";

export function requestBody(c: Pick<EndpointConfig, "requestModel">, messages: { role: string; content: string }[], logprobs = true) {
  const thinking = env("MATCHLAB_SPECIALIST_THINKING") || "off";
  return {
    ...(c.requestModel ? { model: c.requestModel } : {}),
    messages,
    temperature: 0,
    max_tokens: Number(env("MATCHLAB_SPECIALIST_MAX_TOKENS") || 1536),
    ...(logprobs ? { logprobs: true, top_logprobs: Number(env("MATCHLAB_SPECIALIST_TOP_LOGPROBS") || 5) } : {}),
    ...(thinking === "on" || thinking === "off" ? { chat_template_kwargs: { thinking: thinking === "on", enable_thinking: thinking === "on" } } : {}),
  };
}

type Fetch = typeof fetch;
let fetchImpl: Fetch | null = null;
/** Test hook: replace fetch. */
export function __setTrialMatchFetch(f: Fetch | null) { fetchImpl = f; cache.clear(); }

const cache = new Map<string, Promise<{ answer: TrialMatchAnswer; latencyMs: number }>>();
const CACHE_MAX = 512;

async function post(c: EndpointConfig, messages: { role: string; content: string }[]): Promise<ChatResponse> {
  const f = fetchImpl ?? fetch;
  const url = `${c.url.replace(/\/+$/, "").replace(/\/v1$/, "")}/v1/chat/completions`;
  const headers = { "content-type": "application/json", ...(c.token ? { authorization: `Bearer ${c.token}` } : {}) };
  const send = (logprobs: boolean) => f(url, { method: "POST", headers, body: JSON.stringify(requestBody(c, messages, logprobs)), signal: AbortSignal.timeout(c.timeoutMs) });
  let res = await send(true);
  if (res.status === 400) res = await send(false); // endpoint without logprobs support: answer still usable
  if (!res.ok) throw new Error(`trialmatch endpoint HTTP ${res.status}`);
  return (await res.json()) as ChatResponse;
}

const NAME: Record<Verdict, string> = { eligible: "eligible", excluded: "excluded", not_relevant: "not relevant" };
function reasonOf(kind: SpecialistKind, a: TrialMatchAnswer, verdict: Verdict): string {
  if (verdict === "not_relevant") return "Triage: the patient does not have what this trial targets.";
  const hit = a.criteria.find((x) => (String(x.id).startsWith("I") && x.v === "not_met") || (String(x.id).startsWith("E") && x.v === "met"));
  const tail = verdict === "excluded" && hit ? ` ${hit.id} ${hit.v === "met" ? "applies" : "not met"}: ${String(hit.why ?? "").slice(0, 90)}` : "";
  return kind === "triage" ? `Triage: relevant for this patient.${tail}` : `Eligibility judge: ${NAME[verdict]}.${tail}`;
}

const clamp01 = (x: number) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);

/** Shape the shared answer for one slot, with MatchLab's semantics (engine/orchestrator/specialist.ts shapeVerdict). */
export function shapeForSlot(kind: SpecialistKind, a: TrialMatchAnswer): { verdict: Verdict; confidence: number } {
  if (a.verdict === "unknown") return { verdict: "excluded", confidence: 0 };
  const label = a.verdict;
  if (kind === "triage") {
    // Relevance is decided at the "relevant" token; the label token is near-certain given the criteria already written.
    const labelSide = label === "not_relevant" ? (a.probs?.not_relevant ?? a.confidence) : a.probs ? a.probs.eligible + a.probs.excluded : a.confidence;
    const relSide = a.pRelevant === undefined ? labelSide : label === "not_relevant" ? 1 - a.pRelevant : a.pRelevant;
    return { verdict: label, confidence: clamp01(Math.min(labelSide, relSide)) };
  }
  if (label === "not_relevant") return { verdict: "excluded", confidence: 0.5 };
  if (a.probs && a.probs.eligible + a.probs.excluded > 0) return { verdict: label, confidence: clamp01(a.probs[label] / (a.probs.eligible + a.probs.excluded)) };
  return { verdict: label, confidence: clamp01(a.confidence) };
}

/**
 * MatchLab specialist slot, TrialMatch format. Same contract as callLive in engine/orchestrator/specialist.ts:
 * resolves a SpecialistVerdict, throws on endpoint errors (runSpecialist then answers with the stand-in).
 */
export async function callTrialMatch(kind: SpecialistKind, patient: string, t: Trial, c: EndpointConfig): Promise<SpecialistVerdict> {
  const tm = toTrialMatchTrial(t);
  const messages = [{ role: "system", content: STUDENT_SYSTEM }, { role: "user", content: userMessage(patient, tm) }];
  const key = `${c.url}\n${c.requestModel}\n${messages[1].content}`;
  let entry = cache.get(key);
  const first = !entry;
  if (!entry) {
    const t0 = performance.now();
    entry = post(c, messages).then((j) => ({ answer: interpret(j, tm), latencyMs: Math.round(performance.now() - t0) }));
    entry.catch(() => cache.delete(key));
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value as string);
    cache.set(key, entry);
  }
  const t1 = performance.now();
  const { answer, latencyMs } = await entry;
  const v = shapeForSlot(kind, answer);
  const unreadable = answer.verdict === "unknown";
  return {
    kind,
    ...v,
    reason: unreadable ? "Specialist output unreadable; the trial goes to the Nemotron check." : reasonOf(kind, answer, v.verdict),
    model: c.model,
    live: true,
    stub: false,
    // The judge reuses the triage call for the same (patient, trial): no second charge.
    costUsd: first ? (answer.usage.inputTokens * c.inputPer1M + answer.usage.outputTokens * c.outputPer1M) / 1_000_000 : 0,
    latencyMs: first ? latencyMs : Math.round(performance.now() - t1),
    ...(unreadable ? { error: `${kind} specialist output unreadable (${answer.check})` } : {}),
  };
}
