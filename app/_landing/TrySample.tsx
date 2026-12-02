"use client";
/**
 * "Try it with a sample record": the real agent, inline on the landing.
 * Click a sample card or drop a PDF/photo, and the same AgentChat as /agent mounts right below and runs it live
 * (Nemotron 3.5 Super VL reads the document, then the Nemotron screening), with no navigation and no reload.
 * The stage has a fixed reserved height, so nothing below it moves while the agent loads or works.
 */
import dynamic from "next/dynamic";
import Link from "next/link";
import { useEffect, useRef, useState, type DragEvent } from "react";
import { ACCEPT } from "@/app/components/docImage";
import { STORAGE_KEY } from "@/app/components/agent-chat/tokens";

const AgentChat = dynamic(() => import("@/app/components/agent-chat/AgentChat"), {
  ssr: false,
  loading: () => <StageNote title="Starting the agent" body="Loading MatchLab..." busy />,
});

type Sample = { id: string; title: string; kind: string; lang: string; file: string; thumb: string };
const SAMPLES: Sample[] = [
  { id: "en", title: "Discharge letter", kind: "Gastric cancer, labs, medication", lang: "English", file: "/demo-docs/pdf/discharge-letter-en.pdf", thumb: "/demo-docs/pdf/thumbs/discharge-letter-en.png" },
  { id: "lab", title: "Lab and pathology report", kind: "Dermatomyositis, antibodies, biopsy", lang: "English", file: "/demo-docs/pdf/lab-pathology-report.pdf", thumb: "/demo-docs/pdf/thumbs/lab-pathology-report.png" },
  { id: "de", title: "Arztbrief", kind: "Pleural mesothelioma, labs", lang: "German", file: "/demo-docs/pdf/arztbrief-de.pdf", thumb: "/demo-docs/pdf/thumbs/arztbrief-de.png" },
];
const SAMPLE_TYPE = "application/x-matchlab-sample";
const fileName = (url: string) => url.split("/").pop() ?? "document.pdf";

function StageNote({ title, body, busy, action }: { title: string; body: string; busy?: boolean; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="ml-try-note" role="status" aria-busy={busy || undefined}>
      {busy && <span className="ml-try-spin" aria-hidden />}
      <b>{title}</b>
      <span>{body}</span>
      {action && <button type="button" className="ml-btn ml-btn-ghost" onClick={action.onClick}>{action.label}</button>}
    </div>
  );
}

export default function TrySample() {
  // The run: a File handed to a fresh AgentChat. `run` bumps to remount it (Run again / a new document).
  const [file, setFile] = useState<File | null>(null);
  const [run, setRun] = useState(0);
  const [loading, setLoading] = useState<string | null>(null);
  const [err, setErr] = useState<{ msg: string; retry: () => void } | null>(null);
  const [over, setOver] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);

  function start(f: File) {
    setErr(null);
    // A fresh run: without this, the embedded agent would first restore the last /agent session from this tab.
    try { sessionStorage.removeItem(STORAGE_KEY); } catch { /* storage blocked */ }
    setFile(f);
    setRun((n) => n + 1);
    stage.current?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
  }

  async function startSample(s: Sample) {
    setErr(null); setLoading(s.title);
    try {
      const r = await fetch(s.file);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const blob = await r.blob();
      start(new File([blob], fileName(s.file), { type: "application/pdf" }));
    } catch {
      setErr({ msg: `The sample "${s.title}" could not be loaded.`, retry: () => void startSample(s) });
    } finally { setLoading(null); }
  }

  // Hand the file to the mounted AgentChat through its own upload input: the exact /agent path (read, then screen).
  useEffect(() => {
    if (!file) return;
    let tries = 0;
    const id = setInterval(() => {
      const input = stage.current?.querySelector<HTMLInputElement>("#ac-document");
      if (input) {
        clearInterval(id);
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (++tries > 100) {
        clearInterval(id);
        setErr({ msg: "The agent did not start.", retry: () => start(file) });
      }
    }, 100);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per run
  }, [run]);

  function onDragStart(e: DragEvent, s: Sample) {
    const abs = new URL(s.file, window.location.href).href;
    e.dataTransfer.effectAllowed = "copy";
    e.dataTransfer.setData(SAMPLE_TYPE, s.id);
    e.dataTransfer.setData("text/uri-list", abs);
    // Chrome: dragging the card to the desktop saves the PDF.
    e.dataTransfer.setData("DownloadURL", `application/pdf:${fileName(s.file)}:${abs}`);
  }

  function onDrop(e: DragEvent) {
    e.preventDefault(); setOver(false);
    const f = e.dataTransfer.files?.[0];
    if (f) return start(f);
    const s = SAMPLES.find((x) => x.id === e.dataTransfer.getData(SAMPLE_TYPE));
    if (s) void startSample(s);
  }

  const dropProps = {
    onDragOver: (e: DragEvent) => { e.preventDefault(); e.dataTransfer.dropEffect = "copy"; setOver(true); },
    onDragLeave: () => setOver(false),
    onDrop,
  };

  return (
    <section id="try" className="ml-section ml-try" data-theme-section="light">
      <div className="ml-container">
        <h2 className="ml-h2" data-reveal>Try it with a sample record.</h2>
        <p className="ml-try-lead" data-reveal>Pick a fictional patient record or drop your own PDF or photo. The agent runs right here, live: Nemotron 3.5 Super VL reads the document, removes personal data and screens it against open trials.</p>

        <div className="ml-try-row">
          {SAMPLES.map((s) => (
            <div key={s.id} className="ml-try-card" draggable onDragStart={(e) => onDragStart(e, s)}>
              <button type="button" className="ml-try-open" onClick={() => void startSample(s)} disabled={!!loading} aria-label={`Run the agent on the sample ${s.title}`}>
                <span className="ml-try-thumb">
                  {/* eslint-disable-next-line @next/next/no-img-element -- small static preview */}
                  <img src={s.thumb} alt="" width={720} height={446} loading="lazy" draggable={false} />
                  <span className="ml-try-tag">Fictional patient</span>
                </span>
                <span className="ml-try-meta">
                  <b>{s.title}</b>
                  <span>{s.kind} · {s.lang}</span>
                  <span className="ml-try-go">{loading === s.title ? "Loading..." : "Run the agent"}</span>
                </span>
              </button>
              <a className="ml-try-dl" href={s.file} download>Download PDF</a>
            </div>
          ))}
          <div className={`ml-try-drop${over ? " is-over" : ""}`} {...dropProps}>
            <input ref={picker} type="file" accept={ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) start(f); }} />
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5M5 14v4a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-4" /></svg>
            <b>Drop a PDF or photo here</b>
            <span>or drag a sample card in</span>
            <button type="button" className="ml-btn ml-btn-ghost" onClick={() => picker.current?.click()}>Choose a file</button>
            <small>Synthetic or de-identified data only.</small>
          </div>
        </div>

        <div className="ml-try-bar">
          <span>{file ? <>Running on <b>{file.name}</b></> : "The agent appears here."}</span>
          <span className="ml-try-actions">
            {file && <button type="button" className="ml-link" onClick={() => start(file)}>Run again</button>}
            <Link className="ml-link" href="/agent">Open full agent</Link>
          </span>
        </div>
        <div ref={stage} className={`ml-try-stage${over ? " is-over" : ""}`} {...dropProps}>
          {err ? (
            <StageNote title="Something went wrong" body={`${err.msg} Please try again.`} action={{ label: "Retry", onClick: err.retry }} />
          ) : file ? (
            <AgentChat key={run} />
          ) : loading ? (
            <StageNote title="Opening the sample" body={loading} busy />
          ) : (
            <StageNote title="Pick a sample record or drop a document" body="MatchLab reads it with Nemotron 3.5 Super VL, removes personal data, then checks every criterion of the matching trials, live." />
          )}
        </div>
      </div>
    </section>
  );
}
