"use client";
/**
 * Ask MatchLab agent chat: three panes. Left: the agents (orchestrator + specialists) as contacts.
 * Middle: the conversation with the orchestrator, answers as bubbles plus structured cards.
 * Right: the agent's live view (orb trace, steps, evidence).
 * The conversation lives only in this tab: it is sent with every turn and never stored on the server.
 */
import "./agent-chat.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MatchResult, MatchTrial } from "@/engine";
import type { AgentReply, Card, TraceStep } from "@/engine/agent-chat";
import { Orb } from "./Orb";
import { OrbTrace } from "./OrbTrace";
import { ChoiceCard, CriteriaCard, FollowupsCard, RecheckCard, SpecialistCard, TrialsCard, VerdictDot, WhatIfCard } from "./Cards";
import { AGENTS, DEMO_PATIENTS, ORB, STORAGE_KEY, VERDICT_LABEL, type AgentId } from "./tokens";
import { decodeSession, encodeSession, type AgentSession } from "./open";
import { agentStepToChat, screeningBody, screenWithAgent, screenWithPipeline } from "./screening";
import { ReasoningBlock } from "./ReasoningBlock";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { ACCEPT, prepareDocument } from "@/app/components/docImage";

import { AGENT_LETTER, DEMO_PATIENT_IDS, demoOrder } from "@/app/components/demo";

/** Fictional example letters, first one listed in public/demo-docs/index.json wins (the clinic letter for patient 12 once it lands there). */
const EXAMPLE_LETTERS = [AGENT_LETTER.file, "/demo-docs/doctor-letter.png"];

const demoLabel = (id: string) => DEMO_PATIENTS.find((x) => x.id === String(id))?.label ?? `Patient ${id}`;

export type Session = AgentSession;

/** Mount point for an optional composer accessory (e.g. a voice button). */
export type ComposerApi = {
  /** Sends a chat turn; resolves to the orchestrator's reply (null when busy or failed). */
  send: (text: string) => Promise<AgentReply | null>;
  setAudioLevel: (level: number) => void;
  busy: boolean;
  /** The screening the chat has open (note + result), null before the first screening. */
  session: { note: string; result: MatchResult } | null;
  /** Runs a live screening in the chat (typed or spoken patient, or a demo patient id). */
  screen: (input: { patientId?: string; text?: string }) => Promise<{ note: string; result: MatchResult } | null>;
  /** One-line notice above the composer (voice status, microphone problems); null clears it. */
  notify: (text: string | null) => void;
  /** While the agent works: the current Nemotron reasoning step (voice overlay), else null. */
  activity: string | null;
};

type Choice = { title: string; options: { label: string; value: string | null; hint?: string }[] };
type Msg = {
  id: number;
  role: "user" | "assistant";
  text: string;
  /** What the model sees for this turn (user turns may carry a routing prefix). */
  apiText?: string;
  cards?: Card[];
  choice?: Choice;
  meta?: { grounded: boolean; costUsd: number; latencyMs: number; model: string; stub: boolean };
  pending?: boolean;
  error?: string;
  intro?: boolean;
};

const fmtUsd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);
const clock = (d: Date) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });

function Icon({ d, size = 20, stroke = 1.9 }: { d: string; size?: number; stroke?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={d} />
    </svg>
  );
}
const I = {
  back: "M15 5l-7 7 7 7",
  plus: "M12 5v14M5 12h14",
  close: "M6 6l12 12M18 6L6 18",
  panel: "M4 5h16v14H4zM15 5v14",
  send: "M12 19V5M5.5 11.5L12 5l6.5 6.5",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4.5 20a7.5 7.5 0 0115 0",
  mic: "M12 15a3 3 0 003-3V6a3 3 0 10-6 0v6a3 3 0 003 3zM6 11a6 6 0 0012 0M12 17v3",
};

function introMessages(s: Session): Msg[] {
  const trials = s.result.trials;
  const elig = trials.filter((t) => t.verdict === "eligible");
  const excl = trials.filter((t) => t.verdict === "excluded");
  const best = elig[0] ?? trials[0];
  const rows = trials.map((t) => ({ nctId: t.nctId, title: t.title, verdict: t.verdict, score: t.score, met: t.criteria.filter((c) => c.status === "met").length, violated: t.criteria.filter((c) => c.status === "violated").length, unclear: t.criteria.filter((c) => c.status === "unclear").length }));
  const unclear = best?.criteria.find((c) => c.status === "unclear" && c.question);
  const options: Choice["options"] = best
    ? [
        { label: `Why is ${best.nctId} ${best.verdict === "eligible" ? "the best match" : "ranked first"}?`, value: `Why is ${best.nctId} ${best.verdict === "eligible" ? "the best match" : "ranked first"}?` },
        { label: `What is missing to qualify for ${best.nctId}?`, value: `What is missing to qualify for ${best.nctId}?` },
        ...(excl[0] ? [{ label: `Why is ${excl[0].nctId} excluded?`, value: `Why is ${excl[0].nctId} excluded?` }] : []),
        { label: `Ask the eligibility judge for a second opinion on ${best.nctId}`, value: `Re-run the eligibility judge specialist on ${best.nctId}` },
        ...(unclear ? [{ label: `What if: ${unclear.question}`, value: `For "${unclear.question}": `, hint: "Type the answer, I check it hypothetically" }] : []),
        { label: "Something else...", value: null },
      ]
    : [{ label: "Something else...", value: null }];
  return [
    { id: 1, role: "assistant", intro: true, text: `I screened ${trials.length} trials for this patient. ${elig.length} look likely eligible${excl.length ? `, ${excl.length} ${excl.length === 1 ? "is" : "are"} excluded` : ""}. Every verdict comes with the quoted evidence from the note.`, cards: [{ type: "trials", rows }] },
    { id: 2, role: "assistant", intro: true, text: "", choice: { title: "What would you like to check?", options } },
  ];
}

export default function AgentChat({ composerAccessory }: { composerAccessory?: (api: ComposerApi) => ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [patients, setPatients] = useState<{ id: string; text: string }[]>([]);
  const [screening, setScreening] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [trace, setTrace] = useState<TraceStep[]>([]);
  const [focus, setFocus] = useState<string | undefined>();
  const [agent, setAgent] = useState<AgentId>("orchestrator");
  const [tab, setTab] = useState<"details" | "trace" | "advanced">("trace");
  const [panel, setPanel] = useState(true);
  const [level, setLevel] = useState(0);
  const [cost, setCost] = useState(0);
  // Client-only clock: rendering a time on the server mismatches the browser's (React hydration error #418).
  const [started, setStarted] = useState<Date | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [docSource, setDocSource] = useState<string | null>(null);
  const [reading, setReading] = useState<string | null>(null);
  const [readNote, setReadNote] = useState<string | null>(null);
  const [screenLabel, setScreenLabel] = useState("");
  const [voiceNote, setVoiceNote] = useState<string | null>(null);
  const idRef = useRef(10);
  const scroller = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const draftRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stepsRef = useRef<Map<string, TraceStep>>(new Map());
  // Reasoning block: the raw orchestrator steps of the last screening and its wall time.
  const [rawSteps, setRawSteps] = useState<AgentStep[]>([]);
  const [screenT0, setScreenT0] = useState(0);
  const [screenMs, setScreenMs] = useState(0);
  useEffect(() => {
    if (!screening) return;
    const id = setInterval(() => setScreenMs(performance.now() - screenT0), 100);
    return () => clearInterval(id);
  }, [screening, screenT0]);

  const start = useCallback((s: Session, lead: Msg[] = [], keepTrace = false) => {
    setSession(s);
    setMsgs([...lead, ...introMessages(s)]);
    const best = s.result.trials.find((t) => t.verdict === "eligible") ?? s.result.trials[0];
    setFocus(best?.nctId);
    if (!keepTrace) setTrace([]);
    setCost(s.result.costUsd);
  }, []);

  useEffect(() => {
    setStarted(new Date());
    try {
      const s = decodeSession(sessionStorage.getItem(STORAGE_KEY));
      if (s) start(s);
    } catch { /* storage blocked */ }
    setLoaded(true);
    fetch("/api/patients").then((r) => r.json()).then((d) => {
      const all: { id: string; text: string }[] = d.patients ?? [];
      // One stage set for Screen buttons, safe mode and the chat: demoOrder() once DEMO_PATIENT_IDS is set, else our picks.
      const ordered = DEMO_PATIENT_IDS.length ? demoOrder(all.map((p) => ({ ...p, id: String(p.id) }))) : DEMO_PATIENTS.map((x) => all.find((p) => String(p.id) === x.id)).filter((p): p is { id: string; text: string } => !!p);
      setPatients(ordered.slice(0, 4));
    }).catch(() => {});
  }, [start]);

  useEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTo({ top: el.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, [msgs]);

  /** Live screening: the orchestrator (specialists advise, Nemotron decides), plain pipeline as the fallback. */
  async function runScreening(input: { patientId?: string; text?: string }, label: string, shown: string): Promise<{ note: string; result: MatchResult } | null> {
    if (screening) return null;
    const b = screeningBody(input);
    if ("error" in b) { setErr(b.error); draftRef.current?.focus(); return null; }
    setScreening(true); setErr(null); setScreenLabel(label);
    stepsRef.current = new Map();
    setTrace([]);
    const lead: Msg = { id: ++idRef.current, role: "user", text: shown, intro: true };
    setMsgs([lead]);
    const t0 = performance.now();
    setScreenT0(t0); setScreenMs(0); setRawSteps([]);
    try {
      let d: MatchResult | null = null;
      // /api/agent streams in both modes (pipeline: retrieve -> Nemotron checks -> done; orchestrator: with specialists).
      d = await screenWithAgent(b.body, (st) => {
        stepsRef.current.set(st.id, agentStepToChat(st));
        setTrace([...stepsRef.current.values()].slice(-60));
        setRawSteps((r) => [...r, st]);
      }).catch(() => null);
      if (!d) {
        stepsRef.current = new Map();
        const now = Math.round(performance.now() - t0);
        setRawSteps([{ id: "pipeline", step: "search_trials", agent: "retrieval", model: "pipeline", startedMs: now, costUsd: 0, status: "running", summary: "Screening the open trials" }]);
        setTrace([{ step: "screen", agent: "orchestrator", model: "pipeline", startedMs: 0, endedMs: 0, costUsd: 0, status: "running", summary: "Screening candidate trials" }]);
        d = await screenWithPipeline(b.body);
        const end = Math.round(performance.now() - t0);
        setRawSteps([{ id: "pipeline", step: "search_trials", agent: "retrieval", model: "pipeline", startedMs: now, endedMs: end, costUsd: d.costUsd, status: "done", summary: `${d.trials.length} trials screened` }]);
        setTrace([{ step: "screen", agent: "orchestrator", model: d.models?.join(", ") ?? "", startedMs: 0, endedMs: end, costUsd: d.costUsd, status: "done", summary: `Screened ${d.trials.length} trials` }]);
      }
      setScreenMs(performance.now() - t0);
      if (!d.trials?.length) throw new Error("No open trials matched this patient. Add more detail (diagnosis, age, key findings) and try again.");
      const s: Session = { note: d.meta?.note ?? b.body.text ?? shown, result: d, patientLabel: label };
      try { sessionStorage.setItem(STORAGE_KEY, encodeSession(s)); } catch { /* quota */ }
      start(s, [lead], true);
      setDraft(""); setDocSource(null); setReadNote(null);
      return { note: s.note, result: s.result };
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
      setMsgs([]);
      setTrace([]);
      setRawSteps([]);
      return null;
    } finally { setScreening(false); }
  }

  /** Photo or PDF: Nemotron 3.5 Super VL reads it into an English summary the nurse can check before screening. */
  /** Super VL reads the page into a summary; uploads stop there for the nurse to check, the example letter screens right away. */
  async function readDocument(file: File, autoScreen = false) {
    setErr(null); setReading(file.name); setReadNote(null);
    const t0 = performance.now();
    let summary = "";
    try {
      const doc = await prepareDocument(file, file.name);
      const r = await fetch("/api/document", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: doc.dataUrl, filename: doc.name }) });
      const d = (await r.json().catch(() => ({}))) as { summary?: string; error?: string; model?: string };
      if (!r.ok || d.error || typeof d.summary !== "string" || !d.summary.trim()) throw new Error(d.error ?? `Reading failed (${r.status})`);
      summary = d.summary.trim();
      setDraft(summary);
      setDocSource(file.name);
      setReadNote(`Read by Nemotron 3.5 Super VL in ${((performance.now() - t0) / 1000).toFixed(1)} s.${autoScreen ? "" : " Check the summary, then screen."}`);
      if (!autoScreen) requestAnimationFrame(() => draftRef.current?.focus());
    } catch (e) {
      setErr(`Could not read ${file.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setReading(null); }
    if (autoScreen && summary) runScreening({ text: summary }, `From ${file.name}`, summary);
  }

  /** "Try: Doctor's letter": a fictional clinic letter (synthetic, no real patient) read by Super VL, then screened. */
  async function tryExampleLetter() {
    // Only letters listed in public/demo-docs/index.json: probing a missing file would log a 404 in the console.
    const listed = await fetch("/demo-docs/index.json", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { docs?: { file: string }[] } | null;
    const files = new Set((listed?.docs ?? []).map((d) => d.file));
    for (const url of EXAMPLE_LETTERS.filter((u) => files.has(u))) {
      const r = await fetch(url, { cache: "no-store" }).catch(() => null);
      if (!r?.ok || !(r.headers.get("content-type") ?? "").startsWith("image/")) continue;
      const blob = await r.blob();
      await readDocument(new File([blob], url.split("/").pop() ?? "letter.png", { type: blob.type }), true);
      return;
    }
    setErr("The example letter is not available right now. Upload a document or type a summary instead.");
  }

  function screenDraft() {
    const text = draft.trim();
    runScreening({ text }, docSource ? `From ${docSource}` : "Typed patient", text);
  }

  function newScreening() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch {}
    setSession(null); setMsgs([]); setTrace([]); setRawSteps([]); setAgent("orchestrator"); setErr(null); setFocus(undefined); setCost(0);
    requestAnimationFrame(() => draftRef.current?.focus());
  }

  const send = useCallback(async (raw: string): Promise<AgentReply | null> => {
    const text = raw.trim();
    if (!text || busy) return null;
    if (!session) { setInput(""); runScreening({ text }, "Typed patient", text); return null; }
    const to = AGENTS.find((a) => a.id === agent)!;
    const apiText = agent === "orchestrator" ? text : `Ask the ${to.name.toLowerCase()} (${agent}) specialist: ${text}`;
    const user: Msg = { id: ++idRef.current, role: "user", text, apiText };
    const pendingId = ++idRef.current;
    const history = [...msgs.filter((m) => !m.pending && !m.error && !m.intro && (m.text || m.apiText)), user].map((m) => ({ role: m.role, content: m.apiText ?? m.text }));
    setMsgs((m) => [...m, user, { id: pendingId, role: "assistant", text: "", pending: true }]);
    setInput("");
    setBusy(true);
    try {
      const r = await fetch("/api/agent-chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ messages: history, result: { trials: session.result.trials }, note: session.note, focusNctId: focus }) });
      if (!r.ok || !r.body) throw new Error((await r.json().catch(() => ({}))).error ?? `Request failed (${r.status})`);
      const reader = r.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      let reply: AgentReply | null = null;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line);
          if (ev.type === "trace") setTrace((t) => [...t, ev.step as TraceStep].slice(-60));
          else if (ev.type === "reply") reply = ev.reply as AgentReply;
          else if (ev.type === "error") throw new Error(ev.error);
        }
      }
      if (!reply) throw new Error("No reply");
      const rep = reply;
      setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: pendingId, role: "assistant", text: rep.text, cards: rep.cards, meta: { grounded: rep.grounded, costUsd: rep.costUsd, latencyMs: rep.latencyMs, model: rep.model, stub: rep.stub } } : x)));
      if (rep.focusNctId) setFocus(rep.focusNctId);
      setCost((c) => c + rep.costUsd);
      if (rep.updatedTrial) {
        const upd = rep.updatedTrial;
        setSession((s) => {
          if (!s) return s;
          const next = { ...s, result: { ...s.result, trials: s.result.trials.map((t) => (t.nctId === upd.nctId ? upd : t)) } };
          try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* quota */ }
          return next;
        });
      }
      return rep;
    } catch (e) {
      setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: pendingId, role: "assistant", text: "", error: e instanceof Error ? e.message : String(e) } : x)));
      return null;
    } finally {
      setBusy(false);
    }
  }, [agent, busy, focus, msgs, session, screening]);

  function pick(v: string | null) {
    if (v === null) { inputRef.current?.focus(); return; }
    if (v.endsWith(": ")) { setInput(v); requestAnimationFrame(() => { const el = inputRef.current; if (el) { el.focus(); el.setSelectionRange(v.length, v.length); } }); return; }
    send(v);
  }

  const trials = useMemo(() => session?.result.trials ?? [], [session]);
  // While the orchestrator works, the live orbs follow the trials its subagents are visiting.
  const liveTrials = useMemo<MatchTrial[]>(() => {
    if (session || !screening) return trials;
    const seen = new Map<string, MatchTrial>();
    for (const s of trace) if (s.trialId && !seen.has(s.trialId)) seen.set(s.trialId, { nctId: s.trialId, title: "", verdict: "not_relevant", score: 0, criteria: [] } as unknown as MatchTrial);
    return [...seen.values()];
  }, [session, screening, trace, trials]);
  const focusTrial = trials.find((t) => t.nctId === focus);
  const lastReply = [...msgs].reverse().find((m) => m.role === "assistant" && !m.pending && !m.intro && m.text);
  // Prepared questions stay on offer under the latest answer until each one is used.
  const introChoice = msgs.find((m) => m.intro && m.choice)?.choice;
  const asked = new Set(msgs.filter((m) => m.role === "user").map((m) => m.text.trim()));
  const remaining = introChoice ? introChoice.options.filter((o) => o.value === null || !asked.has(o.value.trim())) : [];
  const lastAnswerId = [...msgs].reverse().find((m) => m.role === "assistant" && !m.intro)?.id;
  const waiting = [...msgs].reverse().find((m) => m.role === "assistant" && !m.pending)?.cards?.find((c) => c.type === "followups");
  const running = trace.filter((s) => s.status === "running" && !trace.some((d) => d.status !== "running" && d.step === s.step && d.startedMs === s.startedMs && d.trialId === s.trialId));
  const lastBy = (id: AgentId) => [...trace].reverse().find((s) => (id === "orchestrator" ? s.agent === "orchestrator" : s.step.endsWith(`:${id}`)) && s.status !== "running");
  const active = AGENTS.find((a) => a.id === agent)!;
  const evidence = useMemo(() => {
    const out: { text: string; ev: string; status: string }[] = [];
    for (const m of [...msgs].reverse()) {
      for (const c of m.cards ?? []) if (c.type === "criteria") for (const it of c.items) if (it.evidence && out.length < 4 && !out.some((o) => o.ev === it.evidence)) out.push({ text: it.text, ev: it.evidence, status: it.status });
      if (out.length) break;
    }
    return out;
  }, [msgs]);
  const api: ComposerApi = {
    send: (t) => send(t),
    setAudioLevel: (l) => setLevel(Math.max(0, Math.min(1, l))),
    busy,
    session: session ? { note: session.note, result: session.result } : null,
    screen: (i) => (i.patientId ? runScreening({ patientId: i.patientId }, `Patient ${i.patientId}`, patients.find((p) => String(p.id) === i.patientId)?.text ?? `Patient ${i.patientId}`) : runScreening({ text: i.text }, "Spoken patient", i.text ?? "")),
    notify: setVoiceNote,
    activity: busy || screening ? ([...rawSteps].reverse().find((s) => s.status === "running")?.summary ?? (screening ? "Screening the open trials" : "Nemotron is reasoning")) : null,
  };

  function preview(id: AgentId): { text: string; amber?: boolean } {
    if (id === "orchestrator") {
      if (busy) return { text: "Working on it..." };
      if (waiting && waiting.type === "followups") return { text: `Waiting for you: ${waiting.items[0]?.question ?? ""}`, amber: true };
      if (screening) return { text: "Screening the open trials..." };
      return { text: lastReply?.text || (session ? "Ask me about this screening" : "Tell me about a patient to start") };
    }
    const s = lastBy(id);
    return { text: s ? s.summary : AGENTS.find((a) => a.id === id)!.role };
  }

  return (
    <div className={`ac-root relative grid h-[calc(100dvh-8rem)] min-h-[600px] grid-cols-1 overflow-hidden rounded-2xl bg-[var(--ac-mid)] shadow-card min-[768px]:grid-cols-[260px_minmax(0,1fr)] ${panel ? "min-[1100px]:grid-cols-[250px_minmax(0,1fr)_320px] min-[1440px]:grid-cols-[300px_minmax(0,1fr)_360px]" : "min-[1100px]:grid-cols-[250px_minmax(0,1fr)] min-[1440px]:grid-cols-[300px_minmax(0,1fr)]"}`}>
      {/* Left: agents */}
      <aside className="hidden min-h-0 flex-col bg-[var(--ac-left)] md:flex" aria-label="Agents">
        <div className="flex items-center justify-between px-[16px] pb-[10px] pt-[16px]">
          <p className="px-1 text-[17px] font-medium tracking-[-0.01em] text-[var(--ac-ink)]">Agents</p>
          <div className="flex gap-[10px]">
            <button type="button" className="ac-btn-round" title="New screening" aria-label="New screening" disabled={screening} onClick={newScreening}><Icon d={I.plus} /></button>
          </div>
        </div>
        <nav className="ac-scroll flex min-h-0 flex-1 flex-col gap-[2px] overflow-y-auto px-[14px] pt-[8px]">
          {AGENTS.map((a, i) => {
            const p = preview(a.id);
            const isRunning = a.id === "orchestrator" ? busy || screening : running.some((s) => s.step.endsWith(`:${a.id}`));
            return (
              <div key={a.id}>
                {i === 1 && <p className="px-[12px] pb-[6px] pt-[14px] text-[13px] text-[var(--ac-faint)]">Specialist subagents</p>}
                <button type="button" aria-current={agent === a.id} onClick={() => setAgent(a.id)} className="ac-contact flex w-full items-center gap-[12px] rounded-[14px] px-[12px] py-[10px] text-left">
                  <span className="relative">
                    <Orb tint={a.tint} family={a.bot} size={a.id === "orchestrator" ? 40 : 34} thinking={isRunning} level={a.id === "orchestrator" ? level : 0} className={a.id === "orchestrator" ? "" : "mx-[3px]"} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center justify-between gap-2">
                      <span className="truncate text-[16px] font-medium text-[var(--ac-ink)]">{a.name}</span>
                      {isRunning ? <span className="pulse-dot h-[8px] w-[8px] shrink-0 rounded-full" style={{ background: a.tint }} /> : p.amber ? <span className="h-[8px] w-[8px] shrink-0 rounded-full bg-[var(--ac-unc)]" /> : null}
                    </span>
                    <span className={`block truncate text-[14.5px] ${p.amber ? "text-[var(--ac-unc-text)]" : "text-[var(--ac-sub)]"}`} title={p.text}>{p.text}</span>
                  </span>
                </button>
              </div>
            );
          })}
          {trials.length > 0 && (
            <>
              <p className="px-[12px] pb-[6px] pt-[14px] text-[13px] text-[var(--ac-faint)]">Trials in this screening</p>
              {trials.map((t) => (
                <button key={t.nctId} type="button" onClick={() => setFocus(t.nctId)} aria-current={focus === t.nctId} className="ac-contact flex w-full items-center gap-[12px] rounded-[12px] px-[12px] py-[7px] text-left">
                  <span className="flex w-[40px] shrink-0 justify-center"><VerdictDot v={t.verdict} size={10} /></span>
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-medium text-[var(--ac-ink)]">{t.nctId}</span>
                    <span className="block truncate text-[13px] text-[var(--ac-sub)]" title={`${VERDICT_LABEL[t.verdict]} · ${t.title}`}>{VERDICT_LABEL[t.verdict]} · {t.title}</span>
                  </span>
                </button>
              ))}
            </>
          )}
        </nav>
        <div className="flex items-center gap-[10px] px-[16px] pb-[16px] pt-[10px]">
          <span className="ac-btn-round shrink-0" aria-hidden title="Study nurse"><Icon d={I.user} /></span>
          <span className="ac-pill flex h-[40px] min-w-0 flex-1 items-center justify-center gap-2 px-4 text-[15px] font-medium text-[var(--ac-ink)]" title={session ? session.patientLabel : undefined}>
            <span className="truncate">{session ? session.patientLabel : screening ? screenLabel : "No patient yet"}</span>
            <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[#76b900]" />
          </span>
        </div>
      </aside>

      {/* Middle: conversation */}
      <section className="relative flex min-h-0 flex-col" aria-label="Conversation">
        <div className="pointer-events-none absolute inset-x-0 top-0 z-10 flex justify-center bg-[linear-gradient(to_bottom,var(--ac-mid)_62%,transparent)] pb-[22px] pt-[14px]">
          <div className="ac-pill pointer-events-auto flex h-[46px] items-center gap-[10px] pl-[12px] pr-[18px]">
            <Orb tint={active.tint} family={active.bot} size={24} thinking={busy} level={agent === "orchestrator" ? level : 0} />
            <span className="text-[16px] font-medium text-[var(--ac-ink)]">{active.name}</span>
          </div>
        </div>
        {!panel && (
          <button type="button" onClick={() => setPanel(true)} className="ac-btn-round absolute right-[16px] top-[17px] z-10 hidden min-[1100px]:inline-flex" title="Show the live panel" aria-label="Show the live panel"><Icon d={I.panel} /></button>
        )}
        <div ref={scroller} className="ac-scroll min-h-0 flex-1 overflow-y-auto px-[20px] pb-[24px] pt-[78px] lg:px-[24px]">
          <p className="min-h-[21px] pb-[18px] text-center text-[14px] text-[var(--ac-faint)]">{started ? `Today ${clock(started)}` : ""}</p>
          {!session && !screening && loaded && (
            <div className="flex flex-col items-start gap-[8px]">
              <div className="ac-bubble ac-in max-w-[680px] px-[14px] py-[9px] text-[16px] leading-[1.5]">Hi, I&rsquo;m MatchLab. Tell me about a patient: type or paste a summary, or upload a doctor&rsquo;s letter or lab report. I screen the open trials live, then you can ask me anything about the result.</div>
              <div className="ac-bubble ac-in w-full max-w-[680px] px-[14px] pb-[12px] pt-[12px]">
                <label htmlFor="ac-patient" className="block pb-[8px] text-[15px] font-semibold text-[var(--ac-ink)]">Patient summary</label>
                <textarea
                  id="ac-patient"
                  name="patient"
                  ref={draftRef}
                  value={draft}
                  onChange={(e) => { setDraft(e.target.value); if (!e.target.value) { setDocSource(null); setReadNote(null); } }}
                  onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) { e.preventDefault(); screenDraft(); } }}
                  rows={3}
                  disabled={!!reading}
                  placeholder="e.g. 58-year-old woman with type 2 diabetes for 9 years, HbA1c 8.4% on metformin, BMI 33, no insulin, eGFR 72."
                  className="block w-full resize-y rounded-[12px] bg-[#fafbf7] px-[12px] py-[10px] text-[15.5px] leading-[1.5] text-[var(--ac-ink)] shadow-[0_0_0_1px_var(--ac-line)] placeholder:text-[var(--ac-faint)] focus:shadow-[0_0_0_2px_var(--ac-blue)] focus:outline-none disabled:opacity-60"
                />
                {readNote && <p className="pt-[6px] text-[13.5px] text-[var(--ac-sub)]">{readNote}</p>}
                <div className="flex flex-wrap items-center gap-[8px] pt-[10px]">
                  <button type="button" onClick={screenDraft} disabled={!!reading || draft.trim().length < 20} className="inline-flex h-[38px] items-center gap-2 rounded-full bg-[var(--ac-blue)] px-[16px] text-[15px] font-semibold text-white transition-[background-color,opacity,transform] duration-150 hover:bg-[var(--ac-blue-strong)] active:scale-[0.97] disabled:opacity-45">
                    Screen this patient
                  </button>
                  <input ref={fileRef} id="ac-document" name="document" type="file" accept={ACCEPT} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) readDocument(f); }} />
                  <button type="button" onClick={() => fileRef.current?.click()} disabled={!!reading} className="inline-flex h-[38px] items-center gap-2 rounded-full bg-[#fafbf7] px-[14px] text-[15px] font-medium text-[var(--ac-ink)] shadow-[0_0_0_1px_var(--ac-line)] transition-colors duration-150 hover:bg-[var(--ac-active)] disabled:opacity-60">
                    {reading ? <><span className="pulse-dot h-[8px] w-[8px] rounded-full" style={{ background: ORB.orchestrator }} />Reading {reading}...</> : "Upload photo or PDF"}
                  </button>
                  {!reading && (
                    <button type="button" onClick={tryExampleLetter} title="A fictional clinic letter: Nemotron 3.5 Super VL reads it, then MatchLab screens the patient" className="inline-flex h-[38px] items-center rounded-full px-[10px] text-[15px] font-medium text-[var(--ac-blue)] transition-colors duration-150 hover:bg-[var(--ac-active)]">
                      Try: Doctor&rsquo;s letter
                    </button>
                  )}
                  <span className="text-[13px] text-[var(--ac-faint)]">{reading ? "Nemotron 3.5 Super VL reads the page" : "Cmd/Ctrl + Enter to screen"}</span>
                </div>
                {patients.length > 0 && (
                  <div className="mt-[12px] border-t border-[var(--ac-line)] pt-[10px]">
                    <p className="pb-[6px] text-[13.5px] font-medium text-[var(--ac-sub)]">Or pick an example patient</p>
                    <div className="grid grid-cols-2 gap-[6px]">
                      {patients.map((p) => (
                        <button key={p.id} type="button" disabled={!!reading} title={p.text} onClick={() => runScreening({ patientId: p.id }, `Patient ${p.id}`, p.text)} className="flex min-w-0 items-center gap-[8px] rounded-[12px] bg-[#fafbf7] px-[10px] py-[7px] text-left text-[14px] leading-snug text-[var(--ac-ink)] shadow-[0_0_0_1px_var(--ac-line)] transition-colors duration-150 hover:bg-[var(--ac-active)] disabled:opacity-60">
                          <span className="shrink-0 text-[12.5px] font-semibold text-[var(--ac-blue)]">P{p.id}</span>
                          <span className="truncate">{demoLabel(p.id)}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <p className="pt-[8px] text-[13px] text-[var(--ac-faint)]">Upload synthetic or de-identified documents only. Personal data is removed from patient text before every model call.</p>
              </div>
              {err && <p role="alert" className="max-w-[680px] text-[15px] font-medium text-[var(--ac-viol)]">{err}</p>}
            </div>
          )}
          <ol className="flex flex-col gap-[8px]">
            {msgs.map((m, i) => {
              const prev = msgs[i - 1];
              const gap = prev && prev.role !== m.role ? "mt-[16px]" : "";
              if (m.role === "user") return (
                <li key={m.id} className={`flex flex-col gap-[14px] ${gap}`}>
                  <div className="ac-in flex justify-end">
                    <p className="ac-user max-w-[min(680px,75%)] whitespace-pre-wrap px-[16px] py-[9px] text-[16px] leading-[1.5]" title={m.intro ? m.text : undefined}><span className={m.intro ? "line-clamp-5" : ""}>{m.text}</span></p>
                  </div>
                  {m.intro && i === 0 && (screening || rawSteps.length > 0) && <ReasoningBlock steps={rawSteps} running={screening} elapsedMs={screenMs} />}
                </li>
              );
              return (
                <li key={m.id} className={`flex flex-col items-start gap-[8px] ${gap}`}>
                  {m.pending && (
                    <div className="ac-bubble ac-in flex items-center gap-3 px-[14px] py-[11px] text-[15px] text-[var(--ac-sub)]" aria-busy="true">
                      <span className="ac-typing flex gap-1"><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /></span>
                      {running.at(-1)?.summary ?? "Thinking"}
                    </div>
                  )}
                  {m.error && (
                    <div className="ac-bubble flex items-center gap-3 px-[14px] py-[10px] text-[15px] text-[var(--ac-viol)]">
                      Could not answer: {m.error}
                    </div>
                  )}
                  {m.text && <div className="ac-bubble ac-in max-w-[min(760px,80%)] whitespace-pre-wrap px-[14px] py-[9px] text-[16px] leading-[1.5]">{m.text}</div>}
                  {m.cards?.map((c, k) => <CardView key={k} c={c} onAsk={(t) => send(t)} onAnswer={(q) => pick(q ? `For "${q}": ` : null)} busy={busy} />)}
                  {m.choice && <ChoiceCard title={m.choice.title} options={m.choice.options} onPick={pick} disabled={busy} />}
                  {m.id === lastAnswerId && !m.pending && remaining.some((o) => o.value !== null) && <ChoiceCard title="Ask next" options={remaining} onPick={pick} disabled={busy} />}
                  {m.meta && (
                    <p className="tnum px-[4px] text-[12.5px] text-[var(--ac-faint)]">
                      {m.meta.grounded ? "Grounded in the screening data" : "Not in the data"} · {(m.meta.latencyMs / 1000).toFixed(1)} s · {fmtUsd(m.meta.costUsd)}{m.meta.stub ? " · demo mode" : ""}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
        </div>
        <form className="px-[20px] pb-[16px] lg:px-[24px]" onSubmit={(e) => { e.preventDefault(); if (input.trim()) send(input); else inputRef.current?.focus(); }}>
          {voiceNote && (
            <p role="status" className="ac-in mb-[8px] flex items-center justify-center gap-2 text-center text-[13.5px] text-[var(--ac-sub)]">
              {voiceNote}
              <button type="button" onClick={() => setVoiceNote(null)} className="text-[var(--ac-faint)] hover:text-[var(--ac-ink)]" aria-label="Dismiss"><Icon d={I.close} size={13} /></button>
            </p>
          )}
          <div className="ac-composer flex h-[54px] items-center gap-[10px] pl-[9px] pr-[8px]">
            <button type="button" className="inline-flex h-[36px] w-[36px] shrink-0 items-center justify-center rounded-full bg-[var(--ac-bubble)] text-[var(--ac-sub)] transition-colors duration-150 hover:bg-[var(--ac-active)]" title={session ? "Ask a what-if" : "Attach a photo or PDF"} aria-label={session ? "Ask a what-if" : "Attach a photo or PDF"} disabled={screening || !!reading} onClick={() => { if (!session) { fileRef.current?.click(); return; } setInput((v) => v || "What if "); inputRef.current?.focus(); }}><Icon d={I.plus} size={18} /></button>
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={screening || !!reading}
              placeholder={session ? (focusTrial && agent === "orchestrator" ? `Message MatchLab about ${focusTrial.nctId}` : `Message ${active.name}`) : screening ? "Screening the trials..." : "Describe a patient to screen, or press + to attach a document"}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--ac-ink)] placeholder:text-[var(--ac-faint)]"
              id="ac-message"
              name="message"
              autoComplete="off"
              aria-label="Message"
            />
            {/* Right slot: the voice accessory (only mounted when voice is on) while empty, the send button once there is text. Never a dead control. */}
            {input.trim() ? (
              <button type="submit" disabled={busy || screening} title={session ? "Send" : "Screen this patient"} className="ac-in inline-flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full bg-[var(--ac-blue)] text-white transition-[background-color,opacity,transform] duration-150 hover:bg-[var(--ac-blue-strong)] active:scale-95 disabled:opacity-45" aria-label="Send">
                <Icon d={I.send} size={19} stroke={2.1} />
              </button>
            ) : composerAccessory ? composerAccessory(api) : null}
          </div>
        </form>
      </section>

      {/* Right: the agent's live view */}
      {panel && (
        <aside className="hidden min-h-0 flex-col border-l border-[var(--ac-line)] bg-[var(--ac-mid)] min-[1100px]:flex" aria-label="Live panel">
          <div className="flex items-center justify-end gap-[10px] px-[16px] pt-[16px]">
            <Link href="/screen" className="mr-auto rounded-full px-[6px] text-[13.5px] font-medium text-[var(--ac-sub)] underline-offset-4 hover:text-[var(--ac-ink)] hover:underline" title="The same screening as a form, without the chat">Classic view</Link>
            <Link href="/models" className="ac-btn-round" title="How the models work" aria-label="How the models work"><Icon d="M12 8h.01M11 12h1v5h1M12 21a9 9 0 100-18 9 9 0 000 18z" /></Link>
            <button type="button" onClick={() => setPanel(false)} className="ac-btn-round" title="Hide panel" aria-label="Hide panel"><Icon d={I.close} /></button>
          </div>
          <div className="ac-scroll flex min-h-0 flex-1 flex-col overflow-y-auto px-[18px] pb-[18px]">
            <div className="flex flex-col items-center pt-[6px]">
              <Orb tint={active.tint} family={active.bot} size={68} thinking={busy || screening} level={agent === "orchestrator" ? level : 0} />
              <p className="ac-serif mt-[12px] text-[26px] leading-tight text-[var(--ac-ink)]">{active.name}</p>
              <p className="mt-[2px] text-[13.5px] text-[var(--ac-sub)]">{active.model}</p>
              <div role="tablist" className="mt-[14px] flex gap-[4px]">
                {(["details", "trace", "advanced"] as const).map((t) => (
                  <button key={t} role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className="ac-seg px-[12px] py-[5px] text-[14.5px] capitalize">{t}</button>
                ))}
              </div>
            </div>
            {tab === "trace" && (
              <div className="mt-[16px] flex flex-col gap-[14px]">
                <figure>
                  <div className="overflow-hidden rounded-[18px] bg-[#1a1614] p-[8px] shadow-[0_8px_24px_rgb(0_0_0/0.18)]">
                    <OrbTrace trials={liveTrials} trace={trace} focus={focus} thinking={busy || screening} level={level} />
                    <div className="flex justify-center gap-[6px] pb-[4px] pt-[2px]">
                      {AGENTS.map((a) => <span key={a.id} className="h-[6px] w-[14px] rounded-full" style={{ background: a.tint, opacity: agent === a.id ? 1 : 0.45 }} />)}
                    </div>
                  </div>
                  <figcaption className="mt-[8px] text-center text-[13.5px] text-[var(--ac-sub)]">MatchLab&rsquo;s live trace</figcaption>
                </figure>
                <PanelSection title="Steps">
                  {trace.filter((s) => s.status !== "running").length === 0 ? <p className="text-[14px] text-[var(--ac-faint)]">Steps appear here while the agents work.</p> : (
                    <ul className="flex flex-col gap-[8px]">
                      {trace.filter((s) => s.status !== "running").slice(-7).map((s, i) => (
                        <li key={i} className="flex items-start gap-[10px] text-[14px] leading-snug">
                          <span className="mt-[5px] h-[8px] w-[8px] shrink-0 rounded-full" style={{ background: s.status === "error" ? ORB.excluded : s.agent === "specialist" ? (s.step.endsWith("triage") ? ORB.triage : ORB.judge) : ORB.orchestrator }} />
                          <span className="min-w-0 flex-1 text-[var(--ac-ink)]">{s.summary}</span>
                          {s.costUsd > 0 && <span className="tnum shrink-0 text-[12.5px] text-[var(--ac-faint)]">{fmtUsd(s.costUsd)}</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </PanelSection>
                {evidence.length > 0 && (
                  <PanelSection title="Evidence from the note">
                    <ul className="flex flex-col gap-[10px]">
                      {evidence.map((e, i) => (
                        <li key={i} className="border-l-2 pl-[10px] text-[14px] leading-[1.45]" style={{ borderColor: e.status === "met" ? ORB.eligible : e.status === "violated" ? ORB.excluded : ORB.unclear }}>
                          <span className="italic text-[var(--ac-ink)]">&ldquo;{e.ev}&rdquo;</span>
                          <span className="mt-[2px] block truncate text-[12.5px] text-[var(--ac-faint)]" title={e.text}>{e.text}</span>
                        </li>
                      ))}
                    </ul>
                  </PanelSection>
                )}
              </div>
            )}
            {tab === "details" && (
              <div className="mt-[16px] flex flex-col gap-[14px]">
                <PanelSection title="Role"><p className="text-[14.5px] leading-[1.5] text-[var(--ac-ink)]">{active.role}.</p></PanelSection>
                {agent === "orchestrator" ? (
                  <PanelSection title="Tools">
                    <ul className="flex flex-col gap-[6px] text-[14px] text-[var(--ac-ink)]">
                      {[["Read result", "trials, criteria, evidence"], ["Re-run specialist", "second opinion per trial"], ["Re-check criteria", "fresh criterion check"], ["What if", "hypothetical, never saved"]].map(([a, b]) => <li key={a} className="flex justify-between gap-3"><span>{a}</span><span className="text-right text-[var(--ac-sub)]">{b}</span></li>)}
                    </ul>
                  </PanelSection>
                ) : (
                  <PanelSection title="How to use"><p className="text-[14.5px] leading-[1.5] text-[var(--ac-ink)]">Message it about a trial (it uses the trial in focus) and it screens that trial again; when it disagrees with MatchLab the trial is marked &ldquo;unclear, please check&rdquo;.</p></PanelSection>
                )}
                {focusTrial && (
                  <PanelSection title="Trial in focus">
                    <p className="text-[14.5px] font-medium text-[var(--ac-ink)]">{focusTrial.nctId}</p>
                    <p className="text-[14px] text-[var(--ac-sub)]">{focusTrial.title}</p>
                    <p className="mt-[6px] flex items-center gap-2 text-[14px] text-[var(--ac-ink)]"><VerdictDot v={focusTrial.verdict} />{VERDICT_LABEL[focusTrial.verdict]} · confidence {Math.round(focusTrial.score * 100)}%</p>
                  </PanelSection>
                )}
              </div>
            )}
            {tab === "advanced" && (
              <div className="mt-[16px] flex flex-col gap-[14px]">
                <PanelSection title="Session">
                  <Row k="Cost so far" v={fmtUsd(cost)} />
                  <Row k="Messages" v={String(msgs.filter((m) => m.role === "user").length)} />
                  <Row k="Models" v={(session?.result.models ?? []).length ? `${(session?.result.models ?? []).length} in this screening` : "-"} />
                </PanelSection>
                <PanelSection title="Privacy">
                  <p className="text-[14px] leading-[1.5] text-[var(--ac-ink)]">Personal data is removed from patient text before every model call. Document photos are read by Nemotron 3.5 Super VL first; the extracted summary is scrubbed before matching. No database - demo patients are synthetic or public TREC cases. Decision support only. The physician decides.</p>
                </PanelSection>
              </div>
            )}
          </div>
        </aside>
      )}
    </div>
  );
}

function PanelSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <p className="px-[4px] pb-[6px] text-[13px] text-[var(--ac-faint)]">{title}</p>
      <div className="ac-card px-[14px] py-[12px]">{children}</div>
    </section>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return <p className="tnum flex justify-between py-[2px] text-[14px]"><span className="text-[var(--ac-ink)]">{k}</span><span className="text-[var(--ac-sub)]">{v}</span></p>;
}

function CardView({ c, onAsk, onAnswer, busy }: { c: Card; onAsk: (t: string) => void; onAnswer: (q: string) => void; busy: boolean }) {
  if (c.type === "trials") return <TrialsCard rows={c.rows} onAsk={onAsk} />;
  if (c.type === "criteria") return <CriteriaCard card={c} />;
  if (c.type === "followups") return <FollowupsCard card={c} onAnswer={onAnswer} disabled={busy} />;
  if (c.type === "whatif") return <WhatIfCard card={c} />;
  if (c.type === "recheck") return <RecheckCard card={c} />;
  if (c.type === "specialist") {
    const a = AGENTS.find((x) => x.id === c.specialist)!;
    return <SpecialistCard card={c} name={a.name} tint={a.tint} />;
  }
  return null;
}

export type { MatchTrial };
