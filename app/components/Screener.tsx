"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { VERDICT_NAME, type MatchCriterion, type MatchResponse, type MatchTrial } from "./types";
import AskPanel from "./AskPanel";
import { openAgentChat } from "./agent-chat/open";
import DocumentIntake from "./DocumentIntake";
import { TIME_SAVED, demoOrder } from "./demo";
import { AgentTrace, useAgentRun } from "./agent-trace";
import { Card, ModelBadge, Spinner, StatusChip, StatusIcon, VerdictPill, usd, type Status } from "./ui";

type Patient = { id: string; text: string };

type Mark = Status | "focus";
const HL: Record<Mark, string> = {
  focus: "bg-accent-soft decoration-accent/50",
  met: "bg-met-soft decoration-met/50",
  violated: "bg-viol-soft decoration-viol/50",
  unclear: "bg-unc-soft decoration-unc/50",
};
const HL_ON: Record<Mark, string> = {
  focus: "bg-[#d6e2fd] decoration-accent",
  met: "bg-[#e3e5ea] decoration-met",
  violated: "bg-[#f9cdca] decoration-viol",
  unclear: "bg-[#fbe2a6] decoration-unc",
};
const ORDER = { violated: 0, unclear: 1, met: 2 } as const;

function esc(s: string) { return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"); }

function findSpan(note: string, ev: string): [number, number] | null {
  const i = note.toLowerCase().indexOf(ev.toLowerCase());
  if (i >= 0) return [i, i + ev.length];
  const m = new RegExp(esc(ev.trim()).replace(/\s+/g, "\\s+"), "i").exec(note);
  return m ? [m.index, m.index + m[0].length] : null;
}

function Highlighted({ note, spans, active }: { note: string; spans: { ev: string; status: Status }[]; active: string | null }) {
  // A cited sentence that is not one of the criterion evidence spans still gets a (neutral) highlight while it is active.
  const all: { ev: string; status: Mark }[] = active && !spans.some((x) => x.ev === active) ? [...spans, { ev: active, status: "focus" }] : spans;
  const found = all
    .map((s) => ({ ...s, r: findSpan(note, s.ev) }))
    .filter((x): x is typeof x & { r: [number, number] } => !!x.r)
    .sort((a, b) => a.r[0] - b.r[0]);
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const f of found) {
    if (f.r[0] < pos) continue;
    parts.push(note.slice(pos, f.r[0]));
    const on = active !== null && f.ev === active;
    parts.push(
      <mark key={f.r[0]} data-active={on ? "1" : undefined} className={`rounded px-0.5 text-ink underline decoration-2 underline-offset-[5px] [box-decoration-break:clone] transition-colors duration-200 ${on ? HL_ON[f.status] : HL[f.status]}`}>
        {note.slice(f.r[0], f.r[1])}
      </mark>,
    );
    pos = f.r[1];
  }
  parts.push(note.slice(pos));
  return <>{parts}</>;
}

function Chevron({ className = "", size = 20 }: { className?: string; size?: number }) {
  return <svg className={className} width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>;
}

function kindLabel(c: MatchCriterion) {
  return c.kind === "inclusion" ? "Inclusion criterion" : "Exclusion criterion";
}

function CriterionRow({ c, activeEv, onHover, onPin }: { c: MatchCriterion; activeEv: string | null; onHover: (e: string | null) => void; onPin: (e: string) => void }) {
  const [more, setMore] = useState(false);
  const long = c.text.length > 190 || (c.question?.length ?? 0) > 200;
  const isActive = !!c.evidence && c.evidence === activeEv;
  return (
    <li
      onMouseEnter={() => c.evidence && onHover(c.evidence)}
      onMouseLeave={() => onHover(null)}
      onClick={() => c.evidence && onPin(c.evidence)}
      className={`grid grid-cols-[9rem_1fr] gap-6 rounded-xl px-4 py-4 transition-colors duration-150 ${c.evidence ? "cursor-pointer" : ""} ${isActive ? "bg-accent-soft" : c.evidence ? "hover:bg-canvas" : ""}`}
    >
      <div className="flex flex-col items-start gap-1.5 pt-0.5">
        <StatusChip status={c.status} kind={c.kind} />
        <span className="text-[0.8rem] leading-snug text-muted">{kindLabel(c)}</span>
      </div>
      <div className="min-w-0">
        <p title={more ? undefined : c.text} className={`text-[1.02rem] leading-relaxed text-ink ${more ? "" : "line-clamp-2"}`}>{c.text}</p>
        {long && <button onClick={(e) => { e.stopPropagation(); setMore(!more); }} className="mt-0.5 text-[0.85rem] font-medium text-accent hover:text-accent-strong">{more ? "Show less" : "Show full text"}</button>}
        {c.evidence ? (
          <p className="mt-2.5 rounded-lg bg-ink/[0.035] px-3.5 py-2.5 leading-relaxed text-ink">&ldquo;{c.evidence}&rdquo;</p>
        ) : !c.reason ? (
          <p className="mt-1.5 text-muted">No sentence in the note speaks to this.</p>
        ) : null}
        {c.reason && <p className="mt-2 leading-relaxed text-muted">{c.reason}</p>}
        {c.status === "unclear" && c.question && (
          <div className="mt-3 flex items-start gap-2.5 text-accent-strong">
            <span className="mt-[3px] shrink-0"><StatusIcon status="unclear" size={18} /></span>
            <p className={more ? "" : "line-clamp-3"}><span className="font-semibold">Ask next:</span> {c.question}</p>
          </div>
        )}
      </div>
    </li>
  );
}

function ScoreBar({ v }: { v: number }) {
  return (
    <div className="flex items-center gap-2" title={`Retrieval score ${v.toFixed(2)}`}>
      <div className="h-1.5 w-20 overflow-hidden rounded-full bg-ink/[0.07]"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(v * 100)}%` }} /></div>
      <span className="tnum text-[0.85rem] font-medium text-muted">{v.toFixed(2)}</span>
    </div>
  );
}

function TrialCard({ t, rank, open, onToggle, activeEv, onHover, onPin, note }: { t: MatchTrial; rank: number; open: boolean; onToggle: () => void; activeEv: string | null; onHover: (e: string | null) => void; onPin: (e: string) => void; note: string }) {
  const counts: Record<Status, number> = { met: 0, violated: 0, unclear: 0 };
  t.criteria.forEach((c) => counts[c.status]++);
  const sorted = [...t.criteria].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const disagree = t.check === "disagree";
  return (
    <Card className={`fade-up overflow-hidden transition-shadow duration-200 ${open ? "shadow-raised" : ""} ${disagree ? "ring-1 ring-unc/35" : ""}`}>
      <button onClick={onToggle} aria-expanded={open} className="group flex w-full items-start gap-4 px-6 py-5 text-left">
        <span className="tnum w-7 shrink-0 text-[1.15rem] font-semibold leading-[1.75rem] text-muted">{rank}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <VerdictPill verdict={t.verdict} check={t.check} />
            <a href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-[0.9rem] font-medium text-accent hover:underline">{t.nctId}</a>
            <ScoreBar v={t.score} />
          </div>
          <h3 title={t.title} className="mt-2.5 text-[1.2rem] font-semibold leading-snug">{t.title}</h3>
          {disagree && (
            <p className="mt-2.5 rounded-lg bg-unc-soft px-3.5 py-2.5 leading-relaxed text-unc">
              <span className="font-semibold">The direct verdict ({VERDICT_NAME[t.verdict].toLowerCase()}) and the criterion check disagree.</span> Check the criteria below before referring.
              {t.verdictReason && <span className="mt-1 block text-[0.9rem] text-unc/90">Direct verdict: {t.verdictReason}</span>}
            </p>
          )}
          {t.screen?.reason && <p className="mt-1.5 leading-relaxed text-muted">{t.screen.reason}</p>}
          {t.criteria.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {(["met", "violated", "unclear"] as Status[]).filter((s) => counts[s] > 0).map((s) => <StatusChip key={s} status={s} count={counts[s]} />)}
              {!!t.redFlags && <span className="inline-flex items-center rounded-full bg-viol-soft px-2.5 py-1 text-[0.85rem] font-semibold leading-none text-viol">Red flag: exclusion applies</span>}
            </div>
          )}
        </div>
        <Chevron className={`mt-[3px] shrink-0 text-muted transition-transform duration-200 ease-[var(--ease-out)] group-hover:text-ink ${open ? "rotate-180" : ""}`} size={22} />
      </button>
      {t.criteria.length > 0 && (
        <div className="reveal" data-open={open} inert={!open}>
          <div>
            <AskPanel t={t} note={note} onHover={onHover} onPin={onPin} />
            <ul className="mx-3 mb-3 flex flex-col pt-1">
              {sorted.map((c, i) => <CriterionRow key={i} c={c} activeEv={activeEv} onHover={onHover} onPin={onPin} />)}
            </ul>
          </div>
        </div>
      )}
    </Card>
  );
}

const DEFAULT_CRITERIA_MODEL = "nvidia/nemotron-3-super-120b-a12b"; // replaced by the id served by /api/patients
const stepsFor = (criteriaModel: string) => [
  { at: 0, label: "Removing personal data from the note", model: "PII scrubber" },
  { at: 0.4, label: "Retrieving candidate trials", model: "Qwen/Qwen3-Embedding-8B" },
  { at: 1.5, label: "Checking every criterion against the note", model: criteriaModel },
];

function Loading({ elapsed, criteriaModel }: { elapsed: number; criteriaModel: string }) {
  const STEPS = stepsFor(criteriaModel);
  const s = elapsed / 1000;
  let cur = 0;
  STEPS.forEach((st, i) => { if (s >= st.at) cur = i; });
  return (
    <div className="grid grid-cols-[600px_1fr] gap-8">
      <Card className="h-fit p-7">
        <div className="flex items-baseline justify-between">
          <h2 className="text-[1.2rem] font-semibold">Screening in progress</h2>
          <p className="tnum text-[1.6rem] font-semibold text-ink">{s.toFixed(1)} s</p>
        </div>
        <ol className="mt-6 flex flex-col gap-4">
          {STEPS.map((st, i) => (
            <li key={st.label} className={`flex items-start gap-3.5 transition-opacity duration-300 ${i > cur ? "opacity-40" : ""}`}>
              <span className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full transition-colors duration-200 ${i < cur ? "bg-met text-white" : i === cur ? "bg-accent text-white" : "bg-ink/[0.08]"}`}>
                {i < cur ? <StatusIcon status="met" size={14} /> : i === cur ? <Spinner size={14} /> : null}
              </span>
              <div>
                <p className="font-medium text-ink">{st.label}</p>
                <p className="text-[0.85rem] text-muted">{st.model}</p>
              </div>
            </li>
          ))}
        </ol>
      </Card>
      <div className="flex flex-col gap-4">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="p-6">
            <div className="shimmer h-6 w-36 rounded-full" />
            <div className="shimmer mt-4 h-6 w-4/5 rounded-lg" />
            <div className="shimmer mt-3 h-4 w-3/5 rounded-lg" />
          </Card>
        ))}
      </div>
    </div>
  );
}

function useCountUp(target: number, key: unknown, ms = 700) {
  const [v, setV] = useState(target);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setV(target); return; }
    const t0 = Date.now();
    const id = setInterval(() => {
      const p = Math.min(1, (Date.now() - t0) / ms);
      setV(target * (1 - Math.pow(1 - p, 3)));
      if (p >= 1) clearInterval(id);
    }, 30);
    return () => clearInterval(id);
  }, [target, key, ms]);
  return v;
}

function Metric({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-[0.85rem] font-medium text-muted">{label}</p>
      <p className="tnum mt-1 text-[2rem] font-semibold leading-none tracking-[-0.02em] text-ink">{children}</p>
    </div>
  );
}

function Summary({ res }: { res: MatchResponse }) {
  const cost = useCountUp(res.costUsd, res);
  const lat = useCountUp(res.latencyMs, res);
  const m = res.meta;
  const shortlisted = res.trials.filter((t) => t.verdict === "eligible" && t.check !== "disagree").length;
  const hybrid = m?.verdictMode === "hybrid";
  return (
    <Card className="fade-up flex flex-wrap items-center gap-x-14 gap-y-4 px-8 py-6">
      <Metric label="Cost of this screening">{usd(cost)}</Metric>
      <Metric label="Time">{(lat / 1000).toFixed(1)} s</Metric>
      {m && <Metric label="Trials">{m.candidates} <span className="text-[1.15rem] font-medium tracking-normal text-muted">checked</span> <span className="text-muted/50">/</span> {shortlisted} <span className="text-[1.15rem] font-medium tracking-normal text-muted">eligible</span></Metric>}
      <div className="ml-auto flex flex-col items-end gap-2.5">
        <div className="flex flex-wrap justify-end gap-2">{res.models.map((id) => <ModelBadge key={id} id={id} role={hybrid && id === m?.verdictModel ? (id === m?.criteriaModel ? "Verdict and criterion check" : "Direct verdict") : undefined} />)}</div>
        {m && (
          <p className="tnum text-[0.85rem] text-muted">
            retrieval {usd(m.stage0CostUsd)} · {m.preFilter ? `${"trace" in res ? "specialists" : "pre-filter"} ${usd(m.stage1CostUsd)} · ` : ""}{hybrid && !("trace" in res) ? `direct verdict ${usd(m.verdictCostUsd ?? 0)} · ` : ""}{"trace" in res ? "Nemotron check" : "criterion check"} {usd(m.stage2CostUsd)}
            {m.redactions > 0 && ` · ${m.redactions} personal data item(s) removed before model calls`}
            {m.stub && " · canned demo outputs"}
          </p>
        )}
        {m && m.fallbacksUsed.length > 0 && <p className="rounded-full bg-unc-soft px-3 py-0.5 text-[0.85rem] font-medium text-unc">Fallback model used: {m.fallbacksUsed.join(", ")}</p>}
        {m && m.errors > 0 && <p className="text-[0.85rem] font-medium text-viol">{m.errors} model call(s) failed</p>}
      </div>
      <div className="w-full border-t border-line pt-4">
        <p className="text-[1rem] font-medium text-ink">
          {TIME_SAVED.claim} (<a href={TIME_SAVED.url} target="_blank" rel="noreferrer" className="underline decoration-muted/40 hover:text-accent">{TIME_SAVED.source}</a>).
        </p>
        <p className="mt-0.5 text-[0.8rem] text-muted">{TIME_SAVED.note}</p>
      </div>
    </Card>
  );
}

function label(p: Patient) {
  const t = p.text.replace(/\s+/g, " ").trim();
  const cut = t.length > 70 ? t.slice(0, 70).replace(/\s\S*$/, "") + "..." : t;
  return cut;
}

const SELECT = "ml-select press rounded-xl bg-surface py-2.5 pl-4 pr-11 text-ink shadow-card hover:shadow-raised disabled:opacity-50";

export default function Screener({ agentChat = false }: { agentChat?: boolean }) {
  const [criteriaModel, setCriteriaModel] = useState(DEFAULT_CRITERIA_MODEL);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [text, setText] = useState("");
  const [patientId, setPatientId] = useState<string | null>(null);
  const [docSource, setDocSource] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<MatchResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const noteBox = useRef<HTMLDivElement>(null);
  const started = useRef(false);

  const active = hover ?? pinned;
  const agent = useAgentRun();
  const [agentRun, setAgentRun] = useState(false);
  const runId = useRef(0);

  async function run(body: { patientId?: string; text?: string }) {
    setBusy(true); setRes(null); setErr(null); setHover(null); setPinned(null); setElapsed(0);
    const t0 = Date.now();
    timer.current = setInterval(() => setElapsed(Date.now() - t0), 100);
    const id = ++runId.current;
    const stop = () => { if (timer.current) clearInterval(timer.current); setBusy(false); };
    const show = (d: MatchResponse, open: boolean) => {
      setRes(d);
      if (open) setOpenId((d.trials as MatchTrial[]).find((t) => t.screen?.verdict !== "unlikely")?.nctId ?? null);
    };
    try {
      // Agent mode (feature flag + toggle): orchestrator + subagents; any failure falls back to the plain pipeline.
      // Advisory mode streams Nemotron's result early (partial): show it right away while the specialist orbs finish.
      const useAgent = await agent.ready();
      setAgentRun(useAgent);
      let early = false;
      const onPartial = (p: MatchResponse) => { if (runId.current !== id) return; early = true; show(p, true); stop(); };
      const viaAgent = useAgent ? await agent.run(body, onPartial).catch(() => { if (!early) setAgentRun(false); return null; }) : null;
      if (runId.current !== id) return;
      if (early) { if (viaAgent) show(viaAgent, false); return; }
      const r = viaAgent ? null : await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = viaAgent ?? await r!.json();
      if (r && !r.ok) setErr(d.error ?? "Request failed");
      else show(d, true);
    } catch (e) { setErr(String(e)); }
    finally { if (runId.current === id) stop(); }
  }

  function pick(p: Patient) { setPatientId(p.id); setDocSource(null); setText(p.text); run({ patientId: p.id }); }

  useEffect(() => {
    fetch("/api/patients").then((r) => r.json()).then((d) => {
      if (d.criteriaModel) setCriteriaModel(d.criteriaModel);
      const ps: Patient[] = d.patients ?? [];
      setPatients(ps);
      const want = new URLSearchParams(window.location.search).get("patient");
      const p = want && ps.find((x) => x.id === want);
      if (p && !started.current) { started.current = true; setPatientId(p.id); setText(p.text); run({ patientId: p.id }); }
    }).catch(() => {});
  }, []);

  // scroll the active evidence into view inside the note box only
  useEffect(() => {
    const box = noteBox.current;
    const el = box?.querySelector<HTMLElement>("mark[data-active='1']");
    const smooth = !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: smooth ? "smooth" : "auto" });
  }, [active]);

  const ranked = res?.trials.filter((t) => t.screen?.verdict !== "unlikely") ?? [];
  const screenedOut = res?.trials.filter((t) => t.screen?.verdict === "unlikely") ?? [];
  const note = res?.meta?.note ?? text;
  const openTrial = res?.trials.find((t) => t.nctId === openId);
  const spans = useMemo(() => {
    const seen = new Map<string, Status>();
    openTrial?.criteria.forEach((c) => { if (c.evidence && !seen.has(c.evidence)) seen.set(c.evidence, c.status); });
    return [...seen].map(([ev, status]) => ({ ev, status }));
  }, [openTrial]);

  const showHero = !busy && !res;
  const canRun = text.trim().length >= 20;

  return (
    <div className="flex flex-col gap-6">
      {showHero ? (
        <div className="fade-up mx-auto flex w-full max-w-[1200px] flex-col gap-8 pt-4">
          <div>
            <h1 className="text-[3rem] font-semibold leading-[1.08]">Find the right trial for this patient.</h1>
            <p className="mt-4 max-w-[46rem] text-[1.3rem] leading-relaxed text-muted">Paste a patient summary. MatchLab checks every inclusion and exclusion criterion, quotes the evidence from the note and tells you what to ask next.</p>
          </div>
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_28rem]">
           <div className="flex flex-col">
            <label htmlFor="note" className="mb-2.5 block font-medium text-ink">{docSource ? <>Patient summary <span className="font-normal text-muted">read from the document, check and edit before screening</span></> : "Patient summary"}</label>
            <Card className="flex flex-1 flex-col transition-shadow duration-200 focus-within:shadow-raised focus-within:ring-2 focus-within:ring-accent/30">
              <textarea id="note" value={text} onChange={(e) => { setText(e.target.value); setPatientId(null); }} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && canRun) run(patientId ? { patientId } : { text }); }} rows={5} placeholder="Paste a pseudonymized patient summary in English. Personal data is removed from patient text before every model call." className="pane block w-full flex-1 resize-none rounded-t-2xl bg-transparent px-6 pb-2 pt-5 text-[1.15rem] leading-relaxed text-ink placeholder:text-muted/80 focus:outline-none" />
              <div className="flex items-center justify-between gap-6 px-6 pb-5 pt-2">
                <p className="text-[0.9rem] text-muted">Decision support only. The physician decides.</p>
                <div className="flex shrink-0 items-center gap-5">
                  <button disabled={!canRun} onClick={() => run(patientId ? { patientId } : { text })} className="press rounded-xl bg-accent px-8 py-3 text-[1.1rem] font-semibold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-ink/[0.08] disabled:text-muted">Screen patient</button>
                </div>
              </div>
            </Card>
           </div>
           <div className="flex flex-col">
            <p className="mb-2.5 flex items-baseline justify-between font-medium text-ink">Or read a document <span className="inline-flex items-center gap-1.5 text-[0.8rem] font-normal text-muted"><span className="h-1.5 w-1.5 rounded-full bg-nv" />Nemotron 3.5 Super VL</span></p>
            <div className="flex-1">
              <DocumentIntake
                onSummary={(summary, source) => { setText(summary); setPatientId(null); setDocSource(source); }}
                onClear={() => { if (docSource) { setText(""); setDocSource(null); } }}
              />
            </div>
           </div>
          </div>
          <div>
            <div className="mb-2.5 flex items-baseline justify-between">
              <h2 className="text-[1rem] font-medium text-ink">Or try an example patient</h2>
              {patients.length > 6 && (
                <select value="" onChange={(e) => { const p = patients.find((x) => x.id === e.target.value); if (p) pick(p); }} name="example-patient" aria-label="All demo patients" className={`${SELECT} w-full text-[0.95rem] sm:w-[19rem]`}>
                  <option value="">All {patients.length} demo patients</option>
                  {patients.map((p) => <option key={p.id} value={p.id}>Patient {p.id}: {label(p)}</option>)}
                </select>
              )}
            </div>
            <Card className="grid grid-cols-3 gap-1 p-2">
              {patients.length === 0 && [0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="px-4 py-3.5"><div className="shimmer h-4 w-20 rounded" /><div className="shimmer mt-2.5 h-4 w-11/12 rounded" /></div>)}
              {demoOrder(patients).slice(0, 6).map((p) => (
                <button key={p.id} onClick={() => pick(p)} className="press group rounded-xl px-4 py-3.5 text-left hover:bg-canvas">
                  <span className="text-[0.9rem] font-semibold text-accent">Patient {p.id}</span>
                  <span className="mt-1 block leading-snug text-body group-hover:text-ink">{label(p)}</span>
                </button>
              ))}
            </Card>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="mr-1.5 text-[0.9rem] text-muted">How it works</span>
            <ModelBadge id="nvidia/Nemotron-3.5-Super-VL" />
            <Chevron className="-rotate-90 text-muted/70" size={16} />
            <ModelBadge id="Qwen/Qwen3-Embedding-8B" />
            <Chevron className="-rotate-90 text-muted/70" size={16} />
            <ModelBadge id={criteriaModel} />
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <button onClick={() => { setRes(null); setErr(null); setBusy(false); setHover(null); setPinned(null); setDocSource(null); }} disabled={busy} className="press inline-flex items-center gap-1.5 rounded-xl py-2 pl-2.5 pr-4 font-medium text-muted hover:bg-ink/[0.04] hover:text-ink disabled:opacity-40">
            <Chevron className="rotate-90" size={18} />
            New patient
          </button>
          <span className="h-5 w-px bg-line-strong" aria-hidden />
          <span className="text-[1.15rem] font-semibold text-ink">{patientId ? `Patient ${patientId}` : docSource ? `From document: ${docSource}` : "Custom note"}</span>
          {agentChat && res && !busy && (
            <button type="button" onClick={() => openAgentChat({ note: res.meta?.note ?? text, result: res, patientLabel: patientId ? `Patient ${patientId}` : docSource ? `From ${docSource}` : "Custom note" })} className="press inline-flex items-center gap-2 rounded-xl bg-accent px-4 py-2 font-semibold text-white hover:bg-accent-strong" title="Open the agent with this patient and result">
              <span className="h-2 w-2 rounded-full bg-nv" aria-hidden />
              Ask in agent
            </button>
          )}
          {patients.length > 0 && (
            <select disabled={busy} value="" onChange={(e) => { const p = patients.find((x) => x.id === e.target.value); if (p) pick(p); }} name="switch-patient" aria-label="Switch demo patient" className={`${SELECT} ml-auto w-[24rem]`}>
              <option value="">Switch to another demo patient</option>
              {patients.map((p) => <option key={p.id} value={p.id}>Patient {p.id}: {label(p)}</option>)}
            </select>
          )}
        </div>
      )}

      {err && <p role="alert" className="fade-up rounded-xl bg-viol-soft px-5 py-4 font-medium text-viol">{err}</p>}
      {busy && (agentRun ? <AgentTrace trace={agent.trace} elapsedMs={elapsed} /> : <Loading elapsed={elapsed} criteriaModel={criteriaModel} />)}

      {res && !busy && (
        <>
          <Summary res={res} />
          <div className="grid grid-cols-[600px_1fr] items-start gap-8">
            <Card className="fade-up sticky top-[5.5rem] flex max-h-[calc(100vh-7.5rem)] flex-col">
              <div className="flex items-baseline justify-between px-7 pb-1 pt-6">
                <h2 className="text-[1.2rem] font-semibold">Patient note</h2>
                <span className="text-[0.85rem] text-muted">personal data removed before every model call</span>
              </div>
              <div ref={noteBox} className="pane overflow-y-auto px-7 py-4 text-[1.15rem] leading-[1.8] text-body">
                <p className="whitespace-pre-wrap"><Highlighted note={note} spans={spans} active={active} /></p>
              </div>
              <p className="px-7 pb-5 pt-2 text-[0.85rem] text-muted">Highlights show the evidence for the open trial. Hover or click a criterion to find it here.</p>
            </Card>
            <section className="flex flex-col gap-4">
              <div className="flex items-baseline justify-between px-1">
                <h2 className="text-[1.2rem] font-semibold">Ranked trials</h2>
                <span className="text-[0.9rem] text-muted">{ranked.length} shortlisted{screenedOut.length > 0 && ` · ${screenedOut.length} ${agentRun ? "not checked by Nemotron" : "dropped by the pre-filter"}`}</span>
              </div>
              {ranked.length === 0 && <Card className="px-6 py-5 text-muted">No candidate passed screening. Try another patient or add more detail to the note.</Card>}
              {ranked.map((t, i) => (
                <TrialCard key={t.nctId} t={t} rank={i + 1} open={openId === t.nctId} onToggle={() => { setOpenId(openId === t.nctId ? null : t.nctId); setPinned(null); setHover(null); }} activeEv={active} onHover={setHover} onPin={(e) => setPinned(pinned === e ? null : e)} note={note} />
              ))}
              {screenedOut.length > 0 && (
                <details className="group rounded-2xl px-6 py-4 transition-colors duration-200 open:bg-surface open:shadow-card">
                  <summary className="flex cursor-pointer list-none items-center gap-2 font-medium text-muted hover:text-ink [&::-webkit-details-marker]:hidden">
                    <Chevron className="-rotate-90 transition-transform duration-200 group-open:rotate-0" size={18} />
                    {screenedOut.length} trials {agentRun ? ((res as { agent?: { advisory?: boolean } }).agent?.advisory ? "ranked below the top checks by the specialists, not checked by Nemotron" : "dropped by the triage specialist or outside the top checks") : "dropped by the Nemotron Lightning pre-filter"}
                  </summary>
                  <ul className="mt-3 flex flex-col gap-3.5 pl-[26px]">
                    {screenedOut.map((t) => (
                      <li key={t.nctId}>
                        <a className="text-[0.9rem] font-medium text-accent hover:underline" href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer">{t.nctId}</a> <span className="text-ink">{t.title}</span>
                        <p className="mt-0.5 text-[0.95rem] text-muted">{VERDICT_NAME[t.verdict]}. {t.screen?.reason}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          </div>
          {agentRun && agent.trace.length > 0 && <AgentTrace trace={agent.trace} done={agent.done} costUsd={agent.done ? res.costUsd : undefined} />}
        </>
      )}
    </div>
  );
}
