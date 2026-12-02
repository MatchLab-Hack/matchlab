import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  __resetVoiceState, handleCreate, handleInfo, handleUpdate, ledger, sessionConfig, usageUsd, timeUsd,
  BUDGET_USD, MAX_SESSION_SECONDS, MAX_SESSION_USD, RATE_LIMIT, STALE_SECONDS, VOICE_MODEL, type Deps,
} from "./lib";

const FAKE_KEY = "sk-test-not-a-real-key";

function setup(env: Record<string, string | undefined> = { MATCHLAB_VOICE: "on", OPENAI_API_KEY: FAKE_KEY }) {
  let now = 1_000_000;
  let n = 0;
  const fetchMock = vi.fn(async (url: string | URL | Request, _init?: RequestInit) => {
    const u = String(url);
    if (u.endsWith("/realtime/client_secrets")) return new Response(JSON.stringify({ value: "ek_test123", expires_at: 1234, session: { id: "sess_1" } }), { status: 200 });
    if (u.includes("/hangup")) return new Response("", { status: 200 });
    return new Response("not found", { status: 404 });
  });
  const deps: Deps = { env, fetch: fetchMock as unknown as typeof fetch, now: () => now, randomId: () => `s${++n}` };
  return { deps, fetchMock, advance: (s: number) => { now += s * 1000; } };
}

const req = (ip = "1.1.1.1", body?: unknown, method = "POST") =>
  new Request("http://x/api/realtime/session", { method, headers: { "cf-connecting-ip": ip, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });

const read = async (r: Response) => ({ status: r.status, body: (await r.json()) as Record<string, any> });

beforeEach(() => __resetVoiceState());

describe("voice session route", () => {
  it("is off by default and refuses without the flag", async () => {
    const { deps, fetchMock } = setup({ OPENAI_API_KEY: FAKE_KEY });
    expect((await read(handleInfo(deps))).body.enabled).toBe(false);
    const r = await read(await handleCreate(req(), deps));
    expect(r.status).toBe(403);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("refuses when the flag is on but no key is configured", async () => {
    const { deps } = setup({ MATCHLAB_VOICE: "on" });
    expect((await read(await handleCreate(req(), deps))).status).toBe(503);
  });

  it("mints an ephemeral secret with the server-side session config and never returns the real key", async () => {
    const { deps, fetchMock } = setup();
    const r = await read(await handleCreate(req(), deps));
    expect(r.status).toBe(200);
    expect(r.body.clientSecret).toBe("ek_test123");
    expect(r.body.maxSeconds).toBe(MAX_SESSION_SECONDS);
    expect(r.body.label).toBe("Voice: OpenAI Realtime - Reasoning: NVIDIA Nemotron");
    expect(JSON.stringify(r.body)).not.toContain(FAKE_KEY);

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toBe("https://api.openai.com/v1/realtime/client_secrets");
    expect((init!.headers as Record<string, string>).Authorization).toBe(`Bearer ${FAKE_KEY}`);
    const sent = JSON.parse(String(init!.body));
    expect(sent.expires_after).toEqual({ anchor: "created_at", seconds: 60 });
    expect(sent.session.model).toBe(VOICE_MODEL);
    expect(sent.session.tools.map((t: { name: string }) => t.name)).toEqual(["screen_patient", "ask_matchlab", "what_if"]);
    expect(sent.session.instructions).toMatch(/English only/);
    expect(sent.session.instructions).toMatch(/never make a clinical judgement/i);
  });

  it("declares strict function tools", () => {
    for (const t of sessionConfig().tools) {
      expect(t.type).toBe("function");
      expect(t.parameters.additionalProperties).toBe(false);
      expect(Object.keys(t.parameters.properties).sort()).toEqual([...t.parameters.required].sort());
    }
  });

  it("allows one live session per IP and rate-limits per IP", async () => {
    const { deps, advance } = setup();
    expect((await handleCreate(req(), deps)).status).toBe(200);
    expect((await handleCreate(req(), deps)).status).toBe(409);
    expect((await handleCreate(req("2.2.2.2"), deps)).status).toBe(200);
    for (let i = 1; i < RATE_LIMIT.sessions; i++) {
      advance(STALE_SECONDS + 1); // previous session goes stale and is closed
      expect((await handleCreate(req(), deps)).status).toBe(200);
    }
    advance(STALE_SECONDS + 1);
    expect((await handleCreate(req(), deps)).status).toBe(429);
    advance(RATE_LIMIT.windowSeconds);
    expect((await handleCreate(req(), deps)).status).toBe(200);
  });

  it("counts seconds server-side and stops at the 3-minute cap, hanging up the known call", async () => {
    const { deps, fetchMock, advance } = setup();
    const { body } = await read(await handleCreate(req(), deps));
    advance(60);
    let u = await read(await handleUpdate(req("1.1.1.1", { sessionId: body.sessionId, event: "heartbeat", callId: "rtc_abc123" }, "PATCH"), deps));
    expect(u.body).toMatchObject({ elapsedSeconds: 60, remainingSeconds: 120, stop: false });
    for (let i = 0; i < 12; i++) { advance(10); await handleUpdate(req("1.1.1.1", { sessionId: body.sessionId, event: "heartbeat" }, "PATCH"), deps); }
    u = await read(await handleUpdate(req("1.1.1.1", { sessionId: body.sessionId, event: "heartbeat" }, "PATCH"), deps));
    expect(u.body.stop).toBe(true);
    expect(u.body.remainingSeconds).toBe(0);
    expect(fetchMock.mock.calls.some(([url]) => String(url) === "https://api.openai.com/v1/realtime/calls/rtc_abc123/hangup")).toBe(true);
    expect(ledger().spentUsd).toBeCloseTo(MAX_SESSION_USD, 6);
  });

  it("charges elapsed time on end, or reported token usage when that is higher", async () => {
    const { deps, advance } = setup();
    const a = (await read(await handleCreate(req(), deps))).body;
    advance(30);
    const end = await read(await handleUpdate(req("1.1.1.1", { sessionId: a.sessionId, event: "end" }, "PATCH"), deps));
    expect(end.body.stop).toBe(true);
    expect(ledger().spentUsd).toBeCloseTo(timeUsd(30), 6);

    const b = (await read(await handleCreate(req(), deps))).body;
    advance(10);
    const usage = [{ input_token_details: { audio_tokens: 20_000 }, output_token_details: { audio_tokens: 20_000 } }];
    await handleUpdate(req("1.1.1.1", { sessionId: b.sessionId, event: "end", usage }, "PATCH"), deps);
    expect(ledger().spentUsd).toBeCloseTo(timeUsd(30) + usageUsd(usage[0]), 6);
    expect(usageUsd(usage[0])).toBeCloseTo((20_000 * 32 + 20_000 * 64) / 1e6, 9);
  });

  it("refuses new sessions once the budget estimate would exceed the limit", async () => {
    const { deps, advance } = setup();
    const max = Math.floor(BUDGET_USD / MAX_SESSION_USD);
    for (let i = 0; i < max; i++) {
      const s = (await read(await handleCreate(req(`10.0.0.${i}`), deps))).body;
      expect(s.clientSecret).toBe("ek_test123");
      advance(MAX_SESSION_SECONDS);
      await handleUpdate(req(`10.0.0.${i}`, { sessionId: s.sessionId, event: "end" }, "PATCH"), deps);
    }
    const r = await read(await handleCreate(req("10.0.1.1"), deps));
    expect(r.status).toBe(429);
    expect(r.body.error).toMatch(/budget/);
    expect(ledger().spentUsd).toBeLessThanOrEqual(BUDGET_USD);
  });

  it("reserves the worst case for live sessions so parallel sessions cannot overshoot", async () => {
    const { deps } = setup();
    const max = Math.floor(BUDGET_USD / MAX_SESSION_USD);
    for (let i = 0; i < max; i++) expect((await handleCreate(req(`10.1.0.${i}`), deps)).status).toBe(200);
    expect((await handleCreate(req("10.1.1.1"), deps)).status).toBe(429);
  });

  it("does not let another IP touch a session and rejects unknown ids", async () => {
    const { deps } = setup();
    const s = (await read(await handleCreate(req(), deps))).body;
    expect((await handleUpdate(req("9.9.9.9", { sessionId: s.sessionId, event: "end" }, "PATCH"), deps)).status).toBe(404);
    expect((await handleUpdate(req("1.1.1.1", { sessionId: "nope", event: "end" }, "PATCH"), deps)).status).toBe(404);
  });

  it("does not leak upstream error bodies", async () => {
    const { deps } = setup();
    deps.fetch = (async () => new Response(JSON.stringify({ error: { message: `bad key ${FAKE_KEY}` } }), { status: 401 })) as unknown as typeof fetch;
    const r = await read(await handleCreate(req(), deps));
    expect(r.status).toBe(502);
    expect(JSON.stringify(r.body)).not.toContain(FAKE_KEY);
  });
});

import { GLOBAL_CAPS, handleCreate as hc, __resetVoiceState as reset2 } from "./lib";
describe("durable caps (KV)", () => {
  it("refuses once the global hourly cap is reached, even with a fresh in-memory state", async () => {
    reset2();
    const store = new Map<string, string>();
    const kv = { get: async (k: string) => store.get(k) ?? null, put: async (k: string, v: string) => void store.set(k, v), delete: async (k: string) => void store.delete(k) };
    const now = 1_800_000_000_000;
    store.set(`voice:hour:${Math.floor(now / 3_600_000)}`, String(GLOBAL_CAPS.perHour));
    const deps = { kv, env: { MATCHLAB_VOICE: "on", OPENAI_API_KEY: "k" }, fetch: (async () => new Response("{}")) as typeof fetch, now: () => now, randomId: () => "id" };
    const res = await hc(new Request("http://x", { method: "POST", headers: { "x-real-ip": "9.9.9.9" } }), deps);
    expect(res.status).toBe(429);
  });
});
