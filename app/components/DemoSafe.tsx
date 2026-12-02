"use client";
/**
 * Demo safe mode: `?demo=safe` replays recorded production responses (public/demo-cache/) for the
 * demo patients and documents, with their recorded latency, through the normal UI. Requests that
 * have no recording go live. `?demo=live` switches back. Live is the default.
 */
import { useEffect, useState } from "react";
import { demoKey, type DemoEntry, type DemoFixture, type DemoIndex } from "./demo";

const FLAG = "matchlab-demo-safe";

function readFlag(): boolean {
  try {
    const q = new URLSearchParams(window.location.search).get("demo");
    if (q === "safe") sessionStorage.setItem(FLAG, "1");
    if (q === "live") sessionStorage.removeItem(FLAG);
    return sessionStorage.getItem(FLAG) === "1";
  } catch {
    return false;
  }
}

let store: Promise<Map<string, DemoEntry>> | null = null;

function loadStore(fetchFn: typeof fetch): Promise<Map<string, DemoEntry>> {
  store ??= (async () => {
    const map = new Map<string, DemoEntry>();
    try {
      const idx = (await (await fetchFn("/demo-cache/index.json", { cache: "no-store" })).json()) as DemoIndex;
      const fixtures = await Promise.all(idx.files.map((f) => fetchFn(`/demo-cache/${f}`, { cache: "no-store" }).then((r) => (r.ok ? (r.json() as Promise<DemoFixture>) : null)).catch(() => null)));
      for (const fx of fixtures) for (const e of fx?.entries ?? []) map.set(e.key, e);
    } catch {
      // No recordings: everything goes live.
    }
    return map;
  })();
  return store;
}

function wait(ms: number, signal?: AbortSignal | null) {
  return new Promise<void>((resolve, reject) => {
    const id = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(id); reject(new DOMException("Aborted", "AbortError")); }, { once: true });
  });
}

/** A streamed recording (NDJSON) re-emitted chunk by chunk at its recorded arrival times. */
function replayStream(rec: NonNullable<DemoEntry["stream"]>, status: number, signal?: AbortSignal | null): Response {
  const enc = new TextEncoder();
  const timers: ReturnType<typeof setTimeout>[] = [];
  const body = new ReadableStream<Uint8Array>({
    start(ctrl) {
      const stop = () => { timers.forEach(clearTimeout); try { ctrl.error(new DOMException("Aborted", "AbortError")); } catch {} };
      signal?.addEventListener("abort", stop, { once: true });
      rec.chunks.forEach((c, i) => timers.push(setTimeout(() => {
        ctrl.enqueue(enc.encode(c.text));
        if (i === rec.chunks.length - 1) ctrl.close();
      }, c.t)));
      if (!rec.chunks.length) ctrl.close();
    },
    cancel() { timers.forEach(clearTimeout); },
  });
  return new Response(body, { status, headers: { "content-type": rec.contentType, "x-matchlab-replay": "1" } });
}

function install() {
  const w = window as Window & { __matchlabDemoSafe?: boolean };
  if (w.__matchlabDemoSafe || !readFlag()) return;
  w.__matchlabDemoSafe = true;
  const live = window.fetch.bind(window);
  loadStore(live);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    try {
      const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/api/") || sessionStorage.getItem(FLAG) !== "1") return live(input, init);
      const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
      let body: unknown;
      if (typeof init?.body === "string") { try { body = JSON.parse(init.body); } catch { body = init.body; } }
      const hit = (await loadStore(live)).get(demoKey(method, url.pathname, body));
      if (!hit) return live(input, init);
      if (hit.stream) return replayStream(hit.stream, hit.status, init?.signal);
      await wait(hit.latencyMs, init?.signal);
      return new Response(JSON.stringify(hit.body), { status: hit.status, headers: { "content-type": "application/json", "x-matchlab-replay": "1" } });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") throw e;
      return live(input, init);
    }
  };
}

// Install before any page effect fetches: module evaluation precedes hydration effects.
if (typeof window !== "undefined") install();

/** Small, honest marker: visible whenever replay is on. */
export default function DemoSafe() {
  const [on, setOn] = useState(false);
  useEffect(() => { setOn(readFlag()); }, []);
  if (!on) return null;
  return (
    <div className="pointer-events-none fixed bottom-3 right-4 z-40 inline-flex items-center gap-1.5 text-[0.7rem] font-medium text-muted/70" title="Demo safe mode: recorded production responses are replayed with their recorded timing. Add ?demo=live to switch back.">
      <span className="h-1.5 w-1.5 rounded-full bg-muted/50" />
      cached replay
    </div>
  );
}
