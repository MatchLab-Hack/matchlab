"use client";
import { useEffect, useRef, useState } from "react";
import { ACCEPT, prepareDocument, type PreparedDoc } from "./docImage";
import { Card, Spinner, usd } from "./ui";

/** Response of POST /api/document (Nemotron 3.5 Super VL reads the page). */
export type DocResult = {
  summary: string;
  extracted: {
    age?: number | string | null;
    sex?: string | null;
    diagnoses?: string[];
    labs?: { name: string; value: string | number; unit?: string }[];
    medications?: string[];
    key_findings?: string[];
  };
  confidence?: number | string;
  unreadable_parts?: string[];
  costUsd: number;
  latencyMs: number;
  model: string;
  stub?: boolean;
};

type DemoDoc = { file: string; label: string };

// Demo documents live in public/demo-docs/ (made on branch fm/hh-vl-intake); only the ones that exist are offered.
const DEMO_DOCS: DemoDoc[] = [
  { file: "/demo-docs/doctor-letter.png", label: "Doctor's letter" },
  { file: "/demo-docs/lab-report.png", label: "Lab report" },
  { file: "/demo-docs/medication-plan.png", label: "Medication plan" },
];

type State =
  | { s: "idle" }
  | { s: "preparing"; name: string }
  | { s: "reading"; doc: PreparedDoc; t0: number }
  | { s: "done"; doc: PreparedDoc; res: DocResult }
  | { s: "error"; doc?: PreparedDoc; msg: string; retry?: () => void };

function DocIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8z" />
      <path d="M14 3v5h5M9 13h6M9 17h4" />
    </svg>
  );
}

function pct(c: number | string | undefined) {
  if (c === undefined || c === null || c === "") return null;
  if (typeof c === "number") return `${Math.round((c <= 1 ? c * 100 : c))}%`;
  return String(c);
}

/** Dev-only stand-in until /api/document is deployed; production shows an error instead of invented data. */
function devStub(doc: PreparedDoc): DocResult {
  return {
    summary: `[Stub, document backend not deployed] Text extracted from ${doc.name} will appear here as a pseudonymized English patient summary.`,
    extracted: { age: null, sex: null, diagnoses: ["(stub) diagnosis"], labs: [{ name: "(stub) lab", value: "-", unit: "" }], medications: ["(stub) medication"], key_findings: [] },
    confidence: undefined,
    unreadable_parts: [],
    costUsd: 0,
    latencyMs: 0,
    model: "stub",
    stub: true,
  };
}

function Facts({ x }: { x: DocResult["extracted"] }) {
  const who = [x.age !== null && x.age !== undefined && x.age !== "" ? `${x.age} years` : null, x.sex || null].filter(Boolean).join(", ");
  const rows: [string, React.ReactNode][] = [];
  if (who) rows.push(["Patient", who]);
  if (x.diagnoses?.length) rows.push(["Diagnoses", x.diagnoses.join("; ")]);
  if (x.labs?.length) rows.push(["Labs", x.labs.map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ""}`).join("; ")]);
  if (x.medications?.length) rows.push(["Medication", x.medications.join("; ")]);
  if (!rows.length && x.key_findings?.length) rows.push(["Findings", x.key_findings.join("; ")]);
  if (!rows.length) return null;
  return (
    <dl className="grid grid-cols-[5.5rem_1fr] gap-x-3 gap-y-1.5 text-[0.9rem]">
      {rows.map(([k, v]) => (
        <div key={k} className="contents">
          <dt className="text-muted">{k}</dt>
          <dd className="line-clamp-2 text-ink">{v}</dd>
        </div>
      ))}
    </dl>
  );
}

export default function DocumentIntake({ onSummary, onClear }: { onSummary: (summary: string, source: string) => void; onClear: () => void }) {
  const [st, setSt] = useState<State>({ s: "idle" });
  const [demos, setDemos] = useState<DemoDoc[]>([]);
  const [drag, setDrag] = useState(false);
  const [now, setNow] = useState(0);
  const fileInput = useRef<HTMLInputElement>(null);
  const run = useRef(0);

  // Only offer demo documents that actually exist.
  useEffect(() => {
    let live = true;
    (async () => {
      const list = DEMO_DOCS;
      const ok = await Promise.all(list.map((d) => fetch(d.file, { method: "HEAD" }).then((r) => r.ok).catch(() => false)));
      if (live) setDemos(list.filter((_, i) => ok[i]).slice(0, 3));
    })();
    return () => { live = false; };
  }, []);

  useEffect(() => {
    if (st.s !== "reading") return;
    const id = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(id);
  }, [st.s]);

  async function read(doc: PreparedDoc, id: number) {
    setSt({ s: "reading", doc, t0: Date.now() });
    setNow(Date.now());
    try {
      const r = await fetch("/api/document", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: doc.dataUrl, filename: doc.name }) });
      let res: DocResult;
      if (r.status === 404 && process.env.NODE_ENV === "development") res = devStub(doc);
      else {
        const d = (await r.json().catch(() => ({}))) as DocResult & { error?: string };
        if (r.status === 404) throw new Error("the reading service is not deployed yet. Paste the summary instead.");
        if (!r.ok || d.error || typeof d.summary !== "string") throw new Error(d.error ?? `request failed (${r.status})`);
        res = d;
      }
      if (id !== run.current) return;
      setSt({ s: "done", doc, res });
      onSummary(res.summary, doc.name);
    } catch (e) {
      if (id !== run.current) return;
      setSt({ s: "error", doc, msg: e instanceof Error ? e.message : String(e), retry: () => read(doc, id) });
    }
  }

  async function take(file: Blob, name: string, id = ++run.current) {
    setSt({ s: "preparing", name });
    try {
      const doc = await prepareDocument(file, name);
      if (id !== run.current) return;
      await read(doc, id);
    } catch (e) {
      if (id !== run.current) return;
      setSt({ s: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  }

  async function takeDemo(d: DemoDoc) {
    const id = ++run.current;
    setSt({ s: "preparing", name: d.label });
    try {
      const b = await (await fetch(d.file)).blob();
      if (id !== run.current) return;
      await take(b, d.file.split("/").pop() ?? d.label, id);
    } catch (e) {
      if (id === run.current) setSt({ s: "error", msg: e instanceof Error ? e.message : String(e) });
    }
  }

  function clear() {
    run.current++;
    setSt({ s: "idle" });
    if (fileInput.current) fileInput.current.value = "";
    onClear();
  }

  const doc = "doc" in st ? st.doc : undefined;
  const busy = st.s === "preparing" || st.s === "reading";

  return (
    <Card
      className={`flex h-full flex-col transition-shadow duration-200 ${drag ? "shadow-raised ring-2 ring-accent/40" : ""}`}
      onDragOver={(e: React.DragEvent) => { e.preventDefault(); if (!busy) setDrag(true); }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e: React.DragEvent) => { e.preventDefault(); setDrag(false); const f = e.dataTransfer.files?.[0]; if (f && !busy) take(f, f.name); }}
    >
      <input ref={fileInput} type="file" accept={ACCEPT} name="document" aria-label="Upload a document" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) take(f, f.name); }} />

      {st.s === "idle" || (st.s === "error" && !doc) ? (
        <div className="flex flex-1 flex-col p-4">
          <button type="button" onClick={() => fileInput.current?.click()} className="press group flex flex-1 flex-col items-center justify-center gap-2 rounded-xl bg-canvas px-5 py-4 text-center hover:bg-accent-soft">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-accent shadow-card"><DocIcon /></span>
            <span className="text-balance font-semibold text-ink">Upload a doctor&rsquo;s letter, lab report or medication plan</span>
            <span className="text-[0.85rem] leading-snug text-muted">Photo, scan or PDF page. Drop it here or click to choose.</span>
          </button>
          {st.s === "error" && <p role="alert" className="mt-3 rounded-lg bg-viol-soft px-3.5 py-2 text-[0.9rem] font-medium text-viol">{st.msg}</p>}
          {demos.length > 0 && (
            <div className="mt-3 flex flex-wrap items-center gap-1.5 px-1">
              <span className="text-[0.85rem] text-muted">Try:</span>
              {demos.map((d) => (
                <button key={d.file} type="button" onClick={() => takeDemo(d)} className="press rounded-full bg-ink/[0.04] px-2.5 py-1 text-[0.85rem] font-medium text-body hover:bg-ink/[0.07] hover:text-ink">{d.label}</button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="fade-up flex flex-1 flex-col gap-4 px-6 pb-5 pt-5">
          <div className="flex items-start gap-4">
            <div className="relative h-[7.5rem] w-24 shrink-0 overflow-hidden rounded-lg bg-canvas shadow-card">
              {doc ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={doc.dataUrl} alt={`Uploaded document: ${doc.name}`} className={`h-full w-full object-cover object-top transition-[filter,opacity] duration-300 ${st.s === "reading" ? "opacity-80 blur-[1px]" : ""}`} />
              ) : (
                <div className="shimmer h-full w-full" />
              )}
              {st.s === "reading" && <span className="scan absolute inset-x-0 h-8 bg-gradient-to-b from-transparent via-accent/25 to-transparent" aria-hidden />}
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold text-ink" title={doc?.name ?? (st.s === "preparing" ? st.name : "")}>{doc?.name ?? (st.s === "preparing" ? st.name : "")}</p>
              {doc?.kind === "pdf" && <p className="text-[0.8rem] text-muted">Page 1{doc.pages && doc.pages > 1 ? ` of ${doc.pages}` : ""}</p>}
              {st.s !== "error" && (
                <p className="mt-2 inline-flex items-center gap-2 rounded-full bg-ink/[0.04] px-3 py-1 text-[0.85rem] font-medium text-ink">
                  <span className={`h-2 w-2 rounded-full ${st.s === "done" && st.res.stub ? "bg-muted/60" : "bg-nv"}`} />
                  {st.s === "done" ? (st.res.stub ? "Stub, not read by a model" : "Read by Nemotron 3.5 Super VL") : "Nemotron 3.5 Super VL"}
                </p>
              )}
              {st.s === "preparing" && <p className="mt-2 flex items-center gap-2 text-[0.85rem] text-muted"><Spinner size={14} />Preparing the page</p>}
              {st.s === "reading" && <p className="tnum mt-2 flex items-center gap-2 text-[0.85rem] text-muted"><span className="text-accent"><Spinner size={14} /></span>Reading the document · {((now - st.t0) / 1000).toFixed(1)} s</p>}
              {st.s === "done" && (
                <p className="tnum mt-2 text-[0.85rem] text-muted">
                  {usd(st.res.costUsd)} · {(st.res.latencyMs / 1000).toFixed(1)} s{pct(st.res.confidence) && ` · confidence ${pct(st.res.confidence)}`}
                </p>
              )}
            </div>
          </div>

          {(st.s === "preparing" || st.s === "reading") && (
            <div className="flex flex-col gap-2" aria-busy="true">
              <div className="shimmer h-3.5 w-10/12 rounded" />
              <div className="shimmer h-3.5 w-8/12 rounded" />
              <div className="shimmer h-3.5 w-9/12 rounded" />
            </div>
          )}
          {st.s === "done" && <Facts x={st.res.extracted ?? {}} />}
          {st.s === "done" && !!st.res.unreadable_parts?.length && (
            <p className="rounded-lg bg-unc-soft px-3.5 py-2 text-[0.85rem] text-unc"><span className="font-semibold">Could not read:</span> {st.res.unreadable_parts.join("; ")}</p>
          )}
          {st.s === "error" && (
            <div role="alert" className="flex items-center justify-between gap-3 rounded-lg bg-viol-soft px-3.5 py-2 text-[0.9rem] text-viol">
              <span className="font-medium">Could not read the document: {st.msg}</span>
              {st.retry && <button type="button" onClick={st.retry} className="press shrink-0 rounded-md px-2 py-0.5 font-semibold hover:bg-viol/10">Try again</button>}
            </div>
          )}

          <div className="mt-auto flex items-center justify-between gap-3 pt-1">
            <span className="text-[0.8rem] text-muted">{st.s === "done" ? "Summary is in the box: check it, then screen." : "Personal data is removed before screening."}</span>
            <button type="button" onClick={clear} className="press shrink-0 rounded-lg px-3 py-1.5 text-[0.9rem] font-medium text-muted hover:bg-ink/[0.04] hover:text-ink">{busy ? "Cancel" : "Remove"}</button>
          </div>
        </div>
      )}
    </Card>
  );
}
