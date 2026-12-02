"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { VERDICT_NAME, type MatchCriterion, type MatchResponse, type MatchTrial } from "./types";

const STATUS_STYLE: Record<string, string> = {
  met: "bg-emerald-100 text-emerald-800",
  violated: "bg-red-100 text-red-800",
  unclear: "bg-amber-100 text-amber-800",
};
const LABEL_STYLE = { not_relevant: "bg-stone-200 text-stone-700", excluded: "bg-red-100 text-red-800", eligible: "bg-emerald-100 text-emerald-800" };

function highlight(note: string, spans: string[], active: string | null) {
  const found = spans
    .map((s) => ({ s, i: note.toLowerCase().indexOf(s.toLowerCase()) }))
    .filter((x) => x.i >= 0)
    .sort((a, b) => a.i - b.i);
  const parts: React.ReactNode[] = [];
  let pos = 0;
  for (const f of found) {
    if (f.i < pos) continue;
    parts.push(note.slice(pos, f.i));
    const on = active !== null && f.s.toLowerCase() === active.toLowerCase();
    parts.push(<mark key={f.i} id={on ? "active-evidence" : undefined} className={on ? "rounded bg-yellow-300 px-0.5" : "rounded bg-yellow-100 px-0.5"}>{note.slice(f.i, f.i + f.s.length)}</mark>);
    pos = f.i + f.s.length;
  }
  parts.push(note.slice(pos));
  return parts;
}

function CriterionRow({ c, onEvidence, active }: { c: MatchCriterion; onEvidence: (e: string) => void; active: boolean }) {
  return (
    <li className={`rounded-lg border p-3 ${c.kind === "exclusion" && c.status === "violated" ? "border-red-400 bg-red-50" : "border-stone-200"} ${active ? "ring-2 ring-yellow-400" : ""}`}>
      <div className="flex items-start gap-2">
        <span className={`mt-0.5 shrink-0 rounded px-2 py-0.5 text-sm font-semibold ${STATUS_STYLE[c.status]}`}>{c.status}</span>
        <div className="min-w-0">
          <p className="text-sm uppercase tracking-wide text-stone-500">{c.kind}</p>
          <p className="break-words">{c.text}</p>
          <p className="mt-1 text-stone-700">{c.reason}</p>
          {c.evidence && <button onClick={() => onEvidence(c.evidence!)} className="mt-1 block text-left text-sm italic text-blue-700 underline decoration-dotted">&ldquo;{c.evidence}&rdquo;</button>}
          {c.status === "unclear" && c.question && <p className="mt-1 rounded bg-amber-50 px-2 py-1 text-sm text-amber-900"><b>Ask the patient / chart:</b> {c.question}</p>}
        </div>
      </div>
    </li>
  );
}

function TrialCard({ t, rank, onEvidence, activeEvidence }: { t: MatchTrial; rank: number; onEvidence: (e: string) => void; activeEvidence: string | null }) {
  const [open, setOpen] = useState(rank <= 2);
  const counts: Record<string, number> = { met: 0, violated: 0, unclear: 0 };
  t.criteria.forEach((c) => counts[c.status]++);
  return (
    <article className={`rounded-xl border bg-white p-4 shadow-sm ${t.redFlags ? "border-red-300" : "border-stone-200"}`}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 text-left">
        <span className="text-2xl font-bold text-stone-400">#{rank}</span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={`rounded-full px-3 py-0.5 text-sm font-semibold ${LABEL_STYLE[t.verdict]}`}>{VERDICT_NAME[t.verdict]}</span>
            <a href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="text-sm text-blue-700 underline">{t.nctId}</a>
            <span className="text-sm text-stone-500">score {t.score.toFixed(2)}</span>
          </div>
          <h3 className="mt-1 font-semibold leading-snug">{t.title}</h3>
          <p className="text-sm text-stone-600">{t.screen?.reason}</p>
          {t.criteria.length > 0 && <p className="mt-1 text-sm"><span className="text-emerald-700">{counts.met} met</span> - <span className="text-red-700">{counts.violated} violated</span> - <span className="text-amber-700">{counts.unclear} unclear</span></p>}
          {!!t.redFlags && <p className="mt-1 rounded bg-red-100 px-2 py-1 text-sm font-semibold text-red-800">Red flag: {t.redFlags} exclusion criterion applies</p>}
        </div>
      </button>
      {open && t.criteria.length > 0 && (
        <ul className="mt-3 flex flex-col gap-2">
          {[...t.criteria].sort((a, b) => (a.status === "violated" ? 0 : a.status === "unclear" ? 1 : 2) - (b.status === "violated" ? 0 : b.status === "unclear" ? 1 : 2)).map((c, i) => <CriterionRow key={i} c={c} onEvidence={onEvidence} active={!!activeEvidence && c.evidence === activeEvidence} />)}
        </ul>
      )}
    </article>
  );
}

export default function Screener() {
  const [patients, setPatients] = useState<{ id: string; text: string }[]>([]);
  const [text, setText] = useState("");
  const [patientId, setPatientId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<MatchResponse | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const noteRef = useRef<HTMLDivElement>(null);

  useEffect(() => { fetch("/api/patients").then((r) => r.json()).then((d) => setPatients(d.patients ?? [])).catch(() => {}); }, []);
  useEffect(() => { if (active) document.getElementById("active-evidence")?.scrollIntoView({ block: "center", behavior: "smooth" }); }, [active]);

  async function run(body: { patientId?: string; text?: string }) {
    setBusy(true); setRes(null); setErr(null); setActive(null); setElapsed(0);
    const t0 = Date.now();
    timer.current = setInterval(() => setElapsed(Date.now() - t0), 100);
    try {
      const r = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      if (!r.ok) setErr(d.error ?? "Request failed"); else setRes(d);
    } catch (e) { setErr(String(e)); }
    finally { if (timer.current) clearInterval(timer.current); setBusy(false); }
  }

  const spans = useMemo(() => (res ? res.trials.flatMap((t) => t.criteria.map((c) => c.evidence ?? "")).filter(Boolean) : []), [res]);
  const screenedOut = res?.trials.filter((t) => t.screen?.verdict === "unlikely") ?? [];
  const ranked = res?.trials.filter((t) => t.screen?.verdict !== "unlikely") ?? [];
  const note = res?.meta?.note ?? text;

  return (
    <div className="flex flex-col gap-5">
      <section className="rounded-xl border border-stone-200 bg-white p-4">
        <h1 className="text-2xl font-bold">Screen a patient against candidate trials</h1>
        <p className="text-stone-600">Pick an example patient (TREC Clinical Trials 2022 topics) or paste your own summary.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          {patients.slice(0, 5).map((p) => (
            <button key={p.id} disabled={busy} onClick={() => { setPatientId(p.id); setText(p.text); run({ patientId: p.id }); }} className={`rounded-lg border px-3 py-2 text-left text-sm hover:bg-stone-100 disabled:opacity-50 ${patientId === p.id ? "border-stone-900" : "border-stone-300"}`}>
              <b>Patient {p.id}</b><br /><span className="text-stone-600">{p.text.slice(0, 48)}...</span>
            </button>
          ))}
          {patients.length > 5 && (
            <select disabled={busy} value="" onChange={(e) => { const p = patients.find((x) => x.id === e.target.value); if (p) { setPatientId(p.id); setText(p.text); run({ patientId: p.id }); } }} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-sm">
              <option value="">All {patients.length} patients...</option>
              {patients.map((p) => <option key={p.id} value={p.id}>Patient {p.id}: {p.text.slice(0, 50)}</option>)}
            </select>
          )}
        </div>
        <div className="mt-3 flex flex-col gap-2 md:flex-row">
          <textarea value={text} onChange={(e) => { setText(e.target.value); setPatientId(null); }} rows={4} placeholder="Paste a patient summary (names, dates of birth, IDs, contact data are removed before any model call)..." className="min-h-24 flex-1 rounded-lg border border-stone-300 p-3" />
          <button disabled={busy || text.trim().length < 20} onClick={() => run(patientId ? { patientId } : { text })} className="rounded-lg bg-stone-900 px-6 py-3 text-lg font-semibold text-white disabled:opacity-40 md:w-52">{busy ? "Screening..." : "Screen"}</button>
        </div>
      </section>

      {(busy || res) && (
        <section className="sticky top-0 z-10 flex flex-wrap items-baseline gap-x-8 gap-y-1 rounded-xl border border-stone-200 bg-white/95 p-3 shadow-sm backdrop-blur" aria-live="polite">
          <span className="text-xl font-bold">{res ? `This screening cost $${res.costUsd.toFixed(4)}` : "Screening..."}</span>
          <span>{((res ? res.latencyMs : elapsed) / 1000).toFixed(1)} s</span>
          {res && res.meta && <>
            <span className="text-stone-600">{res.meta.candidates} candidate trials - {res.meta.survivors} passed pre-filter</span>
            <span className="text-stone-600">retrieval ${res.meta.stage0CostUsd.toFixed(4)} - pre-filter ${res.meta.stage1CostUsd.toFixed(4)} - criterion check ${res.meta.stage2CostUsd.toFixed(4)}</span>
            {res.meta.redactions > 0 && <span className="text-stone-600">{res.meta.redactions} PII item(s) removed before model calls</span>}
            {res.meta.errors > 0 && <span className="text-red-700">{res.meta.errors} call(s) failed</span>}
            {res.meta.fallbacksUsed.length > 0 && <span className="rounded bg-orange-100 px-2 text-orange-800">fallback model used: {res.meta.fallbacksUsed.join(", ")}</span>}
            {res.meta.stub && <span className="rounded bg-amber-100 px-2 text-amber-800">stub outputs, not real model results</span>}
            <span className="w-full text-sm text-stone-500">Models: {res.models.join(" - ")}</span>
          </>}
        </section>
      )}
      {err && <p className="rounded-lg bg-red-50 p-3 text-red-800">{err}</p>}

      {res && (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <section ref={noteRef} className="h-fit rounded-xl border border-stone-200 bg-white p-4 lg:sticky lg:top-20">
            <h2 className="mb-2 text-lg font-semibold">Patient note</h2>
            <p className="whitespace-pre-wrap leading-relaxed">{highlight(note, spans, active)}</p>
            <p className="mt-2 text-sm text-stone-500">Highlighted passages are evidence cited by the model. Click a quote in a criterion to jump to it.</p>
          </section>
          <section className="flex flex-col gap-3">
            <h2 className="text-lg font-semibold">Ranked trials</h2>
            {ranked.length === 0 && <p className="text-stone-600">No candidate passed screening.</p>}
            {ranked.map((t, i) => <TrialCard key={t.nctId} t={t} rank={i + 1} onEvidence={setActive} activeEvidence={active} />)}
            {screenedOut.length > 0 && (
              <details className="rounded-xl border border-stone-200 bg-white p-4">
                <summary className="cursor-pointer font-semibold">{screenedOut.length} trial(s) screened out at stage 1</summary>
                <ul className="mt-2 flex flex-col gap-2 text-sm">{screenedOut.map((t) => <li key={t.nctId}><a className="text-blue-700 underline" href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer">{t.nctId}</a> {t.title}<br /><span className="text-stone-600">{t.screen?.reason}</span></li>)}</ul>
              </details>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
