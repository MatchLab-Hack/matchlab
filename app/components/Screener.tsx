"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { VERDICT_NAME, type MatchCriterion, type MatchResponse, type MatchTrial } from "./types";
import { Card, ModelBadge, Spinner, StatusChip, StatusIcon, VerdictPill, usd, type Status } from "./ui";

type Patient = { id: string; text: string };

const HL: Record<Status, string> = {
  met: "bg-met-soft decoration-met",
  violated: "bg-viol-soft decoration-viol",
  unclear: "bg-unc-soft decoration-unc",
};
const HL_ON: Record<Status, string> = {
  met: "bg-[#9fe0bd] ring-2 ring-met",
  violated: "bg-[#f7b4af] ring-2 ring-viol",
  unclear: "bg-[#ffd877] ring-2 ring-unc",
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
  const found = spans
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
      <mark key={f.r[0]} data-active={on ? "1" : undefined} className={`rounded-md px-1 py-0.5 text-ink underline decoration-2 underline-offset-4 transition-colors ${on ? HL_ON[f.status] : HL[f.status]}`}>
        {note.slice(f.r[0], f.r[1])}
      </mark>,
    );
    pos = f.r[1];
  }
  parts.push(note.slice(pos));
  return <>{parts}</>;
}

function CriterionRow({ c, activeEv, pinned, onHover, onPin }: { c: MatchCriterion; activeEv: string | null; pinned: boolean; onHover: (e: string | null) => void; onPin: (e: string) => void }) {
  const [more, setMore] = useState(false);
  const long = c.text.length > 190 || (c.question?.length ?? 0) > 200;
  const isActive = !!c.evidence && c.evidence === activeEv;
  const accent = c.status === "violated" ? "border-l-viol" : c.status === "unclear" ? "border-l-unc" : "border-l-met";
  return (
    <li
      onMouseEnter={() => c.evidence && onHover(c.evidence)}
      onMouseLeave={() => onHover(null)}
      onClick={() => c.evidence && onPin(c.evidence)}
      className={`grid grid-cols-[8.5rem_1fr] gap-5 rounded-xl border border-line border-l-[5px] ${accent} bg-white p-4 transition-shadow ${c.evidence ? "cursor-pointer" : ""} ${isActive ? "shadow-[0_0_0_3px_rgb(31_91_214/0.35)]" : "hover:shadow-card"} ${pinned && isActive ? "bg-accent-soft/40" : ""}`}
    >
      <div className="flex flex-col items-start gap-2">
        <StatusChip status={c.status} />
        <span className="text-[0.85rem] font-semibold uppercase leading-tight tracking-wider text-muted">{c.kind === "inclusion" ? "Inclusion" : c.status === "violated" ? "Exclusion applies" : c.status === "unclear" ? "Exclusion" : "Exclusion does not apply"}</span>
      </div>
      <div className="min-w-0">
        <p className={`text-ink ${more ? "" : "line-clamp-2"}`}>{c.text}</p>
        {long && <button onClick={(e) => { e.stopPropagation(); setMore(!more); }} className="text-[0.9rem] font-semibold text-accent hover:underline">{more ? "Show less" : "Show full text"}</button>}
        {c.evidence ? (
          <blockquote className={`mt-2.5 border-l-4 pl-4 italic text-ink ${c.status === "violated" ? "border-viol" : c.status === "unclear" ? "border-unc" : "border-met"}`}>&ldquo;{c.evidence}&rdquo;</blockquote>
        ) : !c.reason ? (
          <p className="mt-2 text-muted">No sentence in the note speaks to this.</p>
        ) : null}
        {c.reason && <p className="mt-1.5 text-muted">{c.reason}</p>}
        {c.status === "unclear" && c.question && (
          <div className="mt-3 flex gap-3 rounded-lg bg-accent-soft px-4 py-3 text-accent-strong">
            <span className="mt-0.5 shrink-0"><StatusIcon status="unclear" size={22} /></span>
            <p className={more ? "" : "line-clamp-3"}><b>Ask next:</b> {c.question}</p>
          </div>
        )}
      </div>
    </li>
  );
}

function ScoreBar({ v }: { v: number }) {
  return (
    <div className="flex items-center gap-2.5" title={`Retrieval score ${v.toFixed(2)}`}>
      <div className="h-2.5 w-28 overflow-hidden rounded-full bg-slate-200"><div className="h-full rounded-full bg-accent" style={{ width: `${Math.round(v * 100)}%` }} /></div>
      <span className="tnum text-[0.95rem] font-semibold text-ink">{v.toFixed(2)}</span>
    </div>
  );
}

function TrialCard({ t, rank, open, onToggle, activeEv, pinnedEv, onHover, onPin }: { t: MatchTrial; rank: number; open: boolean; onToggle: () => void; activeEv: string | null; pinnedEv: string | null; onHover: (e: string | null) => void; onPin: (e: string) => void }) {
  const counts: Record<Status, number> = { met: 0, violated: 0, unclear: 0 };
  t.criteria.forEach((c) => counts[c.status]++);
  const sorted = [...t.criteria].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  return (
    <Card className={`fade-up overflow-hidden ${open ? "ring-2 ring-accent/40" : ""}`}>
      <button onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-5 p-6 text-left">
        <span className="tnum flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-xl font-bold text-ink">{rank}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-3">
            <VerdictPill verdict={t.verdict} />
            <a href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="font-semibold text-accent hover:underline">{t.nctId}</a>
            <ScoreBar v={t.score} />
          </div>
          <h3 className="mt-2 text-[1.3rem] font-semibold leading-snug">{t.title}</h3>
          {t.screen?.reason && <p className="mt-1 text-muted">{t.screen.reason}</p>}
          {t.criteria.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {(["met", "violated", "unclear"] as Status[]).filter((s) => counts[s] > 0).map((s) => <StatusChip key={s} status={s} count={counts[s]} />)}
              {!!t.redFlags && <span className="inline-flex items-center rounded-full bg-viol px-3 py-1 text-[0.9rem] font-semibold text-white">Red flag: exclusion applies</span>}
            </div>
          )}
        </div>
        <svg className={`mt-3 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M6 9l6 6 6-6" /></svg>
      </button>
      {open && t.criteria.length > 0 && (
        <ul className="flex flex-col gap-3 border-t border-line bg-canvas/60 p-5">
          {sorted.map((c, i) => <CriterionRow key={i} c={c} activeEv={activeEv} pinned={!!pinnedEv} onHover={onHover} onPin={onPin} />)}
        </ul>
      )}
    </Card>
  );
}

const STEPS = [
  { at: 0, label: "Removing personal data from the note", model: "PII scrubber" },
  { at: 0.4, label: "Retrieving candidate trials", model: "Qwen/Qwen3-Embedding-8B" },
  { at: 1.4, label: "Pre-filtering irrelevant trials", model: "nvidia/Nemotron-3_5-Lightning" },
  { at: 3, label: "Checking every criterion against the note", model: "nvidia/nemotron-3-super-120b-a12b" },
];

function Loading({ elapsed }: { elapsed: number }) {
  const s = elapsed / 1000;
  let cur = 0;
  STEPS.forEach((st, i) => { if (s >= st.at) cur = i; });
  return (
    <div className="grid grid-cols-[620px_1fr] gap-8">
      <Card className="h-fit p-7">
        <h2 className="text-xl font-semibold">Screening in progress</h2>
        <ol className="mt-5 flex flex-col gap-4">
          {STEPS.map((st, i) => (
            <li key={st.label} className={`flex items-start gap-3.5 ${i > cur ? "opacity-45" : ""}`}>
              <span className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${i < cur ? "bg-met text-white" : i === cur ? "bg-accent text-white" : "bg-slate-200"}`}>
                {i < cur ? <StatusIcon status="met" size={16} /> : i === cur ? <Spinner size={16} /> : null}
              </span>
              <div>
                <p className="font-semibold text-ink">{st.label}</p>
                <p className="text-[0.9rem] text-muted">{st.model}</p>
              </div>
            </li>
          ))}
        </ol>
        <p className="tnum mt-6 text-4xl font-bold text-ink">{s.toFixed(1)} s</p>
      </Card>
      <div className="flex flex-col gap-5">
        {[0, 1, 2].map((i) => (
          <Card key={i} className="p-6">
            <div className="shimmer h-7 w-40 rounded-full" />
            <div className="shimmer mt-4 h-7 w-4/5 rounded-lg" />
            <div className="shimmer mt-3 h-5 w-3/5 rounded-lg" />
          </Card>
        ))}
      </div>
    </div>
  );
}

function useCountUp(target: number, key: unknown, ms = 700) {
  const [v, setV] = useState(target);
  useEffect(() => {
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

function Summary({ res }: { res: MatchResponse }) {
  const cost = useCountUp(res.costUsd, res);
  const lat = useCountUp(res.latencyMs, res);
  const m = res.meta;
  const shortlisted = res.trials.filter((t) => t.verdict === "eligible").length;
  return (
    <Card className="fade-up flex flex-wrap items-center gap-x-12 gap-y-4 px-8 py-5">
      <div><p className="text-[0.9rem] font-semibold uppercase tracking-wider text-muted">Cost of this screening</p><p className="tnum text-4xl font-bold text-ink">{usd(cost)}</p></div>
      <div><p className="text-[0.9rem] font-semibold uppercase tracking-wider text-muted">Time</p><p className="tnum text-4xl font-bold text-ink">{(lat / 1000).toFixed(1)} s</p></div>
      {m && <div><p className="text-[0.9rem] font-semibold uppercase tracking-wider text-muted">Trials</p><p className="tnum text-4xl font-bold text-ink">{m.candidates} <span className="text-2xl font-semibold text-muted">checked</span> · {shortlisted} <span className="text-2xl font-semibold text-muted">eligible</span></p></div>}
      <div className="ml-auto flex flex-col items-end gap-2">
        <div className="flex flex-wrap justify-end gap-2">{res.models.map((id) => <ModelBadge key={id} id={id} />)}</div>
        {m && (
          <p className="tnum text-[0.9rem] text-muted">
            retrieval {usd(m.stage0CostUsd)} · pre-filter {usd(m.stage1CostUsd)} · criterion check {usd(m.stage2CostUsd)}
            {m.redactions > 0 && ` · ${m.redactions} personal data item(s) removed before model calls`}
            {m.stub && " · canned demo outputs"}
          </p>
        )}
        {m && m.fallbacksUsed.length > 0 && <p className="rounded bg-orange-100 px-2 text-[0.9rem] font-semibold text-orange-900">Fallback model used: {m.fallbacksUsed.join(", ")}</p>}
        {m && m.errors > 0 && <p className="text-[0.9rem] font-semibold text-viol">{m.errors} model call(s) failed</p>}
      </div>
    </Card>
  );
}

function label(p: Patient) {
  const t = p.text.replace(/\s+/g, " ").trim();
  const cut = t.length > 70 ? t.slice(0, 70).replace(/\s\S*$/, "") + "..." : t;
  return cut;
}

export default function Screener() {
  const [patients, setPatients] = useState<Patient[]>([]);
  const [text, setText] = useState("");
  const [patientId, setPatientId] = useState<string | null>(null);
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

  async function run(body: { patientId?: string; text?: string }) {
    setBusy(true); setRes(null); setErr(null); setHover(null); setPinned(null); setElapsed(0);
    const t0 = Date.now();
    timer.current = setInterval(() => setElapsed(Date.now() - t0), 100);
    try {
      const r = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) setErr(d.error ?? "Request failed");
      else {
        setRes(d);
        const first = (d.trials as MatchTrial[]).find((t) => t.screen?.verdict !== "unlikely");
        setOpenId(first?.nctId ?? null);
      }
    } catch (e) { setErr(String(e)); }
    finally { if (timer.current) clearInterval(timer.current); setBusy(false); }
  }

  function pick(p: Patient) { setPatientId(p.id); setText(p.text); run({ patientId: p.id }); }

  useEffect(() => {
    fetch("/api/patients").then((r) => r.json()).then((d) => {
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
    if (box && el) box.scrollTo({ top: el.offsetTop - box.clientHeight / 2 + el.clientHeight / 2, behavior: "smooth" });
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

  return (
    <div className="flex flex-col gap-7">
      {showHero ? (
        <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-8 pt-6">
          <div>
            <h1 className="text-[3.2rem] font-bold leading-[1.08]">Find the right trial for this patient.</h1>
            <p className="mt-3 max-w-[48rem] text-[1.35rem] text-muted">Paste a patient summary. MatchLab checks every inclusion and exclusion criterion, quotes the evidence from the note and tells you what to ask next.</p>
          </div>
          <Card className="p-6">
            <label htmlFor="note" className="text-[1.05rem] font-semibold text-ink">Patient summary</label>
            <textarea id="note" value={text} onChange={(e) => { setText(e.target.value); setPatientId(null); }} rows={7} placeholder="Paste a pseudonymized patient summary in English. Names, dates of birth, IDs and contact data are removed before any model call." className="mt-2 w-full resize-y rounded-xl border border-line-strong bg-white p-4 text-[1.15rem] leading-relaxed text-ink placeholder:text-muted focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/20" />
            <div className="mt-4 flex items-center justify-between gap-6">
              <p className="text-muted">Decision support only. Nothing is stored.</p>
              <button disabled={text.trim().length < 20} onClick={() => run(patientId ? { patientId } : { text })} className="rounded-xl bg-accent px-10 py-3.5 text-[1.2rem] font-semibold text-white shadow-sm transition hover:bg-accent-strong active:scale-[0.98] disabled:cursor-not-allowed disabled:bg-slate-300">Screen patient</button>
            </div>
          </Card>
          <div>
            <h2 className="mb-3 text-[1.05rem] font-semibold text-muted">Or try an example patient</h2>
            <div className="grid grid-cols-3 gap-4">
              {patients.slice(0, 6).map((p) => (
                <button key={p.id} onClick={() => pick(p)} className="group rounded-2xl border border-line bg-white p-5 text-left shadow-card transition hover:border-accent hover:shadow-md active:scale-[0.99]">
                  <span className="text-[0.9rem] font-semibold uppercase tracking-wider text-accent">Patient {p.id}</span>
                  <span className="mt-1.5 block text-[1.05rem] leading-snug text-ink">{label(p)}</span>
                </button>
              ))}
            </div>
            {patients.length > 6 && (
              <select value="" onChange={(e) => { const p = patients.find((x) => x.id === e.target.value); if (p) pick(p); }} className="mt-4 rounded-xl border border-line-strong bg-white px-4 py-3 text-[1.05rem] text-ink">
                <option value="">More: all {patients.length} demo patients...</option>
                {patients.map((p) => <option key={p.id} value={p.id}>Patient {p.id}: {label(p)}</option>)}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3 border-t border-line pt-6">
            <span className="mr-2 font-semibold text-ink">How it works</span>
            <ModelBadge id="Qwen/Qwen3-Embedding-8B" />
            <span aria-hidden className="text-muted">→</span>
            <ModelBadge id="nvidia/Nemotron-3_5-Lightning" />
            <span aria-hidden className="text-muted">→</span>
            <ModelBadge id="nvidia/nemotron-3-super-120b-a12b" />
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <button onClick={() => { setRes(null); setErr(null); setBusy(false); setHover(null); setPinned(null); }} disabled={busy} className="rounded-xl border border-line-strong bg-white px-5 py-2.5 font-semibold text-ink transition hover:border-accent hover:text-accent disabled:opacity-40">&larr; New patient</button>
          <span className="font-semibold text-ink">{patientId ? `Patient ${patientId}` : "Custom note"}</span>
          {patients.length > 0 && (
            <select disabled={busy} value="" onChange={(e) => { const p = patients.find((x) => x.id === e.target.value); if (p) pick(p); }} className="ml-auto rounded-xl border border-line-strong bg-white px-4 py-2.5 text-ink">
              <option value="">Switch to another demo patient...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>Patient {p.id}: {label(p)}</option>)}
            </select>
          )}
        </div>
      )}

      {err && <p role="alert" className="rounded-xl border border-viol/30 bg-viol-soft p-4 font-semibold text-viol">{err}</p>}
      {busy && <Loading elapsed={elapsed} />}

      {res && !busy && (
        <>
          <Summary res={res} />
          <div className="grid grid-cols-[620px_1fr] items-start gap-8">
            <Card className="sticky top-24 flex max-h-[calc(100vh-8rem)] flex-col">
              <div className="flex items-center justify-between border-b border-line px-6 py-4">
                <h2 className="text-xl font-semibold">Patient note</h2>
                <span className="text-[0.9rem] text-muted">personal data removed</span>
              </div>
              <div ref={noteBox} className="overflow-y-auto px-6 py-5 text-[1.2rem] leading-[1.75] text-body">
                <p className="whitespace-pre-wrap"><Highlighted note={note} spans={spans} active={active} /></p>
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line px-6 py-3 text-[0.9rem] text-muted">
                <span>Highlights show the evidence for the open trial.</span>
                <span>Hover or click a criterion to find it here.</span>
              </div>
            </Card>
            <section className="flex flex-col gap-5">
              <div className="flex items-baseline justify-between">
                <h2 className="text-2xl font-semibold">Ranked trials</h2>
                <span className="text-muted">{ranked.length} shortlisted · {screenedOut.length} dropped by the pre-filter</span>
              </div>
              {ranked.length === 0 && <p className="text-muted">No candidate passed screening.</p>}
              {ranked.map((t, i) => (
                <TrialCard key={t.nctId} t={t} rank={i + 1} open={openId === t.nctId} onToggle={() => { setOpenId(openId === t.nctId ? null : t.nctId); setPinned(null); setHover(null); }} activeEv={active} pinnedEv={pinned} onHover={setHover} onPin={(e) => setPinned(pinned === e ? null : e)} />
              ))}
              {screenedOut.length > 0 && (
                <details className="rounded-2xl border border-line bg-white p-5">
                  <summary className="cursor-pointer font-semibold text-ink">{screenedOut.length} trials dropped by the Nemotron Lightning pre-filter</summary>
                  <ul className="mt-3 flex flex-col gap-3">
                    {screenedOut.map((t) => (
                      <li key={t.nctId}>
                        <a className="font-semibold text-accent hover:underline" href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer">{t.nctId}</a> <span className="text-ink">{t.title}</span>
                        <p className="text-muted">{VERDICT_NAME[t.verdict]}. {t.screen?.reason}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          </div>
        </>
      )}
    </div>
  );
}
