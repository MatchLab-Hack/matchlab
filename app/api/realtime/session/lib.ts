/**
 * Optional voice layer: OpenAI Realtime is only the ear and the voice.
 * Every clinical answer comes from MatchLab's NVIDIA Nemotron tools (screen_patient, ask_matchlab, what_if),
 * which the browser executes against our own API and hands back to the Realtime session.
 *
 * This module mints a short-lived Realtime client secret with a server-side session config,
 * so the real OPENAI_API_KEY never reaches the browser, and it guards cost:
 * - flag: MATCHLAB_VOICE must be "on" (default off),
 * - per-IP rate limit and one live session per IP,
 * - every session lives at most MAX_SESSION_SECONDS (counted here, server-side, from mint time),
 * - a running USD estimate; new sessions are refused once spent + reserved + one more session > budget.
 *
 * Cost estimate formula (documented for the submission):
 *   sessionUsd = max(seconds / 60 * USD_PER_MINUTE, tokenUsd)
 *   tokenUsd   = sum over reported response.done usage of tokens / 1e6 * price (gpt-realtime-2.1 list prices below)
 *   USD_PER_MINUTE = 0.30 is a deliberate over-estimate: ~600 audio-in tokens/min * $32/1M (~$0.02)
 *   + ~1,200 audio-out tokens/min * $64/1M (~$0.08) + transcription and context re-reads, times ~2.5 for safety.
 *   A live session reserves its worst case (MAX_SESSION_SECONDS) until it ends, so concurrent sessions cannot overshoot.
 *
 * The ledger lives in memory (per server instance / Worker isolate). It is a demo-day guard, not billing:
 * a cold start resets it, so keep the OpenAI project's own spend limit as the hard backstop.
 */

export const VOICE_MODEL = "gpt-realtime-2.1";
export const VOICE_LABEL = "Voice: OpenAI Realtime - Reasoning: NVIDIA Nemotron";
export const VOICE_NOTE =
  "Voice demo layer via OpenAI Realtime; production uses an open speech model on EU servers; patient reasoning always on Nemotron. Synthetic demo patients only.";
export const MAX_SESSION_SECONDS = 180;
export const BUDGET_USD = 10;
export const USD_PER_MINUTE = 0.3;
/** gpt-realtime-2.1 list prices, USD per 1M tokens (developers.openai.com/api/docs/pricing, 2026-12-02). */
export const PRICES = { textIn: 4, textInCached: 0.4, textOut: 24, audioIn: 32, audioInCached: 0.4, audioOut: 64 };
/** Client secret only needs to live long enough to open the WebRTC call. */
export const SECRET_TTL_SECONDS = 60;
/** A live session that has not sent a heartbeat for this long is closed and charged. */
export const STALE_SECONDS = 30;
export const RATE_LIMIT = { sessions: 4, windowSeconds: 600 };
export const CALLS_URL = "https://api.openai.com/v1/realtime/calls";
const OPENAI_BASE = "https://api.openai.com/v1";

export const VOICE_INSTRUCTIONS = `You are the voice of MatchLab, a clinical trial screening assistant for a study nurse.
You are only the ear and the voice. You never make a clinical judgement yourself.
Speak English only. Keep every reply to one to three short sentences.
Every question about a patient, a trial, eligibility, a criterion, evidence or a hypothetical change goes to a tool first:
- screen_patient screens a patient the nurse describes (pass the description as patient_summary) or a synthetic demo patient against the cached clinical trials,
- ask_matchlab answers a question about one trial result of the current screening,
- what_if re-runs the screening with a hypothetical change to the patient.
These tools run on NVIDIA Nemotron. While a tool runs, say only a short filler such as "Checking with Nemotron."
Then speak only what the tool result says: verdicts, criteria, quoted evidence and follow-up questions. Name a trial by a short form of its title, never by reading out its NCT number unless asked. Never add trials, numbers, diagnoses or medical facts that are not in the tool result.
If a tool result says something is not in the data, or returns an error, say that plainly and do not guess.
If you need missing information, such as which demo patient or which trial, ask one short follow-up question.
All patients are synthetic demo patients. Never ask for real names or identifiers.`;

const obj = (properties: Record<string, unknown>, required: string[]) => ({ type: "object", properties, required, additionalProperties: false });

export const VOICE_TOOLS = [
  {
    type: "function",
    name: "screen_patient",
    description:
      "Screen a patient against the cached open clinical trials with NVIDIA Nemotron. When the nurse describes a patient (age, sex, diagnosis, labs, medication), pass that description as patient_summary. Otherwise use the patient currently on screen, or a synthetic demo patient number (1 to 50) the nurse names. Returns ranked trials with verdicts, quoted evidence and open follow-up questions.",
    parameters: obj(
      {
        patient_id: { type: "string", description: "Synthetic demo patient number, e.g. \"7\". Empty string when the nurse describes a patient or means the patient on screen." },
        patient_summary: { type: "string", description: "The patient the nurse described, as a short English clinical summary in full sentences (age, sex, diagnoses, key labs, medication). Empty string when no patient was described." },
      },
      ["patient_id", "patient_summary"],
    ),
  },
  {
    type: "function",
    name: "ask_matchlab",
    description:
      "Ask NVIDIA Nemotron a question about one trial result of the current screening, for example why the patient is excluded, what is missing to qualify, or which evidence supports a criterion. Answers only from the criteria and the quoted evidence.",
    parameters: obj(
      {
        question: { type: "string", description: "The nurse's question, in English." },
        nct_id: { type: "string", description: "Trial id such as NCT01234567. Empty string means the top-ranked trial." },
      },
      ["question", "nct_id"],
    ),
  },
  {
    type: "function",
    name: "what_if",
    description:
      "Re-run the NVIDIA Nemotron screening with one hypothetical change to the patient, for example \"HbA1c is 7.2%\", and report which trial verdicts and criteria change.",
    parameters: obj(
      {
        change: { type: "string", description: "The hypothetical change, as one short English sentence." },
        nct_id: { type: "string", description: "Trial to focus on. Empty string means all ranked trials." },
      },
      ["change", "nct_id"],
    ),
  },
] as const;

export function sessionConfig() {
  return {
    type: "realtime",
    model: VOICE_MODEL,
    instructions: VOICE_INSTRUCTIONS,
    output_modalities: ["audio"],
    max_output_tokens: 600,
    tool_choice: "auto",
    tools: VOICE_TOOLS,
    audio: {
      input: {
        turn_detection: { type: "semantic_vad", eagerness: "medium", create_response: true, interrupt_response: true },
        transcription: { model: "gpt-4o-mini-transcribe", language: "en" },
        noise_reduction: { type: "near_field" },
      },
      output: { voice: "marin" },
    },
  };
}

export type Usage = {
  input_token_details?: { text_tokens?: number; audio_tokens?: number; cached_tokens_details?: { text_tokens?: number; audio_tokens?: number } };
  output_token_details?: { text_tokens?: number; audio_tokens?: number };
};

/** USD for one response.done usage block at gpt-realtime-2.1 list prices. */
export function usageUsd(u: Usage | undefined): number {
  if (!u) return 0;
  const i = u.input_token_details ?? {};
  const c = i.cached_tokens_details ?? {};
  const o = u.output_token_details ?? {};
  const n = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
  const textIn = Math.max(0, n(i.text_tokens) - n(c.text_tokens));
  const audioIn = Math.max(0, n(i.audio_tokens) - n(c.audio_tokens));
  return (
    (textIn * PRICES.textIn + n(c.text_tokens) * PRICES.textInCached + audioIn * PRICES.audioIn + n(c.audio_tokens) * PRICES.audioInCached +
      n(o.text_tokens) * PRICES.textOut + n(o.audio_tokens) * PRICES.audioOut) / 1e6
  );
}

export const timeUsd = (seconds: number) => (Math.min(seconds, MAX_SESSION_SECONDS) / 60) * USD_PER_MINUTE;
export const MAX_SESSION_USD = timeUsd(MAX_SESSION_SECONDS);

type Lease = { id: string; ip: string; startedAt: number; lastSeen: number; callId?: string; tokenUsd: number; ended: boolean; chargedUsd: number };

const state = { spentUsd: 0, leases: new Map<string, Lease>(), hits: new Map<string, number[]>() };

/** Test hook. */
export function __resetVoiceState() {
  state.spentUsd = 0;
  state.leases.clear();
  state.hits.clear();
}
export const ledger = () => ({ spentUsd: state.spentUsd, live: [...state.leases.values()].filter((l) => !l.ended).length });

/** Durable store (Cloudflare KV). Optional: without it the in-memory ledger above is the only guard. */
export type Kv = { get(key: string): Promise<string | null>; put(key: string, value: string, opts?: { expirationTtl?: number }): Promise<void>; delete(key: string): Promise<void> };
/** Durable caps that survive cold starts and apply across all Worker isolates. */
export const GLOBAL_CAPS = { perHour: 20, perDay: 60 };

const hourKey = (now: number) => `voice:hour:${Math.floor(now / 3_600_000)}`;
const dayKey = (now: number) => `voice:day:${Math.floor(now / 86_400_000)}`;
const ipKey = (ip: string, now: number) => `voice:ip:${ip}:${Math.floor(now / (RATE_LIMIT.windowSeconds * 1000))}`;
const liveKey = (ip: string) => `voice:live:${ip}`;
const num = async (kv: Kv, k: string) => Number((await kv.get(k)) ?? 0) || 0;

/** Checks the durable caps; returns an error response or null. KV is eventually consistent, so this is a soft global cap. */
async function kvCheck(kv: Kv, ip: string, now: number): Promise<Response | null> {
  if ((await kv.get(liveKey(ip))) !== null) return json({ error: "A voice session is already running." }, 409);
  if ((await num(kv, ipKey(ip, now))) >= RATE_LIMIT.sessions) return json({ error: "Too many voice sessions, try again in a few minutes." }, 429);
  if ((await num(kv, hourKey(now))) >= GLOBAL_CAPS.perHour) return json({ error: "The voice demo is busy, try again in a few minutes." }, 429);
  if ((await num(kv, dayKey(now))) >= GLOBAL_CAPS.perDay) return json({ error: "The voice demo budget is used up." }, 429);
  return null;
}
async function kvCount(kv: Kv, ip: string, now: number) {
  await kv.put(hourKey(now), String((await num(kv, hourKey(now))) + 1), { expirationTtl: 7200 });
  await kv.put(dayKey(now), String((await num(kv, dayKey(now))) + 1), { expirationTtl: 90_000 });
  await kv.put(ipKey(ip, now), String((await num(kv, ipKey(ip, now))) + 1), { expirationTtl: RATE_LIMIT.windowSeconds * 2 });
  await kv.put(liveKey(ip), "1", { expirationTtl: MAX_SESSION_SECONDS + 10 }); // KV minimum TTL is 60 s
}

export type Deps = { kv?: Kv; env: Record<string, string | undefined>; fetch: typeof fetch; now: () => number; randomId: () => string };

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export const voiceEnabled = (env: Deps["env"]) => (env.MATCHLAB_VOICE ?? "").trim().toLowerCase() === "on";

export function clientIp(req: Request): string {
  return req.headers.get("cf-connecting-ip") || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || req.headers.get("x-real-ip") || "local";
}

const elapsed = (l: Lease, now: number) => Math.max(0, (now - l.startedAt) / 1000);
const CALL_ID = /^rtc_[A-Za-z0-9_-]{4,120}$/;

function hangup(l: Lease, deps: Deps) {
  const key = deps.env.OPENAI_API_KEY;
  if (!l.callId || !key) return;
  deps.fetch(`${CALLS_URL}/${l.callId}/hangup`, { method: "POST", headers: { Authorization: `Bearer ${key}` } }).catch(() => {});
}

function finish(l: Lease, seconds: number, deps: Deps) {
  if (l.ended) return;
  l.ended = true;
  if (deps.kv) deps.kv.delete(liveKey(l.ip)).catch(() => {});
  l.chargedUsd = Math.max(timeUsd(seconds), l.tokenUsd);
  state.spentUsd += l.chargedUsd;
  hangup(l, deps);
}

/** Close sessions that ran out of time or went silent; returns USD still reserved by live sessions. */
function sweep(deps: Deps): number {
  const now = deps.now();
  let reserved = 0;
  for (const l of state.leases.values()) {
    if (l.ended) continue;
    const t = elapsed(l, now);
    if (t >= MAX_SESSION_SECONDS) finish(l, MAX_SESSION_SECONDS, deps);
    else if ((now - l.lastSeen) / 1000 > STALE_SECONDS) finish(l, t, deps);
    else reserved += Math.max(MAX_SESSION_USD, l.tokenUsd);
  }
  return reserved;
}

export function handleInfo(deps: Deps) {
  const reserved = sweep(deps);
  return json({
    enabled: voiceEnabled(deps.env) && !!deps.env.OPENAI_API_KEY,
    model: VOICE_MODEL,
    label: VOICE_LABEL,
    note: VOICE_NOTE,
    maxSeconds: MAX_SESSION_SECONDS,
    budget: { limitUsd: BUDGET_USD, spentUsd: round(state.spentUsd), reservedUsd: round(reserved) },
  });
}

const round = (x: number) => Math.round(x * 1000) / 1000;

export async function handleCreate(req: Request, deps: Deps): Promise<Response> {
  if (!voiceEnabled(deps.env)) return json({ error: "Voice is off (MATCHLAB_VOICE is not on)." }, 403);
  const key = deps.env.OPENAI_API_KEY;
  if (!key) return json({ error: "Voice is not configured on this server." }, 503);

  const now = deps.now();
  const ip = clientIp(req);
  const reserved = sweep(deps);

  const hits = (state.hits.get(ip) ?? []).filter((t) => now - t < RATE_LIMIT.windowSeconds * 1000);
  if (hits.length >= RATE_LIMIT.sessions) return json({ error: "Too many voice sessions, try again in a few minutes." }, 429);
  if ([...state.leases.values()].some((l) => !l.ended && l.ip === ip)) return json({ error: "A voice session is already running." }, 409);
  if (state.spentUsd + reserved + MAX_SESSION_USD > BUDGET_USD) return json({ error: "The voice demo budget is used up." }, 429);
  if (deps.kv) {
    try {
      const denied = await kvCheck(deps.kv, ip, now);
      if (denied) return denied;
    } catch {
      /* KV unavailable: fall back to the in-memory guard */
    }
  }

  let res: Response;
  try {
    res = await deps.fetch(`${OPENAI_BASE}/realtime/client_secrets`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({ expires_after: { anchor: "created_at", seconds: SECRET_TTL_SECONDS }, session: sessionConfig() }),
    });
  } catch {
    return json({ error: "Could not reach OpenAI Realtime." }, 502);
  }
  if (!res.ok) return json({ error: `OpenAI Realtime refused the session (HTTP ${res.status}).` }, 502);
  const data = (await res.json().catch(() => null)) as { value?: string; expires_at?: number } | null;
  if (!data?.value) return json({ error: "OpenAI Realtime returned no client secret." }, 502);

  hits.push(now);
  state.hits.set(ip, hits);
  if (deps.kv) await kvCount(deps.kv, ip, now).catch(() => {});
  const id = deps.randomId();
  state.leases.set(id, { id, ip, startedAt: now, lastSeen: now, tokenUsd: 0, ended: false, chargedUsd: 0 });

  return json({
    sessionId: id,
    clientSecret: data.value,
    expiresAt: data.expires_at ?? null,
    model: VOICE_MODEL,
    callsUrl: CALLS_URL,
    maxSeconds: MAX_SESSION_SECONDS,
    label: VOICE_LABEL,
    note: VOICE_NOTE,
  });
}

/**
 * Heartbeat / end of a session: { sessionId, event: "heartbeat" | "end", callId?, usage? }.
 * usage is the response.done usage block(s) since the last heartbeat; it only ever raises the charge.
 * Answers { elapsedSeconds, remainingSeconds, stop }: the client must hang up when stop is true,
 * and the server hangs up the call itself when it knows the call id.
 */
export async function handleUpdate(req: Request, deps: Deps): Promise<Response> {
  const body = (await req.json().catch(() => null)) as { sessionId?: string; event?: string; callId?: string; usage?: Usage[] } | null;
  const l = body?.sessionId ? state.leases.get(body.sessionId) : undefined;
  if (!l) return json({ error: "Unknown voice session." }, 404);
  if (l.ip !== clientIp(req)) return json({ error: "Unknown voice session." }, 404);
  const now = deps.now();
  if (!l.ended) {
    if (body?.callId && CALL_ID.test(body.callId)) l.callId = body.callId;
    if (Array.isArray(body?.usage)) for (const u of body.usage.slice(0, 50)) l.tokenUsd += usageUsd(u);
    l.lastSeen = now;
  }
  sweep(deps);
  const t = Math.min(elapsed(l, now), MAX_SESSION_SECONDS);
  if (body?.event === "end") finish(l, t, deps);
  return json({ elapsedSeconds: Math.round(t), remainingSeconds: Math.max(0, Math.round(MAX_SESSION_SECONDS - t)), stop: l.ended });
}
