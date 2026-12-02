"use client";
import { useState } from "react";

interface Result { output: string; usage: { inputTokens: number; outputTokens: number }; latencyMs: number; costUsd: number; model: string; stub?: boolean; error?: string }

export default function RunForm() {
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setRes(null);
    try {
      let fileDataUrl: string | undefined;
      if (file) {
        fileDataUrl = await new Promise<string>((ok, no) => {
          const r = new FileReader();
          r.onload = () => ok(String(r.result));
          r.onerror = () => no(r.error);
          r.readAsDataURL(file);
        });
      }
      const r = await fetch("/api/run", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text, fileDataUrl }) });
      setRes(await r.json());
    } catch (err) {
      setRes({ error: String(err) } as Result);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6 md:grid-cols-2">
      <form onSubmit={submit} className="flex flex-col gap-4">
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} placeholder="Paste text or ask something..." className="w-full rounded-lg border border-stone-300 bg-white p-3" />
        <input type="file" accept="image/*,application/pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-base" />
        <button disabled={busy || (!text.trim() && !file)} className="rounded-lg bg-stone-900 px-5 py-3 text-white disabled:opacity-40">{busy ? "Running..." : "Run"}</button>
      </form>
      <section className="rounded-lg border border-stone-200 bg-white p-4" aria-live="polite">
        <h2 className="mb-2 font-semibold">Result</h2>
        {!res && <p className="text-stone-500">Nothing yet.</p>}
        {res?.error && <p className="text-red-700">{res.error}</p>}
        {res && !res.error && (
          <>
            <pre className="whitespace-pre-wrap break-words text-base">{res.output}</pre>
            <p className="mt-3 text-sm text-stone-500">{res.model} - {res.latencyMs} ms - {res.usage.inputTokens}/{res.usage.outputTokens} tok - ${res.costUsd.toFixed(6)}</p>
          </>
        )}
      </section>
    </div>
  );
}
