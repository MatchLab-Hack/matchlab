/**
 * npm run demo:cache [-- --base https://matchlab-app.pages.dev]
 *
 * Records real production responses for demo safe mode (`?demo=safe`) into public/demo-cache/:
 * the first example patients (match + prepared Ask questions on the auto-opened trial) and the demo
 * documents (document read + match on the extracted summary + prepared questions), each with its
 * measured wall-clock latency. Requests mirror exactly what the UI sends, so replay keys match.
 * Synthetic demo data only; no keys are sent or stored. Nothing is written unless all patients succeed.
 */
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGENT_LETTER, DEMO_AGENT, DEMO_DOCS, SUGGEST, agentPrepared, demoDocName, demoKey, demoRecorded, type DemoEntry, type DemoFixture, type DemoIndex } from "../app/components/demo";

type Trial = { nctId: string; title: string; verdict: string; criteria: unknown[]; screen?: { verdict: string } };
type Match = { trials: Trial[]; meta?: { note?: string } };

const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
const BASE = (arg("base") ?? process.env.MATCHLAB_BASE ?? "https://matchlab-app.pages.dev").replace(/\/$/, "");
const OUT = join(process.cwd(), "public", "demo-cache");

async function call(entries: DemoEntry[], method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
  const t0 = performance.now();
  const r = await fetch(`${BASE}${path}`, { method, headers: body ? { "content-type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(180_000) });
  const latencyMs = Math.round(performance.now() - t0);
  const text = await r.text();
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new Error(`${method} ${path}: ${r.status}, not JSON: ${text.slice(0, 120)}`); }
  if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${JSON.stringify(json).slice(0, 200)}`);
  entries.push({ key: demoKey(method, path, body), method, path, status: r.status, latencyMs, body: json });
  console.log(`  ${method} ${path} ${r.status} ${(latencyMs / 1000).toFixed(1)} s`);
  return json;
}

/** A streamed (NDJSON) POST: keeps every chunk with its arrival time, returns the parsed events. */
async function callStream(entries: DemoEntry[], path: string, body: unknown): Promise<Record<string, unknown>[]> {
  const t0 = performance.now();
  const r = await fetch(`${BASE}${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(240_000) });
  if (!r.ok || !r.body) throw new Error(`POST ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`);
  const reader = r.body.getReader();
  const dec = new TextDecoder();
  const chunks: { t: number; text: string }[] = [];
  let all = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    const text = dec.decode(value, { stream: true });
    if (!text) continue;
    chunks.push({ t: Math.round(performance.now() - t0), text });
    all += text;
  }
  const events = all.split("\n").map((l) => l.trim()).filter(Boolean).map((l) => JSON.parse(l) as Record<string, unknown>);
  const err = events.find((e) => e.type === "error");
  if (err) throw new Error(`POST ${path}: stream error ${String(err.error)}`);
  const latencyMs = Math.round(performance.now() - t0);
  entries.push({ key: demoKey("POST", path, body), method: "POST", path, status: r.status, latencyMs, body: null, stream: { contentType: r.headers.get("content-type") ?? "application/x-ndjson; charset=utf-8", chunks } });
  console.log(`  POST ${path} ${r.status} ${(latencyMs / 1000).toFixed(1)} s, ${chunks.length} chunks`);
  return events;
}

/** The agent chat's screening: POST /api/agent exactly as the page sends it ({patientId} or {text}, plus stream:true). */
async function agentRun(entries: DemoEntry[], input: { patientId?: string; text?: string }): Promise<Match> {
  const events = await callStream(entries, "/api/agent", { ...input, stream: true });
  const result = events.find((e) => e.type === "result")?.result as Match | undefined;
  if (!result?.trials?.length) throw new Error("/api/agent: no result event");
  return result;
}

/** Agent chat: the page's prepared questions for one demo patient, asked in order with the page's history. */
async function recordAgent(m: Match, text: string): Promise<DemoEntry[]> {
  const entries: DemoEntry[] = [];
  const note = m.meta?.note ?? text;
  let trials = m.trials;
  let { focus, questions } = agentPrepared(trials);
  const history: { role: "user" | "assistant"; content: string }[] = [];
  for (const q of questions) {
    history.push({ role: "user", content: q });
    const events = await callStream(entries, "/api/agent-chat", { messages: [...history], result: { trials }, note, focusNctId: focus });
    const reply = events.find((e) => e.type === "reply")?.reply as { text?: string; focusNctId?: string; updatedTrial?: Trial } | undefined;
    if (!reply) throw new Error("agent-chat: no reply event");
    history.push({ role: "assistant", content: reply.text ?? "" });
    if (reply.focusNctId) focus = reply.focusNctId;
    if (reply.updatedTrial) { const u = reply.updatedTrial; trials = trials.map((t) => (t.nctId === u.nctId ? u : t)); }
  }
  return entries;
}

/** The trial the UI opens first, and the note it sends with Ask. */
async function askPrepared(entries: DemoEntry[], m: Match, text: string) {
  const top = m.trials.find((t) => t.screen?.verdict !== "unlikely");
  if (!top) { console.log("  no shortlisted trial, no Ask recordings"); return; }
  const note = m.meta?.note ?? text;
  for (const question of SUGGEST) {
    await call(entries, "POST", "/api/ask", { nctId: top.nctId, question, note, result: { nctId: top.nctId, title: top.title, criteria: top.criteria } });
  }
}

async function main() {
  console.log(`Recording demo fixtures from ${BASE}`);
  const fixtures: DemoFixture[] = [];
  const recordedAt = new Date().toISOString();

  const common: DemoEntry[] = [];
  const { patients } = (await call(common, "GET", "/api/patients")) as { patients: { id: string; text: string }[] };
  fixtures.push({ scenario: "patients", label: "Demo patient list", recordedAt, base: BASE, entries: common });

  const matched: { p: { id: string; text: string }; m: Match; agent: Match }[] = [];
  for (const p of demoRecorded(patients)) {
    console.log(`Patient ${p.id}`);
    const entries: DemoEntry[] = [];
    const m = (await call(entries, "POST", "/api/match", { patientId: p.id })) as Match;
    // The agent chat screens through the /api/agent stream; record it so ?demo=safe replays the whole /agent flow.
    const agent = await agentRun(entries, { patientId: p.id });
    matched.push({ p, m, agent });
    await askPrepared(entries, m, p.text);
    fixtures.push({ scenario: `patient-${p.id}`, label: `Patient ${p.id}`, recordedAt, base: BASE, entries });
  }

  // Agent chat (skipped when the deployment has no /api/agent-chat yet). Reuses the recorded /api/agent result,
  // so the trials and note match what /agent replays from the patient fixture.
  const demo = matched[DEMO_AGENT.patientIndex];
  if (demo) {
    console.log(`Agent chat, patient ${demo.p.id}`);
    try {
      const entries = await recordAgent(demo.agent, demo.p.text);
      fixtures.push({ scenario: `agent-patient-${demo.p.id}`, label: `Agent chat, patient ${demo.p.id}`, recordedAt, base: BASE, entries });
    } catch (e) {
      console.log(`  skipped: ${e instanceof Error ? e.message : e}`);
    }
  }

  for (const d of [...DEMO_DOCS, AGENT_LETTER]) {
    const name = demoDocName(d.file);
    const img = await fetch(`${BASE}${d.file}`).catch(() => null);
    if (!img?.ok || !(img.headers.get("content-type") ?? "").startsWith("image/")) { console.log(`Document ${name}: not on ${BASE}, skipped`); continue; }
    console.log(`Document ${name}`);
    const entries: DemoEntry[] = [];
    try {
      const image = `data:${img.headers.get("content-type")};base64,${Buffer.from(await img.arrayBuffer()).toString("base64")}`;
      const doc = (await call(entries, "POST", "/api/document", { image, filename: name })) as { summary: string };
      const m = (await call(entries, "POST", "/api/match", { text: doc.summary })) as Match;
      await agentRun(entries, { text: doc.summary.trim() });
      await askPrepared(entries, m, doc.summary);
      fixtures.push({ scenario: `doc-${name.replace(/\.[^.]+$/, "")}`, label: d.label, recordedAt, base: BASE, entries });
    } catch (e) {
      console.log(`  skipped: ${e instanceof Error ? e.message : e}`);
    }
  }

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });
  for (const fx of fixtures) writeFileSync(join(OUT, `${fx.scenario}.json`), JSON.stringify(fx) + "\n");
  const index: DemoIndex = { recordedAt, base: BASE, files: fixtures.map((f) => `${f.scenario}.json`) };
  writeFileSync(join(OUT, "index.json"), JSON.stringify(index, null, 2) + "\n");
  console.log(`Wrote ${readdirSync(OUT).length} files to public/demo-cache/ (${fixtures.reduce((n, f) => n + f.entries.length, 0)} recorded responses)`);
}

main().catch((e) => { console.error(`demo:cache failed, nothing written: ${e instanceof Error ? e.message : e}`); process.exit(1); });
