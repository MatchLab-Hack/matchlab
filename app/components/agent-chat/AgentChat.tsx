"use client";
/**
 * Ask MatchLab agent chat: three panes. Left: the agents (orchestrator + specialists) as contacts.
 * Middle: the conversation with the orchestrator, answers as bubbles plus structured cards.
 * Right: the agent's live view (orb trace, steps, evidence).
 * The conversation lives only in this tab: it is sent with every turn and never stored on the server.
 */
import { AgentCarousel, PipelineSteps } from "@/app/components/agent-panel/AgentPanel";
import PatientMorph from "@/app/components/agent-panel/PatientMorph";
import "./agent-chat.css";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { MatchResult, MatchTrial } from "@/engine";
import type { AgentReply, Card, TraceStep } from "@/engine/agent-chat";
import { Orb } from "./Orb";
import { ChoiceCard, CriteriaCard, FollowupsCard, RecheckCard, SpecialistCard, TrialsCard, VerdictDot, WhatIfCard } from "./Cards";
import { AGENTS, DEMO_PATIENTS, ORB, STORAGE_KEY, VERDICT_LABEL, type AgentId } from "./tokens";
import { decodeSession, encodeSession, type AgentSession } from "./open";
import { agentStepToChat, screeningBody, screenWithAgent, screenWithPipeline } from "./screening";
import { ReasoningBlock } from "./ReasoningBlock";
import { rankForDisplay, shownVerdict } from "./verdict";
import type { Verdict } from "@/engine";
import type { TraceStep as AgentStep } from "@/engine/orchestrator/types";
import { ACCEPT, prepareDocumentPages } from "@/app/components/docImage";

import { AGENT_LETTER, DEMO_PATIENT_IDS, demoOrder } from "@/app/components/demo";
import Dictation from "./Dictation";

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
  /** Adds a spoken turn (voice transcript) to the chat history as a normal message. */
  addTranscript: (t: { role: "user" | "assistant"; text: string }) => void;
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
  /** Text to send again from the error's Retry button. */
  retry?: string;
  intro?: boolean;
  /** Whose chat this message belongs to (orchestrator when unset). */
  agent?: AgentId;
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
  // Display order and wording: an "eligible" verdict that violates a criterion reads "please check" (verdict.ts).
  const trials = rankForDisplay(s.result.trials);
  const elig = trials.filter((t) => shownVerdict(t) === "eligible");
  const check = trials.filter((t) => shownVerdict(t) === "unclear");
  const excl = trials.filter((t) => t.verdict === "excluded");
  const best = elig[0] ?? check[0] ?? trials[0];
  const rows = trials.map((t) => ({ nctId: t.nctId, title: t.title, verdict: shownVerdict(t) as Verdict, score: t.score, met: t.criteria.filter((c) => c.status === "met").length, violated: t.criteria.filter((c) => c.status === "violated").length, unclear: t.criteria.filter((c) => c.status === "unclear").length }));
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
  void options; // no prepared questions in the chat: the nurse asks freely
  return [
    { id: Date.now(), role: "assistant", intro: true, text: `I screened ${trials.length} trials for this patient. ${elig.length} look likely eligible${check.length ? `, ${check.length} need a check (a criterion conflicts)` : ""}${excl.length ? `, ${excl.length} ${excl.length === 1 ? "is" : "are"} excluded` : ""}. Every verdict comes with the quoted evidence from the note. Ask me anything about it.`, cards: [{ type: "trials", rows }] },
  ];
}

export default function AgentChat({ composerAccessory, composerBar }: { composerAccessory?: (api: ComposerApi) => ReactNode; composerBar?: ReactNode }) {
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
  // Phones: the agent list is a drawer and the live panel a bottom sheet (both hidden by default).
  const [drawer, setDrawer] = useState(false);
  const [sheet, setSheet] = useState(false);
  // iOS Safari: the keyboard shrinks the visual viewport, not the layout viewport, so track it to keep the composer above the keyboard.
  const [vvh, setVvh] = useState<number | null>(null);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    const sync = () => setVvh(vv.height < window.innerHeight - 1 ? Math.round(vv.height) : null);
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => { vv.removeEventListener("resize", sync); vv.removeEventListener("scroll", sync); };
  }, []);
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
  const [reasonAnchor, setReasonAnchor] = useState<number | null>(null);
  /** Last real model calls per agent chat (for the live panel). */
  const [talkLog, setTalkLog] = useState<{ agent: AgentId; model?: string; label?: string; latencyMs?: number; costUsd?: number; at: number }[]>([]);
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

  const start = useCallback((s: Session, lead: Msg[] = [], keepTrace = false, append = false) => {
    setSession(s);
    setMsgs((m) => (append ? [...m, ...introMessages(s)] : [...lead, ...introMessages(s)]));
    const best = rankForDisplay(s.result.trials)[0];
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
  /**
   * Live screening, appended to the conversation. `shown` adds a user bubble (chips, attachments); without it the
   * reasoning block hangs under the last message (the orchestrator decided to screen what the nurse typed).
   */
  async function runScreening(input: { patientId?: string; text?: string }, label: string, shown?: string): Promise<{ note: string; result: MatchResult } | null> {
    if (screening) return null;
    const b = screeningBody(input);
    if ("error" in b) { setErr(b.error); return null; }
    setScreening(true); setErr(null); setScreenLabel(label); setAgent("orchestrator");
    stepsRef.current = new Map();
    setTrace([]);
    const lead: Msg | null = shown ? { id: ++idRef.current, role: "user", text: shown, intro: true } : null;
    const anchor = lead ? lead.id : ++idRef.current;
    setMsgs((m) => [...m, lead ?? { id: anchor, role: "assistant", text: "", intro: true }]);
    setReasonAnchor(anchor);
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
      const s: Session = { note: d.meta?.note ?? b.body.text ?? shown ?? "", result: d, patientLabel: label };
      try { sessionStorage.setItem(STORAGE_KEY, encodeSession(s)); } catch { /* quota */ }
      start(s, [], true, true);
      setDraft(""); setDocSource(null); setReadNote(null);
      return { note: s.note, result: s.result };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setMsgs((m) => [...m, { id: ++idRef.current, role: "assistant", text: "", error: `the screening did not finish (${msg})`, retry: input.text ?? undefined }]);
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
      // Multi-page PDFs: every page (up to the reader's 4-page limit) goes to Super VL as its own image.
      const doc = await prepareDocumentPages(file, file.name, 4);
      const payload = doc.images.length === 1 ? { image: doc.images[0], filename: doc.name } : { images: doc.images, filename: doc.name };
      const r = await fetch("/api/document", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) });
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
    if (!text || busy || screening) return null;
    // Free conversation with a real model on Token Factory: specialists always, the orchestrator until a patient is open.
    if (agent !== "orchestrator" || !session) {
      const who = agent;
      const user: Msg = { id: ++idRef.current, role: "user", text, agent: who };
      const pendingId = ++idRef.current;
      const thread = [...msgs.filter((m) => (m.agent ?? "orchestrator") === who && !m.pending && !m.error && m.text && !(m.intro && m.role === "assistant" && !m.text)), user].map((m) => ({ role: m.role, content: m.text }));
      setMsgs((m) => [...m, user, { id: pendingId, role: "assistant", text: "", pending: true, agent: who }]);
      setInput(""); setBusy(true);
      try {
        const ft = focusTrial ?? session?.result.trials[0];
        const trialCtx = ft ? `${ft.nctId}: ${ft.title}\nVerdict: ${ft.verdict}\n${ft.criteria.slice(0, 30).map((c) => `- [${c.kind}] ${c.text.slice(0, 220)} -> ${c.status}${c.evidence ? ` (evidence: "${c.evidence.slice(0, 160)}")` : ""}`).join("\n")}` : "";
        const r = await fetch("/agent/talk", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ agent: who, messages: thread, context: session ? { note: session.note, trial: trialCtx } : undefined }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok || typeof d.reply !== "string") throw new Error(d.error ?? `request failed (${r.status})`);
        setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: pendingId, role: "assistant", agent: who, text: d.reply, meta: { grounded: !!session, costUsd: d.costUsd ?? 0, latencyMs: d.latencyMs ?? 0, model: d.label ?? d.model, stub: !!d.stub } } : x)));
        setCost((c) => c + (d.costUsd ?? 0));
        setTalkLog((l) => [...l.slice(-19), { agent: who, model: d.model, label: d.label, latencyMs: d.latencyMs, costUsd: d.costUsd, at: Date.now() }]);
        if (d.action === "screen" && d.patientSummary) void runScreening({ text: d.patientSummary }, "Described patient");
      } catch (e) {
        setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: pendingId, role: "assistant", agent: who, text: "", error: e instanceof Error ? e.message : String(e), retry: text } : x)));
      } finally { setBusy(false); }
      return null;
    }
    const apiText = text;
    const user: Msg = { id: ++idRef.current, role: "user", text, apiText };
    const pendingId = ++idRef.current;
    const history = [...msgs.filter((m) => (m.agent ?? "orchestrator") === "orchestrator" && !m.pending && !m.error && !m.intro && (m.text || m.apiText)), user].map((m) => ({ role: m.role, content: m.apiText ?? m.text }));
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
      setMsgs((m) => m.map((x) => (x.id === pendingId ? { id: pendingId, role: "assistant", text: "", error: e instanceof Error ? e.message : String(e), retry: text } : x)));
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

  const trials = useMemo(() => rankForDisplay(session?.result.trials ?? []), [session]);
  // While the orchestrator works, the live orbs follow the trials its subagents are visiting.
  const liveTrials = useMemo<MatchTrial[]>(() => {
    if (session || !screening) return trials;
    const seen = new Map<string, MatchTrial>();
    for (const s of trace) if (s.trialId && !seen.has(s.trialId)) seen.set(s.trialId, { nctId: s.trialId, title: "", verdict: "not_relevant", score: 0, criteria: [] } as unknown as MatchTrial);
    return [...seen.values()];
  }, [session, screening, trace, trials]);
  const focusTrial = trials.find((t) => t.nctId === focus);
  const lastReply = [...msgs].reverse().find((m) => m.role === "assistant" && !m.pending && !m.intro && m.text);
  // Each agent in the left list is its own chat: show only the selected agent's thread.
  const shownMsgs = msgs.filter((m) => (m.agent ?? "orchestrator") === agent);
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
    addTranscript: (t) => { const text = t.text.trim(); if (text) setMsgs((m) => [...m, { id: ++idRef.current, role: t.role, text }]); },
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
    <div style={vvh ? { height: `${Math.max(320, vvh - 72)}px` } : undefined} className={`ac-root relative grid h-[calc(100dvh-6.5rem)] min-h-[480px] grid-cols-1 md:h-[calc(100dvh-8rem)] md:min-h-[600px] overflow-hidden rounded-2xl bg-[var(--ac-mid)] shadow-card min-[768px]:grid-cols-[260px_minmax(0,1fr)] ${panel ? "min-[1100px]:grid-cols-[250px_minmax(0,1fr)_320px] min-[1440px]:grid-cols-[300px_minmax(0,1fr)_360px]" : "min-[1100px]:grid-cols-[250px_minmax(0,1fr)] min-[1440px]:grid-cols-[300px_minmax(0,1fr)]"}`}>
      {/* Left: agents */}
      {(drawer || sheet) && <button type="button" aria-label="Close" onClick={() => { setDrawer(false); setSheet(false); }} className="fixed inset-0 z-40 bg-black/30 min-[1100px]:hidden" />}
      <aside className={`${drawer ? "fixed inset-y-0 left-0 z-50 flex w-[min(320px,86vw)] pb-[env(safe-area-inset-bottom)] pt-[env(safe-area-inset-top)] shadow-[0_8px_40px_rgb(0_0_0/0.25)]" : "hidden"} min-h-0 flex-col bg-[var(--ac-left)] md:static md:z-auto md:flex md:w-auto md:p-0 md:shadow-none`} aria-label="Agents" onClick={(e) => { if (drawer && (e.target as HTMLElement).closest("button.ac-contact")) setDrawer(false); }}>
        <div className="flex items-center justify-between px-[16px] pb-[10px] pt-[16px]">
          <p className="px-1 text-[17px] font-medium tracking-[-0.01em] text-[var(--ac-ink)]">Agents</p>
          <div className="flex gap-[10px]">
            {drawer && <button type="button" className="ac-btn-round md:hidden" title="Close agents" aria-label="Close agents" onClick={() => setDrawer(false)}><Icon d={I.close} /></button>}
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
                  <span className="flex w-[40px] shrink-0 justify-center"><VerdictDot v={shownVerdict(t)} size={10} /></span>
                  <span className="min-w-0">
                    <span className="block text-[14.5px] font-medium text-[var(--ac-ink)]">{t.nctId}</span>
                    <span className="block truncate text-[13px] text-[var(--ac-sub)]" title={`${VERDICT_LABEL[shownVerdict(t)]} · ${t.title}`}>{VERDICT_LABEL[shownVerdict(t)]} · {t.title}</span>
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
            <span className="h-[7px] w-[7px] shrink-0 rounded-full bg-[#1d1f22]" />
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
        <button type="button" onClick={() => setDrawer(true)} className="ac-btn-round absolute left-[12px] top-[15px] z-10 !h-[44px] !w-[44px] md:hidden" title="Agents" aria-label="Show agents" aria-expanded={drawer}><Icon d="M4 7h16M4 12h16M4 17h16" /></button>
        <button type="button" onClick={() => { setPanel(true); setSheet(true); }} className="ac-btn-round absolute right-[12px] top-[15px] z-10 !h-[44px] !w-[44px] min-[1100px]:hidden" title="Show the live panel" aria-label="Show the live panel" aria-expanded={sheet}><Icon d={I.panel} /></button>
        {!panel && (
          <button type="button" onClick={() => setPanel(true)} className="ac-btn-round absolute right-[16px] top-[17px] z-10 hidden min-[1100px]:inline-flex" title="Show the live panel" aria-label="Show the live panel"><Icon d={I.panel} /></button>
        )}
        <div ref={scroller} className="ac-scroll min-h-0 flex-1 overflow-y-auto px-[20px] pb-[24px] pt-[78px] lg:px-[24px]">
          <p className="min-h-[21px] pb-[18px] text-center text-[14px] text-[var(--ac-faint)]">{started ? `Today ${clock(started)}` : ""}</p>
          {!session && !screening && loaded && agent === "orchestrator" && (
            <div className="flex flex-col items-stretch gap-[8px]">
              {msgs.length === 0 && (
                <div className="mx-auto flex max-w-[520px] flex-col items-center pt-[12vh] text-center">
                  <Orb tint={ORB.orchestrator} family="nemotron" size={56} />
                  <p className="ac-serif mt-[14px] text-[26px] text-[var(--ac-ink)]">Talk to MatchLab</p>
                  <p className="mt-[6px] text-[15px] leading-[1.5] text-[var(--ac-sub)]">Describe a patient, ask anything, or press + to attach a doctor&rsquo;s letter. Every answer comes live from NVIDIA Nemotron on Nebius Token Factory.</p>
                </div>
              )}
              {err && <p role="alert" className="max-w-[680px] text-[15px] font-medium text-[var(--ac-viol)]">{err}</p>}
            </div>
          )}
          <ol className="flex flex-col gap-[8px]">
            {shownMsgs.map((m, i) => {
              const prev = shownMsgs[i - 1];
              const gap = prev && prev.role !== m.role ? "mt-[16px]" : "";
              const reasoning = m.id === reasonAnchor && (screening || rawSteps.length > 0) ? <ReasoningBlock steps={rawSteps} running={screening} elapsedMs={screenMs} /> : null;
              if (m.role === "user") return (
                <li key={m.id} className={`flex flex-col gap-[14px] ${gap}`}>
                  <div className="ac-in flex justify-end">
                    <p className="ac-user max-w-[min(680px,75%)] whitespace-pre-wrap px-[16px] py-[9px] text-[16px] leading-[1.5]" title={m.intro ? m.text : undefined}><span className={m.intro ? "line-clamp-5" : ""}>{m.text}</span></p>
                  </div>
                  {reasoning}
                </li>
              );
              if (m.intro && !m.text && !m.cards) return <li key={m.id} className="mt-[6px]">{reasoning}</li>;
              return (
                <li key={m.id} className={`flex flex-col items-start gap-[8px] ${gap}`}>
                  {m.pending && (
                    <div className="ac-bubble ac-in flex items-center gap-3 px-[14px] py-[11px] text-[15px] text-[var(--ac-sub)]" aria-busy="true">
                      <span className="ac-typing flex gap-1"><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /><span className="h-[7px] w-[7px] rounded-full bg-[var(--ac-faint)]" /></span>
                      {running.at(-1)?.summary ?? "Thinking"}
                    </div>
                  )}
                  {m.error && (
                    <div role="alert" className="ac-bubble flex items-center gap-3 px-[14px] py-[10px] text-[15px] text-[var(--ac-ink)]">
                      <span>Sorry, that did not work: {m.error}</span>
                      {m.retry && (
                        <button type="button" disabled={busy || screening} onClick={() => { const t = m.retry!; setMsgs((all) => all.filter((x) => x.id !== m.id && !(x.role === "user" && x.text === t && all.indexOf(x) === all.findIndex((y) => y.id === m.id) - 1))); void send(t); }} className="shrink-0 rounded-full bg-[var(--ac-blue)] px-[12px] py-[4px] text-[14px] font-semibold text-white hover:bg-[var(--ac-blue-strong)] disabled:opacity-45">Retry</button>
                      )}
                    </div>
                  )}
                  {m.text && <div className="ac-bubble ac-in max-w-[min(760px,80%)] whitespace-pre-wrap px-[14px] py-[9px] text-[16px] leading-[1.5]">{m.text}</div>}
                  {m.cards?.map((c, k) => <CardView key={k} c={c} onAsk={(t) => send(t)} onAnswer={(q) => pick(q ? `For "${q}": ` : null)} busy={busy} />)}
                  {m.choice && <ChoiceCard title={m.choice.title} options={m.choice.options} onPick={pick} disabled={busy} />}
                  {m.meta && (
                    <p className="tnum px-[4px] text-[12.5px] text-[var(--ac-faint)]">
                      {m.agent ? m.meta.model : m.meta.grounded ? "Grounded in the screening data" : "Not in the data"} · {(m.meta.latencyMs / 1000).toFixed(1)} s · {fmtUsd(m.meta.costUsd)}{m.meta.stub ? " · demo mode" : ""}
                    </p>
                  )}
                  {reasoning}
                </li>
              );
            })}
          </ol>
        </div>
        <form className="px-[12px] pb-[max(12px,env(safe-area-inset-bottom))] sm:px-[20px] md:pb-[16px] lg:px-[24px]" onSubmit={(e) => { e.preventDefault(); if (input.trim()) send(input); else inputRef.current?.focus(); }}>
          {agent === "orchestrator" && !screening && (
            <div className="mb-[8px] flex flex-wrap items-center gap-[6px]">
              {reading ? (
                <span className="inline-flex items-center gap-2 px-[4px] text-[13.5px] text-[var(--ac-sub)]"><span className="pulse-dot h-[8px] w-[8px] rounded-full" style={{ background: ORB.orchestrator }} />Nemotron 3.5 Super VL is reading {reading}...</span>
              ) : (
                <>
                  <button type="button" onClick={tryExampleLetter} disabled={busy} title="A fictional clinic letter: Nemotron 3.5 Super VL reads it, then MatchLab screens the patient" className="min-h-[44px] rounded-full bg-[var(--ac-bubble)] px-[11px] py-[4px] text-[13.5px] md:min-h-0 font-medium text-[var(--ac-sub)] transition-colors duration-150 hover:bg-[var(--ac-active)] hover:text-[var(--ac-ink)] disabled:opacity-50">Try: doctor&rsquo;s letter</button>
                  {patients[0] && <button type="button" disabled={busy} title={patients[0].text} onClick={() => runScreening({ patientId: patients[0].id }, `Patient ${patients[0].id}`, patients[0].text)} className="min-h-[44px] rounded-full bg-[var(--ac-bubble)] px-[11px] py-[4px] text-[13.5px] md:min-h-0 font-medium text-[var(--ac-sub)] transition-colors duration-150 hover:bg-[var(--ac-active)] hover:text-[var(--ac-ink)] disabled:opacity-50">Try: example patient</button>}
                  <span className="text-[12.5px] text-[var(--ac-faint)]">Synthetic or de-identified data only.</span>
                </>
              )}
            </div>
          )}
          {voiceNote && (
            <p role="status" className="ac-in mb-[8px] flex items-center justify-center gap-2 text-center text-[13.5px] text-[var(--ac-sub)]">
              {voiceNote}
              <button type="button" onClick={() => setVoiceNote(null)} className="text-[var(--ac-faint)] hover:text-[var(--ac-ink)]" aria-label="Dismiss"><Icon d={I.close} size={13} /></button>
            </p>
          )}
          {composerBar}
          <div className="ac-composer flex h-[54px] items-center gap-[10px] pl-[9px] pr-[8px]">
            <button type="button" className="inline-flex h-[44px] w-[44px] shrink-0 md:h-[36px] md:w-[36px] items-center justify-center rounded-full bg-[var(--ac-bubble)] text-[var(--ac-sub)] transition-colors duration-150 hover:bg-[var(--ac-active)]" title="Attach a photo or PDF" aria-label="Attach a photo or PDF" disabled={screening || !!reading} onClick={() => fileRef.current?.click()}><Icon d={I.plus} size={18} /></button>
            <input ref={fileRef} id="ac-document" name="document" type="file" accept={ACCEPT} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) { setAgent("orchestrator"); void readDocument(f, true); } }} />
            <input
              ref={inputRef}
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={screening || !!reading}
              placeholder={screening ? "Screening the trials..." : agent === "orchestrator" ? (session ? "Message MatchLab" : "Message MatchLab - describe a patient, or press + for a document") : `Message ${active.name}`}
              className="min-w-0 flex-1 bg-transparent text-[16px] text-[var(--ac-ink)] placeholder:text-[var(--ac-faint)]"
              id="ac-message"
              name="message"
              autoComplete="off"
              aria-label="Message"
            />
            {/* Dictation: grey mic, types into the field and never sends; hidden without Web Speech support. */}
            <Dictation disabled={screening || !!reading} onText={(t) => { setInput((v) => (v.trim() ? `${v.trimEnd()} ${t}` : t)); inputRef.current?.focus(); }} />
            {/* Right slot: the voice accessory (only mounted when voice is on) while empty, the send button once there is text. Never a dead control. */}
            {input.trim() ? (
              <button type="submit" disabled={busy || screening} title={session ? "Send" : "Screen this patient"} className="ac-in inline-flex h-[44px] w-[44px] shrink-0 md:h-[38px] md:w-[38px] items-center justify-center rounded-full bg-[var(--ac-blue)] text-white transition-[background-color,opacity,transform] duration-150 hover:bg-[var(--ac-blue-strong)] active:scale-95 disabled:opacity-45" aria-label="Send">
                <Icon d={I.send} size={19} stroke={2.1} />
              </button>
            ) : null}
            {/* While the inline voice bar is up, the accessory stays mounted (it owns the voice session) but hidden: the bar's End button replaces it. */}
            {composerAccessory && (composerBar ? <span className="hidden">{composerAccessory(api)}</span> : !input.trim() ? composerAccessory(api) : null)}
          </div>
        </form>
      </section>

      {/* Right: the agent's live view */}
      {panel && (
        <aside className={`${sheet ? "fixed inset-x-0 bottom-0 z-50 flex h-[82dvh] rounded-t-[22px] pb-[env(safe-area-inset-bottom)] shadow-[0_-8px_40px_rgb(0_0_0/0.25)]" : "hidden"} min-h-0 flex-col border-l border-[var(--ac-line)] bg-[var(--ac-mid)] min-[1100px]:static min-[1100px]:z-auto min-[1100px]:flex min-[1100px]:h-auto min-[1100px]:rounded-none min-[1100px]:p-0 min-[1100px]:shadow-none`} aria-label="Live panel">
          <div className="flex items-center justify-end gap-[10px] px-[16px] pt-[16px]">
            <Link href="/how-it-works" className="ac-btn-round" title="How it works" aria-label="How it works"><Icon d="M12 8h.01M11 12h1v5h1M12 21a9 9 0 100-18 9 9 0 000 18z" /></Link>
            <button type="button" onClick={() => { if (sheet) setSheet(false); else setPanel(false); }} className="ac-btn-round" title="Hide panel" aria-label="Hide panel"><Icon d={I.close} /></button>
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
                  <div className="overflow-hidden rounded-[18px] bg-[linear-gradient(180deg,#ffffff_0%,#f3f4f7_100%)] p-[8px] ring-1 ring-[var(--ac-line)] shadow-[0_6px_20px_rgb(16_24_40/0.07)]">
                    <AgentCarousel agents={AGENTS} selected={agent} reading={!!reading} working={busy || screening} level={level} />
                  </div>
                  <figcaption className="mt-[8px] text-center text-[13.5px] text-[var(--ac-sub)]">MatchLab&rsquo;s live trace</figcaption>
                </figure>
                {!screening && <PatientMorph result={session?.result} />}
                <PanelSection title="Steps">
                  <PipelineSteps trace={trace} working={busy || screening} selected={agent} />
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
