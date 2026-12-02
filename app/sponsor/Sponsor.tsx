"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { MatchResponse } from "@/app/components/types";
import { Card, ModelBadge, Spinner, StatusChip, StatusIcon, VerdictPill, usd } from "@/app/components/ui";
import { rankPatients, reduceResult, trialIndex, type Pair, type Snapshot, type TrialSummary } from "./lib";

type CatalogTrial = { nctId: string; title: string };
type Live = { running: boolean; done: number; total: number; failed: number; wallMs: number; error?: string };

const DOT: Record<Pair["verdict"] | "none", string> = { eligible: "bg-met", excluded: "bg-viol", not_relevant: "bg-[#8a94a6]", none: "border-[1.5px] border-[#8a94a6]" };
const VERDICT_WORD = { eligible: "likely eligible", excluded: "excluded", not_relevant: "not relevant", none: "not a candidate" } as const;
const SHOWN_ISSUES = 3;

const empty = (t: CatalogTrial): TrialSummary => ({ ...t, screened: 0, eligible: 0, excluded: 0, notRelevant: 0, questions: 0, costUsd: 0 });
const when = (iso: string) => (iso ? `${new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin" })} CET` : "");
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

function ExternalIcon() {
  return <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M8 4H5a1 1 0 00-1 1v10a1 1 0 001 1h10a1 1 0 001-1v-3M11 4h5v5M16 4l-7 7" /></svg>;
}
function SearchIcon() {
  return <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden><circle cx="9" cy="9" r="5.5" /><path d="M13.2 13.2L17 17" /></svg>;
}

export default function Sponsor({ snapshot, catalog, initialTrial }: { snapshot: Snapshot; catalog: CatalogTrial[]; initialTrial?: string }) {
  const [snap, setSnap] = useState(snapshot);
  const [mode, setMode] = useState<"cached" | "live">("cached");
  const [live, setLive] = useState<Live | null>(null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(initialTrial ?? "");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [showNR, setShowNR] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLUListElement>(null);
  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    // Deep link: bring the preselected trial into view inside the list without scrolling the page.
    const ul = listRef.current, on = ul?.querySelector<HTMLElement>('[aria-current="true"]');
    if (ul && on) ul.scrollTop = on.offsetTop - ul.clientHeight / 2;
  }, []);

  const index = useMemo(() => trialIndex(snap.pairs), [snap.pairs]);
  const current = selected || index[0]?.nctId || "";
  const summary = index.find((t) => t.nctId === current) ?? empty(catalog.find((t) => t.nctId === current) ?? { nctId: current, title: "" });
  const ranked = useMemo(() => rankPatients(snap.pairs, current), [snap.pairs, current]);
  const relevant = ranked.filter((p) => p.verdict !== "not_relevant");
  const notRelevant = ranked.filter((p) => p.verdict === "not_relevant");
  const total = mode === "live" && live ? live.total || snap.patients.length : snap.patients.length;
  const knownTrial = !!summary.title;

  const listed = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return index;
    const byId = new Map(index.map((t) => [t.nctId, t]));
    return catalog.filter((t) => t.nctId.toLowerCase().includes(q) || t.title.toLowerCase().includes(q)).map((t) => byId.get(t.nctId) ?? empty(t)).sort((a, b) => b.eligible - a.eligible || b.screened - a.screened);
  }, [query, index, catalog]);

  function onListKey(e: KeyboardEvent<HTMLUListElement>) {
    const btns = [...(listRef.current?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
    const i = btns.indexOf(document.activeElement as HTMLButtonElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: btns.length - 1 }[e.key];
    if (to === undefined || !btns.length) return;
    e.preventDefault();
    const b = btns[Math.max(0, Math.min(btns.length - 1, to))];
    b.focus();
    b.click();
  }

  function pick(id: string) {
    setSelected(id);
    setOpen({});
    setShowNR(false);
    window.history.replaceState(null, "", `?trial=${id}`);
  }

  async function runLive() {
    const ctrl = new AbortController();
    abort.current = ctrl;
    const t0 = Date.now();
    setSelected(current); // keep the trial in view while the live list refills
    setLive({ running: true, done: 0, total: 0, failed: 0, wallMs: 0 });
    const tick = setInterval(() => setLive((l) => l && { ...l, wallMs: Date.now() - t0 }), 200);
    try {
      const r = await fetch("/api/patients", { signal: ctrl.signal });
      if (!r.ok) throw new Error(`Could not load the demo patients (HTTP ${r.status}).`);
      const { patients } = (await r.json()) as { patients: { id: string; text: string }[] };
      setLive((l) => l && { ...l, total: patients.length });
      setMode("live");
      setSnap({ createdAt: new Date().toISOString(), models: [], patients: [], pairs: [] });
      let next = 0;
      const worker = async () => {
        while (next < patients.length && !ctrl.signal.aborted) {
          const p = patients[next++];
          let ok = false;
          try {
            const res = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ patientId: p.id }), signal: ctrl.signal });
            const d = (await res.json()) as MatchResponse;
            if (ctrl.signal.aborted) return;
            if (res.ok && !d.error) {
              const red = reduceResult(p.id, p.text, d);
              setSnap((s) => ({ ...s, models: [...new Set([...s.models, ...d.models])], patients: [...s.patients, red.patient], pairs: [...s.pairs, ...red.pairs] }));
              ok = true;
            }
          } catch {
            if (ctrl.signal.aborted) return;
          }
          setLive((l) => l && { ...l, done: l.done + 1, failed: l.failed + (ok ? 0 : 1) });
        }
      };
      await Promise.all(Array.from({ length: 4 }, worker));
    } catch (e) {
      if (!ctrl.signal.aborted) setLive((l) => l && { ...l, error: e instanceof Error ? e.message : "Live screening failed." });
    } finally {
      clearInterval(tick);
      setLive((l) => l && { ...l, running: false, wallMs: Date.now() - t0 });
    }
  }

  function backToCached() {
    abort.current?.abort();
    setSnap(snapshot);
    setMode("cached");
    setLive(null);
  }

  const pct = live?.total ? (live.done / live.total) * 100 : 0;
  const liveCost = mode === "live" ? snap.patients.reduce((a, p) => a + p.costUsd, 0) : 0;
  const stub = snap.patients.some((p) => p.stub);
  const byPatient = new Map(ranked.map((p) => [p.patientId, p.verdict]));
  const dots = [...snap.patients].map((p) => ({ id: p.id, v: (byPatient.get(p.id) ?? "none") as keyof typeof DOT })).sort((a, b) => "eligible excluded not_relevant none".indexOf(a.v) - "eligible excluded not_relevant none".indexOf(b.v) || Number(a.id) - Number(b.id));
  const notCandidates = snap.patients.length - ranked.length;

  return (
    <div className="flex min-h-screen flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div className="max-w-[60rem]">
          <h1 className="text-[2rem] font-bold leading-tight sm:text-[2.6rem]">Find the patients for your trial.</h1>
          <p className="mt-2 text-[1.1rem] text-muted sm:text-[1.25rem]">For sponsors and CROs: pick a trial and see which of the {snapshot.patients.length || 50} demo patients the site&apos;s screening found, ranked, with open questions and cost.</p>
        </div>
        <div className="flex flex-col items-start gap-2 sm:items-end">
          {mode === "cached" ? (
            <button onClick={runLive} disabled={live?.running} className="press flex items-center gap-2.5 rounded-xl bg-accent px-6 py-3 text-[1.05rem] font-semibold text-white shadow-sm hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-slate-300">
              {live?.running && <Spinner size={18} />}
              {live?.running ? "Starting..." : "Re-screen all patients live"}
            </button>
          ) : (
            <button onClick={backToCached} className="press rounded-xl border border-line-strong bg-surface px-6 py-3 text-[1.05rem] font-semibold text-ink hover:bg-canvas">
              {live?.running ? "Stop and show cached run" : "Back to cached run"}
            </button>
          )}
          <p className="text-[0.9rem] text-muted">
            {mode === "cached" ? (snap.createdAt ? `Cached run of ${snap.patients.length} patients, ${when(snap.createdAt)}. Instant.` : "No cached run yet.") : "Live run on Nebius Token Factory: about 3 minutes and $0.20 for 50 patients."}
          </p>
        </div>
      </div>

      {live && mode === "live" && (
        <Card className="fade-up px-6 py-5 sm:px-8">
          <div className="flex flex-wrap items-center justify-between gap-x-10 gap-y-2">
            <p className="flex items-center gap-2.5 text-[1.1rem] font-semibold text-ink" aria-live="polite">
              {live.running ? <><span className="text-accent"><Spinner size={18} /></span>Screening live, 4 patients at a time: {live.done} of {live.total || "..."} done</> : live.error ? <span className="text-viol">{live.error}</span> : `Live run finished: ${live.done - live.failed} of ${live.total} patients screened.`}
            </p>
            <p className="tnum text-muted">
              {(live.wallMs / 1000).toFixed(1)} s · {usd(liveCost)} so far{live.failed > 0 && <span className="font-semibold text-viol"> · {plural(live.failed, "patient")} failed</span>}
            </p>
          </div>
          <div className="mt-4 h-2.5 overflow-hidden rounded-full bg-line" role="progressbar" aria-label="Live screening progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100} aria-valuetext={`${live.done} of ${live.total} patients screened`}>
            <div className="h-full rounded-full bg-accent transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
          </div>
        </Card>
      )}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(320px,410px)_1fr]">
        <Card className="overflow-hidden lg:sticky lg:top-[5.5rem]">
          <div className="border-b border-line p-4">
            <label htmlFor="trial-search" className="sr-only">Search cached trials by NCT id or title</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-muted"><SearchIcon /></span>
              <input id="trial-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="NCT id or trial title" autoComplete="off" className="w-full rounded-xl border border-line-strong bg-surface py-2.5 pl-11 pr-3 text-[1rem] text-ink placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" />
            </div>
            <p className="mt-2.5 px-1 text-[0.85rem] text-muted">
              {query.trim() ? `${plural(listed.length, "cached trial")} ${listed.length === 1 ? "matches" : "match"}` : `${plural(index.length, "trial")} with screened patients, most eligible first. Arrow keys move through the list.`}
            </p>
          </div>
          {listed.length ? (
            <ul ref={listRef} onKeyDown={onListKey} className="pane relative max-h-[20rem] overflow-y-auto p-2 lg:max-h-[calc(100vh-15rem)]" aria-label="Trials">
              {listed.map((t, i) => {
                const on = t.nctId === current;
                const tabbable = on || (i === 0 && !listed.some((x) => x.nctId === current));
                return (
                  <li key={t.nctId}>
                    <button onClick={() => pick(t.nctId)} tabIndex={tabbable ? 0 : -1} aria-current={on ? "true" : undefined} className={`press w-full rounded-xl px-3.5 py-3 text-left ${on ? "bg-accent-soft" : "hover:bg-canvas"}`}>
                      <span className="flex items-baseline justify-between gap-3">
                        <span className={`tnum text-[0.95rem] font-semibold ${on ? "text-accent" : "text-ink"}`}>{t.nctId}</span>
                        <span className="tnum shrink-0 text-[0.85rem] text-muted">
                          {t.screened ? <><span className={`font-semibold ${t.eligible ? "text-met" : "text-muted"}`}>{t.eligible} eligible</span> of {t.screened}</> : "no candidates"}
                        </span>
                      </span>
                      <span className="mt-0.5 line-clamp-2 block text-[0.92rem] leading-snug text-body">{t.title}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <div className="px-5 py-8 text-center">
              <p className="font-semibold text-ink">{query.trim() ? `No cached trial matches "${query.trim()}".` : live?.running ? "Waiting for the first patients..." : "No screened trials yet."}</p>
              <p className="mt-1 text-[0.92rem] text-muted">{query.trim() ? `Try an NCT id such as ${index[0]?.nctId ?? catalog[0]?.nctId ?? "NCT00361777"} or a condition word.` : live?.running ? "Trials appear here as patients finish screening." : "Run the screening live to fill this list."}</p>
              {live?.running && !query.trim() && <div className="mt-5 flex flex-col gap-2" aria-hidden>{[0, 1, 2].map((i) => <div key={i} className="shimmer h-12 rounded-xl" />)}</div>}
            </div>
          )}
        </Card>

        <div className="flex min-w-0 flex-col gap-6">
          {!current ? (
            <Card className="px-8 py-14 text-center">
              <p className="text-[1.2rem] font-semibold text-ink">Pick a trial to see its patients.</p>
              <p className="mt-1 text-muted">{live?.running ? "The live run is screening patients now." : "Search the cached trials on the left."}</p>
            </Card>
          ) : (
            <>
              <Card key={current} className="fade-up px-6 py-6 sm:px-8">
                <a href={`https://clinicaltrials.gov/study/${current}`} target="_blank" rel="noreferrer" className="tnum inline-flex items-center gap-1.5 font-semibold text-accent hover:underline">
                  {current}<ExternalIcon /><span className="sr-only">(opens ClinicalTrials.gov in a new tab)</span>
                </a>
                <h2 className="mt-1 text-[1.35rem] font-semibold leading-snug sm:text-[1.6rem]">{summary.title || "Trial not in the cached set"}</h2>
                {ranked.length > 0 ? (
                  <>
                    <p className="mt-5 text-[1.6rem] font-bold leading-tight text-ink sm:text-[2rem]">
                      <span className="tnum text-met">{summary.eligible}</span> of {total} patients likely eligible
                    </p>
                    <p className="tnum mt-1 text-muted">
                      {plural(summary.excluded, "excluded", "excluded")} · {summary.notRelevant} not relevant · {Math.max(0, notCandidates)} not retrieved as {notCandidates === 1 ? "a candidate" : "candidates"}
                      {live?.running && mode === "live" ? ` · ${Math.max(0, total - snap.patients.length)} still screening` : ""}
                    </p>
                  </>
                ) : (
                  <p className="mt-5 text-[1.15rem] font-semibold text-ink">{knownTrial ? (live?.running && mode === "live" ? "No patient screened against this trial yet." : `None of the ${total} demo patients was retrieved as a candidate for this trial.`) : "This NCT id is not in the cached trials."}</p>
                )}
                {knownTrial && snap.patients.length > 0 && (
                  <div className="mt-5 flex flex-wrap gap-[5px]" role="img" aria-label={`One dot per demo patient: ${summary.eligible} likely eligible, ${summary.excluded} excluded, ${summary.notRelevant} not relevant, ${Math.max(0, notCandidates)} not a candidate.`}>
                    {dots.map((d, i) => (
                      <span key={d.id} title={`Patient #${d.id}: ${VERDICT_WORD[d.v]}`} className={`fade-up h-3.5 w-3.5 rounded-full ${DOT[d.v]}`} style={{ animationDelay: `${Math.min(i, 49) * 10}ms` }} />
                    ))}
                  </div>
                )}
                {!knownTrial && index[0] && (
                  <button onClick={() => pick(index[0].nctId)} className="press mt-4 rounded-xl border border-line-strong bg-surface px-5 py-2.5 font-semibold text-ink hover:bg-canvas">
                    Show the trial with the most eligible patients
                  </button>
                )}
                {knownTrial && <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-line pt-4">
                  <p className="tnum text-ink">
                    <span className="font-semibold">{usd(summary.costUsd)}</span> <span className="text-muted">model cost to screen these patients for this trial</span>
                    {summary.eligible > 0 && <span className="text-muted"> · {usd(summary.costUsd / summary.eligible)} per eligible patient</span>}
                  </p>
                  <div className="flex flex-wrap gap-2 sm:ml-auto">
                    {snap.models.map((m) => <ModelBadge key={m} id={m} withRole={false} />)}
                    {stub && <span className="rounded-full bg-unc-soft px-3 py-1 text-[0.85rem] font-semibold text-unc">canned demo outputs</span>}
                  </div>
                </div>}
                <p className="sr-only" aria-live="polite">{summary.title ? `${current}: ${summary.eligible} of ${total} patients likely eligible.` : ""}</p>
              </Card>

              {relevant.length > 0 && (
                <Card className="overflow-hidden">
                  <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-line px-6 py-4">
                    <h2 className="text-xl font-semibold">Ranked patients</h2>
                    <p className="text-[0.9rem] text-muted">Eligible first, then by match score. Open a patient for the full criterion check.</p>
                  </div>
                  <ol>
                    {relevant.map((p, i) => <PatientRow key={p.patientId} rank={i + 1} p={p} snippet={snap.patients.find((x) => x.id === p.patientId)?.snippet ?? ""} open={!!open[p.patientId]} toggle={() => setOpen((o) => ({ ...o, [p.patientId]: !o[p.patientId] }))} />)}
                  </ol>
                </Card>
              )}

              {notRelevant.length > 0 && (
                <Card className="overflow-hidden">
                  <button onClick={() => setShowNR((v) => !v)} aria-expanded={showNR} aria-controls="not-relevant" className="press flex w-full items-center justify-between gap-4 px-6 py-4 text-left hover:bg-canvas">
                    <span className="font-semibold text-ink">{plural(notRelevant.length, "patient")} retrieved but judged not relevant</span>
                    <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={`text-muted transition-transform duration-200 ${showNR ? "rotate-180" : ""}`} aria-hidden><path d="M5 8l5 5 5-5" /></svg>
                  </button>
                  <div id="not-relevant" className="reveal" data-open={showNR}>
                    <div>
                      <ol className="border-t border-line" inert={!showNR}>
                        {notRelevant.map((p, i) => <PatientRow key={p.patientId} rank={relevant.length + i + 1} p={p} snippet={snap.patients.find((x) => x.id === p.patientId)?.snippet ?? ""} open={!!open[p.patientId]} toggle={() => setOpen((o) => ({ ...o, [p.patientId]: !o[p.patientId] }))} />)}
                      </ol>
                    </div>
                  </div>
                </Card>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function PatientRow({ rank, p, snippet, open, toggle }: { rank: number; p: Pair; snippet: string; open: boolean; toggle: () => void }) {
  const issues = [...p.violated.map((c) => ({ kind: "violated" as const, c })), ...p.questions.map((q) => ({ kind: "unclear" as const, q }))];
  const shown = open ? issues : issues.slice(0, SHOWN_ISSUES);
  const hidden = issues.length - shown.length;
  return (
    <li className="fade-up grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 border-b border-line px-4 py-4 last:border-0 sm:grid-cols-[2.5rem_minmax(0,1fr)_auto] sm:px-6">
      <span className="tnum pt-0.5 text-[1.05rem] font-semibold text-muted"><span className="sr-only">Rank </span>{rank}</span>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <Link href={`/screen?patient=${p.patientId}`} className="text-[1.1rem] font-bold text-accent hover:underline" aria-label={`Patient ${p.patientId}: open the full criterion check`}>Patient #{p.patientId}</Link>
          <VerdictPill verdict={p.verdict} />
          <span className="tnum text-[0.9rem] text-muted" title="Match score from the criterion check, 0 to 1">score {p.score.toFixed(2)}</span>
        </div>
        <p className="mt-1 line-clamp-2 text-[0.95rem] text-muted">{snippet}</p>
        {shown.length > 0 && (
          <ul className="mt-2.5 flex flex-col gap-1.5" aria-label={`Open questions and exclusion reasons for patient ${p.patientId}`}>
            {shown.map((x, j) => (
              <li key={j} className="flex gap-2 text-[0.95rem] leading-snug">
                <span className={`mt-0.5 shrink-0 ${x.kind === "violated" ? "text-viol" : "text-unc"}`}><StatusIcon status={x.kind} size={16} /></span>
                {x.kind === "violated" ? (
                  <span className="min-w-0 text-ink">
                    <span className="sr-only">Violated: </span>{x.c.text}
                    {x.c.evidence && <span className="text-muted"> - &ldquo;{x.c.evidence}&rdquo;</span>}
                  </span>
                ) : (
                  <span className="min-w-0 text-ink"><span className="sr-only">Open question: </span>{x.q}</span>
                )}
              </li>
            ))}
          </ul>
        )}
        {(hidden > 0 || (open && issues.length > SHOWN_ISSUES)) && (
          <button onClick={toggle} aria-expanded={open} className="press mt-2 rounded-lg px-1 text-[0.9rem] font-semibold text-accent hover:underline">
            {open ? "Show fewer" : `Show ${hidden} more`}
          </button>
        )}
      </div>
      <div className="col-start-2 mt-3 flex flex-wrap items-center gap-2 sm:col-start-3 sm:mt-0 sm:flex-col sm:items-end">
        <div className="flex flex-wrap gap-1.5">
          <StatusChip status="met" count={p.met} />
          {p.violated.length > 0 && <StatusChip status="violated" count={p.violated.length} />}
          {p.questions.length > 0 && <StatusChip status="unclear" count={p.questions.length} />}
        </div>
        <span className="tnum text-[0.85rem] text-muted">{usd(p.costUsd)} to screen</span>
      </div>
    </li>
  );
}
