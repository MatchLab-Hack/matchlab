"use client";
import { useState } from "react";
import { Card, Spinner, usd } from "./ui";

type Span = { field: string; text: string; page: number; bbox: number[]; confidence: "high" | "medium" | "low" };
type Intake = {
  summary: { age: number | null; sex: string; diagnoses: string[]; stage_biomarkers: string[]; medications: string[]; labs: { name: string; value: string; unit: string }[]; ecog: string | null; prior_treatments: string[] };
  note: string;
  source_spans: Span[];
  unreadable: { page: number; text: string; reason: string }[];
  costUsd: number;
  latencyMs: number;
};

const DEMOS = [
  { file: "fax-referral.jpg", label: "Faxed referral letter" },
  { file: "clinic-note-labs.jpg", label: "Scanned clinic note with labs" },
  { file: "phone-photo.jpg", label: "Phone photo of a letter" },
];
const FIELD: Record<string, string> = { age: "Age", sex: "Sex", diagnosis: "Diagnosis", stage_biomarker: "Stage / biomarker", medication: "Medication", lab: "Lab", ecog: "ECOG", prior_treatment: "Prior treatment", other: "Other" };
const BOX: Record<Span["confidence"], string> = { high: "border-accent bg-accent/15", medium: "border-unc bg-unc/15", low: "border-viol bg-viol/20" };
const MAX_PAGES = 5;
// shortcut: pdf.js from a pinned CDN build instead of a new npm dependency; vendor it if the app must run offline.
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";

function canvasUrl(c: HTMLCanvasElement) { return c.toDataURL("image/jpeg", 0.9); }

/** Downscale to at most 2000 px on the long side so a page stays well under the 6 MB request limit. */
async function imageToUrl(blob: Blob) {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
  return canvasUrl(c);
}

async function pdfToUrls(blob: Blob, room: number) {
  const pdfjs = await import(/* webpackIgnore: true */ /* turbopackIgnore: true */ PDFJS);
  pdfjs.GlobalWorkerOptions.workerSrc = PDFJS.replace("pdf.min.mjs", "pdf.worker.min.mjs");
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await blob.arrayBuffer()) }).promise;
  const urls: string[] = [];
  for (let i = 1; i <= Math.min(doc.numPages, room); i++) {
    const page = await doc.getPage(i);
    const vp = page.getViewport({ scale: 2 });
    const c = document.createElement("canvas");
    c.width = vp.width; c.height = vp.height;
    await page.render({ canvasContext: c.getContext("2d")!, viewport: vp }).promise;
    urls.push(canvasUrl(c));
  }
  return urls;
}

export default function ScanIntake({ onConfirm, disabled }: { onConfirm: (note: string) => void; disabled?: boolean }) {
  const [pages, setPages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [res, setRes] = useState<Intake | null>(null);
  const [note, setNote] = useState("");
  const [active, setActive] = useState<number | null>(null);

  async function read(blobs: Blob[]) {
    setErr(null); setRes(null); setActive(null); setBusy(true);
    try {
      const urls: string[] = [];
      for (const b of blobs) {
        if (urls.length >= MAX_PAGES) break;
        if (b.type === "application/pdf") urls.push(...await pdfToUrls(b, MAX_PAGES - urls.length));
        else if (/^image\/(png|jpeg|webp)$/.test(b.type)) urls.push(await imageToUrl(b));
        else throw new Error("Upload PNG, JPEG or PDF files");
      }
      if (!urls.length) throw new Error("No pages found");
      setPages(urls);
      const r = await fetch("/api/intake", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ images: urls }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error ?? "Reading the document failed");
      setRes(d); setNote(d.note);
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(false); }
  }

  async function demo(file: string) {
    const b = await fetch(`/demo/${file}`).then((r) => r.blob());
    read([b]);
  }

  const s = res?.summary;
  const facts: [string, string | null][] = s ? [
    ["Age", s.age === null ? null : `${s.age} years`], ["Sex", s.sex === "unknown" ? null : s.sex], ["ECOG", s.ecog],
    ["Diagnoses", s.diagnoses.join("; ") || null], ["Stage / biomarkers", s.stage_biomarkers.join("; ") || null],
    ["Labs", s.labs.map((l) => `${l.name} ${l.value}${l.unit ? ` ${l.unit}` : ""}`).join("; ") || null],
    ["Medications", s.medications.join("; ") || null], ["Prior treatments", s.prior_treatments.join("; ") || null],
  ] : [];

  return (
    <div>
      <div className="mb-2.5 flex flex-wrap items-baseline justify-between gap-3">
        <h2 className="text-[1rem] font-medium text-ink">Or upload a scanned record</h2>
        <p className="text-[0.9rem] text-muted">Faxes, scans and phone photos, read directly by NVIDIA Nemotron 3.5 Super VL. No OCR step.</p>
      </div>
      <Card className="p-5">
        <div className="flex flex-wrap items-center gap-3">
          <label className={`press inline-flex cursor-pointer items-center rounded-xl border border-line-strong px-5 py-2.5 font-medium text-ink hover:bg-canvas ${busy || disabled ? "pointer-events-none opacity-50" : ""}`}>
            Upload scanned record
            <input type="file" multiple accept="image/png,image/jpeg,image/webp,application/pdf" className="sr-only" disabled={busy || disabled}
              onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ""; if (f.length) read(f); }} />
          </label>
          <span className="text-[0.9rem] text-muted">1 to {MAX_PAGES} pages, PNG, JPEG or PDF. Try:</span>
          {DEMOS.map((d) => (
            <button key={d.file} disabled={busy || disabled} onClick={() => demo(d.file)} className="press rounded-lg px-3 py-1.5 text-[0.9rem] font-medium text-accent hover:bg-accent-soft disabled:opacity-50">{d.label}</button>
          ))}
        </div>

        {busy && <p className="mt-4 flex items-center gap-2 text-muted"><Spinner size={16} /> Nemotron 3.5 Super VL is reading {pages.length || ""} page{pages.length === 1 ? "" : "s"}...</p>}
        {err && <p role="alert" className="mt-4 rounded-lg bg-viol-soft px-4 py-2.5 text-viol">{err}</p>}

        {res && (
          <div className="fade-up mt-5 grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div className="flex flex-col gap-3">
              {pages.map((url, pi) => (
                <div key={pi} className="relative overflow-hidden rounded-lg border border-line">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt={`Uploaded page ${pi + 1}`} className="block w-full" />
                  {res.source_spans.map((sp, i) => sp.page === pi + 1 && sp.bbox.length === 4 && (
                    <div key={i} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
                      className={`absolute rounded-sm border-2 transition-opacity ${BOX[sp.confidence]} ${active === null || active === i ? "opacity-100" : "opacity-25"}`}
                      style={{ left: `${sp.bbox[0] / 10}%`, top: `${sp.bbox[1] / 10}%`, width: `${Math.max(1, sp.bbox[2] - sp.bbox[0]) / 10}%`, height: `${Math.max(1.2, sp.bbox[3] - sp.bbox[1]) / 10}%` }} />
                  ))}
                  <span className="absolute left-2 top-2 rounded bg-ink/70 px-2 py-0.5 text-[0.8rem] text-white">Page {pi + 1}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-col gap-4">
              <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-1.5 text-[0.95rem]">
                {facts.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="font-medium text-muted">{k}</dt>
                    <dd className={v ? "text-ink" : "text-muted/70"}>{v ?? "not stated"}</dd>
                  </div>
                ))}
              </dl>
              <div>
                <h3 className="mb-1.5 text-[0.9rem] font-medium text-muted">Where each fact was read (hover to highlight)</h3>
                <ul className="flex flex-wrap gap-1.5">
                  {res.source_spans.map((sp, i) => (
                    <li key={i} onMouseEnter={() => setActive(i)} onMouseLeave={() => setActive(null)}
                      className={`cursor-default rounded-md border px-2 py-1 text-[0.85rem] ${active === i ? "border-accent bg-accent-soft" : "border-line"} ${sp.confidence === "low" ? "text-viol" : sp.confidence === "medium" ? "text-unc" : "text-body"}`}>
                      <span className="font-medium">{FIELD[sp.field] ?? sp.field}:</span> {sp.text} <span className="text-muted">p{sp.page}{sp.confidence !== "high" ? `, ${sp.confidence} confidence` : ""}</span>
                    </li>
                  ))}
                </ul>
              </div>
              {res.unreadable.length > 0 && (
                <div className="rounded-lg bg-unc-soft px-4 py-2.5 text-[0.9rem] text-unc">
                  <p className="font-medium">Could not read with certainty, please check the original:</p>
                  <ul className="mt-1 list-disc pl-5">{res.unreadable.map((u, i) => <li key={i}>Page {u.page}: {u.text} ({u.reason})</li>)}</ul>
                </div>
              )}
              <div>
                <label htmlFor="scan-note" className="mb-1.5 block text-[0.9rem] font-medium text-muted">Transcribed note (names and IDs removed). Edit if needed, then confirm.</label>
                <textarea id="scan-note" value={note} onChange={(e) => setNote(e.target.value)} rows={6} className="pane block w-full resize-y rounded-xl border border-line bg-canvas px-4 py-3 text-[0.98rem] leading-relaxed text-ink focus:outline-none focus:ring-2 focus:ring-accent/30" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-[0.85rem] text-muted">Read in {(res.latencyMs / 1000).toFixed(1)} s for {usd(res.costUsd)} (est.) by NVIDIA Nemotron 3.5 Super VL on Nebius Token Factory.</p>
                <button disabled={disabled || note.trim().length < 20} onClick={() => onConfirm(note)} className="press rounded-xl bg-accent px-6 py-2.5 font-semibold text-white hover:bg-accent-strong disabled:cursor-not-allowed disabled:bg-ink/[0.08] disabled:text-muted">Confirm and screen patient</button>
              </div>
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
