"use client";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { MatchResponse, MatchTrial } from "@/app/components/types";
import { Card, ModelBadge, Spinner, VerdictPill, usd } from "@/app/components/ui";
import { CriterionDots, CriterionLegend } from "@/app/components/patient-dots/PatientDots";

type Row = { id: string; snippet: string; state: "queued" | "running" | "done" | "error"; res?: MatchResponse; err?: string };

const WORKERS = 6; // parallel patients; each match already fans out criterion checks inside the engine

function Kpi({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p className="text-[0.9rem] font-semibold uppercase tracking-wider text-muted">{label}</p>
      <p className="tnum text-[2.6rem] font-bold leading-tight text-ink">{value}</p>
      {sub && <p className="tnum text-muted">{sub}</p>}
    </div>
  );
}

/** Best trial for the shortlist: first eligible, else the highest-scoring trial. */
function bestTrial(res?: MatchResponse): MatchTrial | undefined {
  if (!res?.trials.length) return undefined;
  return res.trials.find((t) => t.verdict === "eligible") ?? [...res.trials].sort((a, b) => b.score - a.score)[0];
}

function openQuestions(t?: MatchTrial) {
  return (t?.criteria ?? []).filter((c) => c.status === "unclear").map((c) => c.question || c.text);
}

async function matchOnce(patientId: string): Promise<MatchResponse> {
  let last = "failed";
  for (let attempt = 0; attempt < 5; attempt++) {
    if (attempt) await new Promise((ok) => setTimeout(ok, 1000 * 2 ** attempt)); // 2, 4, 8, 16 s: rides out short bursts of Worker 1101 / provider 429
    const r = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ patientId }) });
    const d = (await r.json().catch(() => ({}))) as MatchResponse;
    if (r.ok && !d.error) return d;
    last = d.error ?? `request failed (${r.status})`;
    if (r.status < 500) break; // only retry server or provider errors (Token Factory 429/529 under load)
  }
  throw new Error(last);
}

export default function BatchScreen() {
  const [criteriaModel, setCriteriaModel] = useState("nvidia/nemotron-3-super-120b-a12b");
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [wall, setWall] = useState(0);
  const [onlyElig, setOnlyElig] = useState(false);
  const [loadErr, setLoadErr] = useState("");
  const tick = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => () => { if (tick.current) clearInterval(tick.current); }, []);

  async function go() {
    setRunning(true);
    setLoadErr("");
    setWall(0);
    // Keep the rows (no layout jump) but drop the previous results, so a re-run never shows stale numbers.
    setRows((rs) => rs.map(({ id, snippet }) => ({ id, snippet, state: "queued" })));
    let patients: { id: string; text: string }[];
    try {
      const cfg = (await (await fetch("/api/patients")).json()) as { patients: { id: string; text: string }[]; criteriaModel?: string };
      patients = cfg.patients;
      if (cfg.criteriaModel) setCriteriaModel(cfg.criteriaModel);
    } catch (e) {
      setLoadErr(`Could not load the demo patients: ${e instanceof Error ? e.message : String(e)}`);
      setRows([]);
      setRunning(false);
      return;
    }
    const start = Date.now();
    setWall(0);
    if (tick.current) clearInterval(tick.current);
    tick.current = setInterval(() => setWall(Date.now() - start), 100);
    setRows(patients.map((p) => ({ id: p.id, snippet: p.text.replace(/\s+/g, " ").slice(0, 90).replace(/\s\S*$/, "") + "...", state: "queued" })));
    let next = 0;
    const patch = (i: number, r: Partial<Row>) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, ...r } : x)));
    const worker = async () => {
      while (next < patients.length) {
        const i = next++;
        patch(i, { state: "running" });
        try {
          patch(i, { state: "done", res: await matchOnce(patients[i].id) });
        } catch (e) {
          patch(i, { state: "error", err: e instanceof Error ? e.message : String(e) });
        }
      }
    };
    await Promise.all(Array.from({ length: WORKERS }, worker));
    if (tick.current) clearInterval(tick.current);
    setWall(Date.now() - start);
    setRunning(false);
  }

  const done = rows.filter((r) => r.state === "done" || r.state === "error").length;
  const failed = rows.filter((r) => r.state === "error").length;
  const cost = rows.reduce((a, r) => a + (r.res?.costUsd ?? 0), 0);
  const withMatch = rows.filter((r) => r.res?.trials.some((t) => t.verdict === "eligible")).length;
  const questions = rows.reduce((a, r) => a + openQuestions(bestTrial(r.res)).length, 0);
  const stub = rows.some((r) => r.res?.meta?.stub);
  const pct = rows.length ? (done / rows.length) * 100 : 0;
  const shown = useMemo(() => (onlyElig ? rows.filter((r) => r.res?.trials.some((t) => t.verdict === "eligible")) : rows), [rows, onlyElig]);
  const finished = rows.length > 0 && !running;

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="text-[2.6rem] font-bold leading-tight">Screen the whole waiting list.</h1>
          <p className="mt-2 max-w-[56rem] text-[1.25rem] text-muted">The same pipeline runs for all 50 demo patients in parallel. You get a shortlist with the best trial per patient, the open questions for the nurse, and the total cost and time.</p>
        </div>
        <button onClick={go} disabled={running} className="press flex items-center gap-3 rounded-xl bg-accent px-9 py-3.5 text-[1.2rem] font-semibold text-white shadow-sm hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-slate-300">
          {running && <Spinner />}{running ? "Screening..." : rows.length ? "Run again" : "Screen all patients"}
        </button>
      </div>

      {loadErr && <p role="alert" className="rounded-xl bg-viol-soft px-5 py-3 font-medium text-viol">{loadErr}</p>}

      {/* Live region stays mounted so screen readers announce the result when it appears (sr-only is out of the flex flow). */}
      <p role="status" className="sr-only">{finished ? `Done. ${done} patients screened in ${(wall / 1000).toFixed(1)} seconds for ${usd(cost)} in total. ${withMatch} have at least one eligible trial.` : ""}</p>
      {finished && (
        <div className="fade-up rounded-2xl bg-met-soft px-7 py-4 text-[1.15rem] text-ink">
          <span className="font-semibold">Done.</span> {done} patients screened in <span className="tnum font-semibold">{(wall / 1000).toFixed(1)} s</span> for <span className="tnum font-semibold">{usd(cost)}</span> in total.
          {" "}{withMatch} have at least one eligible trial{questions ? `, ${questions} open questions to check` : ""}{failed ? `, ${failed} failed` : ""}.
        </div>
      )}

      {rows.length > 0 && (
        <Card className="fade-up px-8 py-6">
          <div className="flex flex-wrap items-start gap-x-16 gap-y-6">
            <div className="flex flex-wrap items-start gap-x-14 gap-y-4">
              <Kpi label="Patients screened" value={`${done} / ${rows.length}`} />
              <Kpi label="Total cost" value={usd(cost)} sub={done > failed ? `${usd(cost / (done - failed))} per patient` : undefined} />
              <Kpi label="Total time" value={`${(wall / 1000).toFixed(1)} s`} sub={done ? `${(wall / 1000 / done).toFixed(2)} s per patient` : undefined} />
              <Kpi label="With eligible trial" value={String(withMatch)} sub={`${questions} open questions`} />
            </div>
            <div className="ml-auto flex flex-col items-end gap-4">
              <div className="flex flex-wrap justify-end gap-2"><ModelBadge id="Qwen/Qwen3-Embedding-8B" withRole={false} /><ModelBadge id={criteriaModel} withRole={false} /></div>
              {stub && <span className="rounded-full bg-unc-soft px-3 py-1 text-[0.9rem] font-semibold text-unc">canned demo outputs</span>}
            </div>
          </div>
          <div className="mt-5 h-3 overflow-hidden rounded-full bg-slate-200" role="progressbar" aria-label="Screening progress" aria-valuenow={Math.round(pct)} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        </Card>
      )}

      {rows.length > 0 && (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b border-line px-6 py-4">
            <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
              <h2 className="text-xl font-semibold">Shortlist</h2>
              <CriterionLegend />
            </div>
            <label className="flex cursor-pointer items-center gap-3 font-semibold text-ink">
              <input type="checkbox" checked={onlyElig} onChange={(e) => setOnlyElig(e.target.checked)} className="h-5 w-5 accent-[#2257d6]" />
              Only patients with an eligible trial
            </label>
          </div>
          <div className="overflow-x-auto">
          <table className="w-full min-w-[68rem] table-fixed break-words text-left">
            <thead>
              <tr className="border-b border-line bg-canvas text-[0.9rem] uppercase tracking-wider text-muted">
                <th className="w-[22%] px-6 py-3">Patient</th>
                <th className="px-3 py-3">Best trial</th>
                <th className="w-56 px-3 py-3">Verdict, criteria</th>
                <th className="w-[26%] px-3 py-3">Open questions</th>
                <th className="w-28 px-3 py-3 text-right">Cost</th>
                <th className="w-28 px-6 py-3 text-right">Time</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const best = bestTrial(r.res);
                const qs = openQuestions(best);
                return (
                  <tr key={r.id} id={`patient-${r.id}`} className="scroll-mt-24 border-b border-line align-top last:border-0 hover:bg-accent-soft/40">
                    <td className="px-6 py-3.5">
                      <Link href={`/screen?patient=${r.id}`} className="text-[1.1rem] font-bold text-accent hover:underline">#{r.id}</Link>
                      <p className="line-clamp-2 text-[0.9rem] text-muted">{r.snippet}</p>
                    </td>
                    <td className="px-3 py-3.5">
                      {r.state === "queued" && <p className="font-medium text-muted">Queued</p>}
                      {r.state === "running" && <p className="flex items-center gap-2 font-semibold text-accent"><Spinner size={16} />Screening...</p>}
                      {r.state === "error" && <p className="line-clamp-2 font-semibold text-viol" title={r.err}>{r.err}</p>}
                      {r.state === "done" && (best ? (
                        <p className="line-clamp-2 text-ink" title={best.title}>
                          <a className="font-semibold text-accent hover:underline" href={`https://clinicaltrials.gov/study/${best.nctId}`} target="_blank" rel="noreferrer">{best.nctId}</a>{" "}
                          {best.title} <span className="tnum text-muted">({best.score.toFixed(2)})</span>
                        </p>
                      ) : <p className="text-muted">No candidate trial</p>)}
                    </td>
                    <td className="px-3 py-3.5">{best && <div className="flex flex-col items-start gap-2"><VerdictPill verdict={best.verdict} /><CriterionDots criteria={best.criteria} size="sm" /></div>}</td>
                    <td className="px-3 py-3.5">
                      {r.state === "done" && (qs.length ? (
                        <p className="line-clamp-2 text-[0.95rem] text-ink" title={qs.join("\n")}>
                          <span className="tnum mr-1.5 rounded-full bg-unc-soft px-2 py-0.5 text-[0.85rem] font-semibold text-unc">{qs.length}</span>
                          {qs[0]}
                        </p>
                      ) : <p className="text-muted">None</p>)}
                    </td>
                    <td className="tnum whitespace-nowrap px-3 py-3.5 text-right text-ink">{r.res ? usd(r.res.costUsd) : ""}</td>
                    <td className="tnum whitespace-nowrap px-6 py-3.5 text-right text-ink">{r.res ? `${(r.res.latencyMs / 1000).toFixed(1)} s` : ""}</td>
                  </tr>
                );
              })}
              {shown.length === 0 && (
                <tr><td colSpan={6} className="px-6 py-8 text-center text-muted">No patient with an eligible trial yet.</td></tr>
              )}
            </tbody>
          </table>
          </div>
          {finished && <p className="border-t border-line bg-canvas px-6 py-3 text-muted">Click a patient number to open the full criterion-by-criterion view.</p>}
        </Card>
      )}
    </div>
  );
}
