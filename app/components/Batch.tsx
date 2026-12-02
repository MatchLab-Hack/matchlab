"use client";
import { useState } from "react";
import type { MatchResponse } from "./types";

interface Row { id: string; snippet: string; res?: MatchResponse; err?: string }

export default function Batch() {
  const [rows, setRows] = useState<Row[]>([]);
  const [running, setRunning] = useState(false);
  const [t0, setT0] = useState(0);
  const [wall, setWall] = useState(0);

  async function go() {
    setRunning(true);
    const { patients } = (await (await fetch("/api/patients")).json()) as { patients: { id: string; text: string }[] };
    const start = Date.now();
    setT0(start); setWall(0);
    const init: Row[] = patients.map((p) => ({ id: p.id, snippet: p.text.slice(0, 70) }));
    setRows(init);
    let next = 0;
    const worker = async () => {
      while (next < patients.length) {
        const i = next++;
        try {
          const r = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ patientId: patients[i].id }) });
          const d = await r.json();
          setRows((rs) => rs.map((x, j) => (j === i ? (r.ok ? { ...x, res: d } : { ...x, err: d.error ?? "failed" }) : x)));
        } catch (e) {
          setRows((rs) => rs.map((x, j) => (j === i ? { ...x, err: String(e) } : x)));
        }
        setWall(Date.now() - start);
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    setWall(Date.now() - start);
    setRunning(false);
  }

  const done = rows.filter((r) => r.res || r.err);
  const cost = rows.reduce((a, r) => a + (r.res?.costUsd ?? 0), 0);
  const eligibleTotal = rows.reduce((a, r) => a + (r.res?.trials.filter((t) => t.verdict === "eligible").length ?? 0), 0);
  void t0;

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold">Batch screening</h1>
      <p className="text-stone-600">Runs the same two-stage pipeline for every sample patient against their candidate trials and builds a shortlist. Results are cached server-side, repeat runs are free and fast.</p>
      <div className="flex flex-wrap items-center gap-6">
        <button onClick={go} disabled={running} className="rounded-lg bg-stone-900 px-6 py-3 text-lg font-semibold text-white disabled:opacity-40">{running ? "Running..." : "Screen all patients"}</button>
        {rows.length > 0 && <>
          <span className="text-xl font-bold">${cost.toFixed(4)} total</span>
          <span>{(wall / 1000).toFixed(1)} s</span>
          <span className="text-stone-600">{done.length}/{rows.length} patients - {eligibleTotal} eligible matches</span>
          {rows.some((r) => r.res?.meta?.stub) && <span className="rounded bg-amber-100 px-2 text-amber-800">stub outputs</span>}
        </>}
      </div>
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
          <table className="w-full text-left">
            <thead><tr className="border-b border-stone-300"><th className="p-2">Patient</th><th className="p-2">Shortlist (eligible, best first)</th><th className="p-2">Excluded</th><th className="p-2">Cost</th><th className="p-2">Time</th></tr></thead>
            <tbody>
              {rows.map((r) => {
                const elig = r.res?.trials.filter((t) => t.verdict === "eligible").slice(0, 3) ?? [];
                const excl = r.res?.trials.filter((t) => t.verdict === "excluded").length ?? 0;
                return (
                  <tr key={r.id} className="border-b border-stone-100 align-top">
                    <td className="p-2"><b>{r.id}</b> <span className="text-sm text-stone-500">{r.snippet}...</span></td>
                    <td className="p-2 text-sm">{r.err ? <span className="text-red-700">{r.err}</span> : !r.res ? <span className="text-stone-400">waiting...</span> : elig.length ? elig.map((t) => <div key={t.nctId}><a className="text-blue-700 underline" href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer">{t.nctId}</a> {t.title.slice(0, 70)} <span className="text-stone-500">({t.score.toFixed(2)})</span></div>) : "none"}</td>
                    <td className="p-2">{r.res ? excl : ""}</td>
                    <td className="p-2">{r.res ? `$${r.res.costUsd.toFixed(4)}` : ""}</td>
                    <td className="p-2">{r.res ? `${(r.res.latencyMs / 1000).toFixed(1)} s` : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
