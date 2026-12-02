"use client";
import { useRef, useState } from "react";
import type { MatchTrial } from "./types";
import { shortAnswer } from "./answer";
import { SUGGEST } from "./demo";
import { Spinner, modelShort, usd } from "./ui";

type Citation = { criterion: number; text: string; evidence: string };
type AskResponse = { answer: string; citations: Citation[]; grounded: boolean; costUsd: number; latencyMs: number; model: string; stub: boolean; steps: number; error?: string };
type Exchange = { id: number; question: string; state: "loading" | "done" | "error"; res?: AskResponse; error?: string };

function AskIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M20 12a8 8 0 01-11.6 7.1L4 20l.9-4.4A8 8 0 1120 12z" />
      <path d="M9.6 9.6a2.4 2.4 0 114.1 1.7c-.7.6-1.7 1-1.7 2.2" />
      <circle cx="12" cy="16.3" r=".5" fill="currentColor" />
    </svg>
  );
}

function Answer({ x, onCite, onRetry }: { x: Exchange; onCite: (ev: string | null, pin?: boolean) => void; onRetry: () => void }) {
  const r = x.res;
  const [full, setFull] = useState(false);
  const a = r ? shortAnswer(r.answer) : null;
  return (
    <li className="fade-up flex flex-col gap-2.5">
      <p className="font-semibold text-ink">{x.question}</p>
      {x.state === "loading" && (
        <div className="flex flex-col gap-2.5" aria-busy="true">
          <p className="flex items-center gap-2.5 text-[0.95rem] text-muted"><span className="text-accent"><Spinner size={16} /></span>Nemotron Super is reading this trial&rsquo;s criteria and evidence</p>
          <div className="shimmer h-4 w-11/12 rounded" />
          <div className="shimmer h-4 w-3/5 rounded" />
        </div>
      )}
      {x.state === "error" && (
        <div className="flex items-center justify-between gap-4 rounded-lg bg-viol-soft px-4 py-3 text-viol">
          <p className="font-medium">Could not get an answer: {x.error}</p>
          <button type="button" onClick={onRetry} className="press shrink-0 rounded-lg px-3 py-1 font-semibold hover:bg-viol/10">Try again</button>
        </div>
      )}
      {x.state === "done" && r && (
        <>
          <div>
            <p className={`max-w-[75ch] text-[1.05rem] leading-relaxed ${r.grounded ? "text-ink" : "text-muted"}`}>{a && (full ? a.full : a.short)}</p>
            {a?.truncated && <button type="button" onClick={() => setFull(!full)} className="mt-0.5 text-[0.85rem] font-medium text-accent hover:text-accent-strong">{full ? "Show less" : "Show full answer"}</button>}
          </div>
          {r.citations.length > 0 && (
            <ol className="flex flex-col gap-1.5">
              {r.citations.map((c, i) => {
                const ev = c.evidence?.trim() ?? "";
                const num = <span className="tnum mt-0.5 flex h-5 w-5 items-center justify-center rounded-full bg-accent-soft text-[0.75rem] font-semibold text-accent-strong">{i + 1}</span>;
                return (
                  <li key={i}>
                    {ev ? (
                      <button
                        type="button"
                        onMouseEnter={() => onCite(ev)}
                        onMouseLeave={() => onCite(null)}
                        onFocus={() => onCite(ev)}
                        onBlur={() => onCite(null)}
                        onClick={() => onCite(ev, true)}
                        className="press group grid w-full grid-cols-[1.75rem_1fr] gap-2 rounded-lg px-2 py-2 text-left hover:bg-surface"
                        title="Show this evidence in the patient note"
                      >
                        {num}
                        <span className="min-w-0">
                          <span className="line-clamp-1 text-[0.85rem] text-muted">Criterion: {c.text}</span>
                          <span className="mt-0.5 block text-ink">&ldquo;{ev}&rdquo;</span>
                        </span>
                      </button>
                    ) : (
                      <div className="grid grid-cols-[1.75rem_1fr] gap-2 px-2 py-2">
                        {num}
                        <span className="min-w-0">
                          <span className="line-clamp-2 text-ink">{c.text}</span>
                          <span className="mt-0.5 block text-[0.85rem] text-muted">No quoted sentence: not stated in the note.</span>
                        </span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          <p className="tnum flex flex-wrap items-center gap-x-2 text-[0.8rem] text-muted">
            {r.grounded ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-met"><span className="h-1.5 w-1.5 rounded-full bg-met" />{(() => { const n = r.citations.filter((c) => c.evidence?.trim()).length; return n > 0 ? `Grounded in ${n} quoted sentence${n === 1 ? "" : "s"}` : `Grounded in ${r.citations.length} criteri${r.citations.length === 1 ? "on" : "a"}`; })()}</span>
            ) : (
              <span className="font-medium">No grounded answer, so nothing is guessed</span>
            )}
            <span aria-hidden>·</span>
            <span>{modelShort(r.model).name}</span>
            {r.steps > 0 && <><span aria-hidden>·</span><span>{r.steps} agent step{r.steps === 1 ? "" : "s"}</span></>}
            <span aria-hidden>·</span>
            <span>{usd(r.costUsd)}</span>
            <span aria-hidden>·</span>
            <span>{(r.latencyMs / 1000).toFixed(1)} s</span>
            {r.stub && <><span aria-hidden>·</span><span>canned demo answer</span></>}
          </p>
        </>
      )}
    </li>
  );
}

export default function AskPanel({ t, note, onHover, onPin }: { t: MatchTrial; note: string; onHover: (e: string | null) => void; onPin: (e: string) => void }) {
  const [q, setQ] = useState("");
  const [log, setLog] = useState<Exchange[]>([]);
  const seq = useRef(0);
  const input = useRef<HTMLInputElement>(null);
  const busy = log.some((x) => x.state === "loading");

  async function ask(question: string, replaceId?: number) {
    const text = question.trim();
    if (!text || busy) return;
    const id = replaceId ?? ++seq.current;
    const entry: Exchange = { id, question: text, state: "loading" };
    setLog((l) => (replaceId ? l.map((x) => (x.id === id ? entry : x)) : [...l, entry].slice(-4)));
    setQ("");
    try {
      const r = await fetch("/api/ask", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ nctId: t.nctId, question: text, note, result: { nctId: t.nctId, title: t.title, criteria: t.criteria, ...("agent" in t ? { agent: t.agent } : {}) } }),
      });
      const d = (await r.json().catch(() => ({}))) as AskResponse;
      const next: Exchange = !r.ok || d.error ? { id, question: text, state: "error", error: d.error ?? `request failed (${r.status})` } : { id, question: text, state: "done", res: d };
      setLog((l) => l.map((x) => (x.id === id ? next : x)));
    } catch (e) {
      setLog((l) => l.map((x) => (x.id === id ? { id, question: text, state: "error", error: e instanceof Error ? e.message : String(e) } : x)));
    }
  }

  return (
    <section aria-label={`Ask MatchLab about ${t.nctId}`} className="mx-3 mb-2 rounded-xl bg-canvas px-4 py-4">
      <form
        onSubmit={(e) => { e.preventDefault(); ask(q); }}
        className="flex items-center gap-3 rounded-xl bg-surface py-1.5 pl-4 pr-1.5 shadow-card transition-shadow duration-200 focus-within:ring-2 focus-within:ring-accent/30"
      >
        <span className="text-accent"><AskIcon /></span>
        <label htmlFor={`ask-${t.nctId}`} className="sr-only">Ask MatchLab about this trial</label>
        <input
          ref={input}
          id={`ask-${t.nctId}`}
          name="question"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          maxLength={500}
          autoComplete="off"
          placeholder="Ask MatchLab about this patient and trial"
          className="min-w-0 flex-1 bg-transparent py-1.5 text-[1.02rem] text-ink placeholder:text-muted/80 focus:outline-none"
        />
        <button type="submit" disabled={!q.trim() || busy} className="press inline-flex items-center gap-2 rounded-lg bg-accent px-4 py-2 font-semibold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-ink/[0.07] disabled:text-muted">
          {busy && <Spinner size={14} />}
          Ask
        </button>
      </form>
      {log.length === 0 ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {SUGGEST.map((s) => (
            <button key={s} type="button" onClick={() => ask(s)} className="press rounded-full bg-surface px-3.5 py-1.5 text-[0.9rem] text-body shadow-card hover:text-ink">{s}</button>
          ))}
          <span className="ml-1 text-[0.8rem] text-muted">Answers only from this trial&rsquo;s criteria and the quoted evidence.</span>
        </div>
      ) : (
        <ol aria-live="polite" className="mt-4 flex flex-col gap-5 px-1">
          {log.map((x) => (
            <Answer key={x.id} x={x} onRetry={() => ask(x.question, x.id)} onCite={(ev, pin) => (pin && ev ? onPin(ev) : onHover(ev))} />
          ))}
        </ol>
      )}
    </section>
  );
}
