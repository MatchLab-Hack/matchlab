"use client";
import { useEffect, useRef, useState } from "react";
import { ACCEPT, prepareDocument, type PreparedDoc } from "@/app/components/docImage";
import type { MatchResponse, MatchTrial } from "@/app/components/types";
import { Card, ModelBadge, Spinner, StatusChip, StatusIcon, VerdictPill, usd } from "@/app/components/ui";
import { CriterionDots } from "@/app/components/patient-dots/PatientDots";
import brustkrebs from "./demo/arztbrief-brustkrebs.jpg";
import diabetes from "./demo/arztbrief-diabetes.jpg";

// Synthetic letters: fictional patients and fictional clinics, made for this demo.
const DEMOS = [
  { src: brustkrebs.src, name: "arztbrief-brustkrebs.jpg", label: "Breast cancer letter" },
  { src: diabetes.src, name: "arztbrief-diabetes.jpg", label: "Diabetes letter" },
];

/** What the crew's Super VL document intake returns, normalized for this page. */
type Reading = { note: string; facts: [string, string][]; unreadable: string[]; costUsd: number; latencyMs: number; model: string };

type IntakeResponse = {
  error?: string;
  note?: string;
  summary?: { age: number | null; sex: string; diagnoses: string[]; stage_biomarkers: string[]; medications: string[]; labs: { name: string; value: string; unit: string }[]; ecog: string | null; prior_treatments: string[] };
  unreadable?: { page: number; text: string; reason: string }[];
  costUsd?: number;
  latencyMs?: number;
  model?: string;
};

type DocumentResponse = {
  error?: string;
  summary?: string;
  extracted?: { age?: number | string | null; sex?: string | null; diagnoses?: string[]; labs?: { name: string; value: string | number; unit?: string }[]; medications?: string[] };
  unreadable_parts?: string[];
  costUsd?: number;
  latencyMs?: number;
  model?: string;
};

const join = (xs?: string[]) => (xs?.length ? xs.join("; ") : "");

// Translation of the transcribed text: Nemotron Super honours /no_think, so long parts fit the route's 2048-token budget.
const TRANSLATE_MODEL = "nvidia/nemotron-3-super-120b-a12b";
const GERMAN = /\b(und|der|die|das|mit|seit|bei|Patientin|Patient|Diagnosen?|Befund|links|rechts)\b/g;
const looksGerman = (s: string) => (s.match(GERMAN)?.length ?? 0) >= 4;

async function translate(text: string): Promise<{ text: string; costUsd: number; latencyMs: number }> {
  const prompt = `/no_think
Translate this part of a pseudonymized German clinical note into English for a clinical trial study nurse.
Keep every clinical fact, number and unit; write decimals with a point; keep the line structure and placeholders such as [NAME] or [DATE] unchanged; leave out greeting and closing lines; add nothing.
Reply with the English text only.

${text}`;
  let costUsd = 0, latencyMs = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: prompt, model: TRANSLATE_MODEL }) });
    const d = (await res.json().catch(() => ({}))) as { output?: string; costUsd?: number; latencyMs?: number; error?: string };
    if (!res.ok || typeof d.output !== "string") throw new Error(d.error ?? `translation failed (${res.status})`);
    costUsd += d.costUsd ?? 0;
    latencyMs += d.latencyMs ?? 0;
    if (d.output.trim()) return { text: d.output.trim(), costUsd, latencyMs };
  }
  // Still empty (token budget spent on reasoning): keep the German part rather than drop facts.
  return { text, costUsd, latencyMs };
}

/** Lines grouped into parts of about `max` characters, so each translation stays far below the route's 2048-token budget. */
function chunks(s: string, max = 400): string[] {
  const out: string[] = [];
  for (const line of s.split("\n")) {
    if (out.length && out[out.length - 1].length + line.length < max) out[out.length - 1] += "\n" + line;
    else out.push(line);
  }
  return out.filter((c) => c.trim());
}

/** The intake transcribes verbatim, so a German letter comes back German: parallel text-only Nemotron calls (crew route /api/run) turn it into English. */
async function toEnglish(r: Reading): Promise<Reading> {
  if (!looksGerman(r.note + " " + r.facts.map(([, v]) => v).join(" "))) return r;
  const factBlock = r.facts.map(([, v], i) => `${i + 1}. ${v}`).join("\n");
  const [facts, ...parts] = await Promise.all([factBlock ? translate(factBlock) : Promise.resolve({ text: "", costUsd: 0, latencyMs: 0 }), ...chunks(r.note).map((c) => translate(c))]);
  const values = new Map(facts.text.split("\n").map((l) => l.match(/^\s*(\d+)\.\s*(.+)$/)).filter((m): m is RegExpMatchArray => !!m).map((m) => [Number(m[1]) - 1, m[2].trim()]));
  return {
    ...r,
    note: parts.map((p) => p.text).join("\n"),
    facts: r.facts.map(([k, v], i) => [k, values.get(i) ?? v]),
    costUsd: r.costUsd + facts.costUsd + parts.reduce((a, p) => a + p.costUsd, 0),
    latencyMs: r.latencyMs + Math.max(facts.latencyMs, ...parts.map((p) => p.latencyMs)),
  };
}

/** Calls the crew's Super VL intake (POST /api/intake); falls back to POST /api/document if that is the one deployed. No reader of our own. */
async function readLetter(doc: PreparedDoc): Promise<Reading> {
  const r = await fetch("/api/intake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ images: [doc.dataUrl] }) });
  if (r.status !== 404) {
    const d = (await r.json().catch(() => ({}))) as IntakeResponse;
    if (!r.ok || d.error || typeof d.note !== "string") throw new Error(d.error ?? `request failed (${r.status})`);
    const s = d.summary;
    const facts: [string, string][] = s
      ? ([
          ["Patient", [s.age != null ? `${s.age} years` : "", s.sex !== "unknown" ? s.sex : ""].filter(Boolean).join(", ")],
          ["Diagnoses", join(s.diagnoses)],
          ["Stage, markers", join(s.stage_biomarkers)],
          ["Labs", join(s.labs.map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ""}`))],
          ["Medication", join(s.medications)],
          ["Prior treatment", join(s.prior_treatments)],
          ["ECOG", s.ecog ?? ""],
        ] as [string, string][]).filter(([, v]) => v)
      : [];
    return { note: d.note, facts, unreadable: (d.unreadable ?? []).map((u) => `${u.text} (${u.reason})`), costUsd: d.costUsd ?? 0, latencyMs: d.latencyMs ?? 0, model: d.model ?? "nvidia/Nemotron-3.5-Super-VL" };
  }
  const r2 = await fetch("/api/document", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: doc.dataUrl, filename: doc.name }) });
  if (r2.status === 404) throw new Error("the document reading service is not deployed yet.");
  const d = (await r2.json().catch(() => ({}))) as DocumentResponse;
  if (!r2.ok || d.error || typeof d.summary !== "string") throw new Error(d.error ?? `request failed (${r2.status})`);
  const x = d.extracted ?? {};
  const facts = ([
    ["Patient", [x.age != null && x.age !== "" ? `${x.age} years` : "", x.sex ?? ""].filter(Boolean).join(", ")],
    ["Diagnoses", join(x.diagnoses)],
    ["Labs", join(x.labs?.map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ""}`))],
    ["Medication", join(x.medications)],
  ] as [string, string][]).filter(([, v]) => v);
  return { note: d.summary, facts, unreadable: d.unreadable_parts ?? [], costUsd: d.costUsd ?? 0, latencyMs: d.latencyMs ?? 0, model: d.model ?? "nvidia/Nemotron-3.5-Super-VL" };
}

type Step =
  | { s: "idle" }
  | { s: "reading"; doc: PreparedDoc; t0: number }
  | { s: "read"; doc: PreparedDoc; reading: Reading }
  | { s: "matching"; doc: PreparedDoc; reading: Reading; t0: number }
  | { s: "matched"; doc: PreparedDoc; reading: Reading; res: MatchResponse }
  | { s: "error"; doc?: PreparedDoc; reading?: Reading; msg: string };

function TrialCard({ t, i }: { t: MatchTrial; i: number }) {
  const n = (k: "met" | "violated" | "unclear") => t.criteria.filter((c) => c.status === k).length;
  const notMet = t.criteria.filter((c) => c.status !== "met");
  return (
    <Card className="fade-up px-6 py-5" style={{ animationDelay: `${i * 60}ms` }}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1">
          <p className="text-[0.9rem] text-muted"><a className="font-semibold text-accent hover:underline" href={`https://clinicaltrials.gov/study/${t.nctId}`} target="_blank" rel="noreferrer">{t.nctId}</a> · score <span className="tnum">{t.score.toFixed(2)}</span></p>
          <h3 className="mt-0.5 line-clamp-2 text-[1.15rem] font-semibold">{t.title}</h3>
        </div>
        <VerdictPill verdict={t.verdict} />
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <CriterionDots criteria={t.criteria} />
        <span className="flex gap-1.5"><StatusChip status="met" count={n("met")} /><StatusChip status="violated" count={n("violated")} /><StatusChip status="unclear" count={n("unclear")} /></span>
      </div>
      {notMet.length > 0 && (
        <ul className="mt-4 flex flex-col gap-2.5 border-t border-line pt-3">
          {notMet.slice(0, 4).map((c, j) => (
            <li key={j} className="flex gap-2.5 text-[0.95rem]">
              <span className={`mt-0.5 shrink-0 ${c.status === "violated" ? "text-viol" : "text-unc"}`}><StatusIcon status={c.status} size={17} /></span>
              <div className="min-w-0">
                <p className="text-ink">{c.text}</p>
                {c.evidence && <p className="mt-0.5 text-muted">&ldquo;{c.evidence}&rdquo;</p>}
                {c.status === "unclear" && c.question && <p className="mt-0.5 font-medium text-unc">Ask: {c.question}</p>}
              </div>
            </li>
          ))}
          {notMet.length > 4 && <li className="text-[0.9rem] text-muted">+{notMet.length - 4} more not met or unclear</li>}
        </ul>
      )}
    </Card>
  );
}

export default function GermanLetter() {
  const [st, setSt] = useState<Step>({ s: "idle" });
  const [note, setNote] = useState("");
  const [now, setNow] = useState(0);
  const run = useRef(0);
  const file = useRef<HTMLInputElement>(null);

  const timing = st.s === "reading" || st.s === "matching";
  useEffect(() => {
    if (!timing) return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [timing]);

  async function take(blob: Blob, name: string) {
    const id = ++run.current;
    try {
      const doc = await prepareDocument(blob, name);
      if (id !== run.current) return;
      setNow(Date.now());
      setSt({ s: "reading", doc, t0: Date.now() });
      const reading = await toEnglish(await readLetter(doc));
      if (id !== run.current) return;
      setNote(reading.note);
      setSt({ s: "read", doc, reading });
    } catch (e) {
      if (id === run.current) setSt((p) => ({ s: "error", doc: "doc" in p ? p.doc : undefined, msg: e instanceof Error ? e.message : String(e) }));
    }
  }

  async function demo(d: (typeof DEMOS)[number]) {
    try {
      take(await (await fetch(d.src)).blob(), d.name);
    } catch (e) {
      setSt({ s: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  }

  async function screen() {
    if (st.s !== "read" && st.s !== "matched" && !(st.s === "error" && st.reading)) return;
    const { doc, reading } = st as { doc: PreparedDoc; reading: Reading };
    const id = ++run.current;
    setNow(Date.now());
    setSt({ s: "matching", doc, reading, t0: Date.now() });
    try {
      const r = await fetch("/api/match", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: note }) });
      const d = (await r.json().catch(() => ({}))) as MatchResponse;
      if (!r.ok || d.error) throw new Error(d.error ?? `request failed (${r.status})`);
      if (id === run.current) setSt({ s: "matched", doc, reading, res: d });
    } catch (e) {
      if (id === run.current) setSt({ s: "error", doc, reading, msg: e instanceof Error ? e.message : String(e) });
    }
  }

  function reset() {
    run.current++;
    setSt({ s: "idle" });
    setNote("");
    if (file.current) file.current.value = "";
  }

  const doc = "doc" in st ? st.doc : undefined;
  const reading = "reading" in st && typeof st.reading === "object" ? st.reading : undefined;
  const res = st.s === "matched" ? st.res : undefined;
  const ranked = res ? [...res.trials].sort((a, b) => (a.verdict === "eligible" ? 0 : 1) - (b.verdict === "eligible" ? 0 : 1) || b.score - a.score) : [];

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="text-[2.6rem] font-bold leading-tight">Screen from a German doctor&rsquo;s letter.</h1>
          <p className="mt-2 max-w-[60rem] text-[1.25rem] text-muted">Upload a photo of an Arztbrief. NVIDIA Nemotron 3.5 Super VL reads it into a pseudonymized English summary, then the normal screening runs.</p>
        </div>
        {st.s !== "idle" && <button type="button" onClick={reset} className="press rounded-xl px-5 py-2.5 font-semibold text-muted hover:bg-ink/[0.04] hover:text-ink">Start over</button>}
      </div>

      <input ref={file} type="file" accept={ACCEPT} aria-label="Upload a doctor's letter" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f, f.name); }} />

      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="flex min-h-[36rem] flex-col overflow-hidden">
          <div className="flex items-center justify-between border-b border-line px-6 py-4">
            <h2 className="text-xl font-semibold">Letter <span className="font-normal text-muted">(German)</span></h2>
            {doc && <span className="truncate pl-4 text-[0.9rem] text-muted">{doc.name}</span>}
          </div>
          {doc ? (
            <div className="relative flex-1 overflow-auto bg-canvas p-4 pane">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={doc.dataUrl} alt={`Uploaded letter: ${doc.name}`} className={`mx-auto w-full max-w-[44rem] rounded-lg shadow-card transition-opacity duration-300 ${st.s === "reading" ? "opacity-85" : ""}`} />
              {st.s === "reading" && <span className="scan pointer-events-none absolute inset-x-4 h-10 bg-gradient-to-b from-transparent via-accent/20 to-transparent" aria-hidden />}
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-4 p-6">
              <button
                type="button"
                onClick={() => file.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files?.[0]; if (f) take(f, f.name); }}
                className="press flex flex-1 flex-col items-center justify-center gap-2 rounded-xl bg-canvas px-6 py-10 text-center hover:bg-accent-soft"
              >
                <span className="text-[1.15rem] font-semibold text-ink">Upload a photo or scan of an Arztbrief</span>
                <span className="text-muted">PNG, JPG, WebP or PDF. Drop it here or click to choose.</span>
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-muted">Try a synthetic letter:</span>
                {DEMOS.map((d) => (
                  <button key={d.name} type="button" onClick={() => demo(d)} className="press rounded-full bg-ink/[0.04] px-3.5 py-1.5 font-medium text-body hover:bg-ink/[0.07] hover:text-ink">{d.label}</button>
                ))}
              </div>
            </div>
          )}
        </Card>

        <Card className="flex min-h-[36rem] flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line px-6 py-4">
            <h2 className="text-xl font-semibold">English summary</h2>
            <ModelBadge id="nvidia/Nemotron-3.5-Super-VL" withRole={false} />
          </div>
          <div className="flex flex-1 flex-col gap-4 px-6 py-5">
            {st.s === "idle" && <p className="text-muted">The summary appears here once the letter is read. Names, dates of birth and addresses are left out.</p>}
            {st.s === "reading" && (
              <div aria-busy="true" className="flex flex-col gap-3">
                <p className="tnum flex items-center gap-2 text-muted"><span className="text-accent"><Spinner size={16} /></span>Reading the letter · {((now - st.t0) / 1000).toFixed(1)} s</p>
                <div className="shimmer h-4 w-11/12 rounded" /><div className="shimmer h-4 w-9/12 rounded" /><div className="shimmer h-4 w-10/12 rounded" />
              </div>
            )}
            {reading && (
              <>
                <p className="tnum text-[0.9rem] text-muted">Read in {(reading.latencyMs / 1000).toFixed(1)} s · {usd(reading.costUsd)}</p>
                {reading.facts.length > 0 && (
                  <dl className="grid grid-cols-[9rem_1fr] gap-x-4 gap-y-2 text-[0.95rem]">
                    {reading.facts.map(([k, v]) => (
                      <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className="text-ink">{v}</dd></div>
                    ))}
                  </dl>
                )}
                {reading.unreadable.length > 0 && <p className="rounded-lg bg-unc-soft px-3.5 py-2 text-[0.9rem] text-unc"><span className="font-semibold">Could not read:</span> {reading.unreadable.join("; ")}</p>}
                <label className="flex flex-1 flex-col gap-1.5">
                  <span className="text-[0.9rem] font-semibold text-muted">Patient summary used for screening (check and edit)</span>
                  <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={8} className="pane min-h-[10rem] flex-1 resize-y rounded-xl border border-line bg-canvas px-4 py-3 text-[0.95rem] leading-relaxed text-ink" />
                </label>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-[0.85rem] text-muted">Personal data is removed again before every model call.</span>
                  <button type="button" onClick={screen} disabled={st.s === "matching" || note.trim().length < 20} className="press flex items-center gap-2.5 rounded-xl bg-accent px-7 py-3 text-[1.1rem] font-semibold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-slate-300">
                    {st.s === "matching" && <Spinner size={18} />}{st.s === "matching" ? `Screening · ${((now - st.t0) / 1000).toFixed(0)} s` : res ? "Screen again" : "Screen trials"}
                  </button>
                </div>
              </>
            )}
            {st.s === "error" && <p role="alert" className="rounded-lg bg-viol-soft px-4 py-2.5 font-medium text-viol">{reading ? "Screening failed" : "Could not read the letter"}: {st.msg}</p>}
          </div>
        </Card>
      </div>

      {res && reading && (
        <section className="flex flex-col gap-4">
          <div className="flex flex-wrap items-baseline justify-between gap-4">
            <h2 className="text-[1.6rem] font-semibold">Matched trials</h2>
            <p className="tnum text-muted">
              {res.trials.filter((t) => t.verdict === "eligible").length} likely eligible of {res.trials.length} checked · total {usd(reading.costUsd + res.costUsd)} · {((reading.latencyMs + res.latencyMs) / 1000).toFixed(1)} s incl. reading the letter
            </p>
          </div>
          {ranked.length ? (
            <div className="grid gap-4 xl:grid-cols-2">{ranked.map((t, i) => <TrialCard key={t.nctId} t={t} i={i} />)}</div>
          ) : (
            <Card className="px-6 py-8 text-center text-muted">No candidate trials found for this summary.</Card>
          )}
        </section>
      )}
    </div>
  );
}
