"use client";
import { useEffect, useRef, useState } from "react";
import { analyse, startVisualiser, type VoiceMode } from "./visualiser";

export type { VoiceMode } from "./visualiser";

export type VoiceOverlayProps = {
  open: boolean;
  mode: VoiceMode;
  /** Current Nemotron reasoning step, shown as one small line while thinking. */
  step?: string | null;
  /** Latest transcript lines (last two are shown). */
  transcript: { role: "user" | "assistant"; text: string }[];
  mic: MediaStream | null;
  voice: MediaStream | null;
  connecting?: boolean;
  onEnd: () => void;
};

const LABEL: Record<VoiceMode, string> = {
  idle: "Connecting",
  listening: "Listening",
  thinking: "Nemotron is thinking",
  speaking: "Speaking",
};

/**
 * Voice focus view on /agent: the chat dims, a minimalist line field sits in the centre and reacts
 * to the mic (listening), breathes on a fixed rhythm (thinking) or follows the Realtime voice (speaking).
 * The backdrop never takes pointer events, so the composer below stays usable for typing.
 */
export default function VoiceOverlay(p: VoiceOverlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const live = useRef(p);
  live.current = p;
  const [reduced, setReduced] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // One AudioContext per open overlay; analysers follow the streams.
  const [ac, setAc] = useState<AudioContext | null>(null);
  useEffect(() => {
    if (!p.open) return;
    const c = new AudioContext();
    void c.resume().catch(() => {});
    setAc(c);
    return () => { setAc(null); void c.close().catch(() => {}); };
  }, [p.open]);
  const micA = useRef<ReturnType<typeof analyse> | null>(null);
  const voiceA = useRef<ReturnType<typeof analyse> | null>(null);
  useEffect(() => {
    if (!ac || !p.mic) return;
    const a = analyse(ac, p.mic);
    micA.current = a;
    return () => { a.dispose(); micA.current = null; };
  }, [ac, p.mic]);
  useEffect(() => {
    if (!ac || !p.voice) return;
    const a = analyse(ac, p.voice);
    voiceA.current = a;
    return () => { a.dispose(); voiceA.current = null; };
  }, [ac, p.voice]);

  useEffect(() => {
    if (!p.open || !canvas.current) return;
    if (reduced) {
      // Reduced motion: a plain level meter, no field.
      let raf = 0;
      const tick = () => {
        raf = requestAnimationFrame(tick);
        const m = live.current.mode;
        const src = m === "speaking" ? voiceA.current : m === "listening" ? micA.current : null;
        const l = m === "thinking" ? 0.4 : src ? src.read().level : 0;
        if (meter.current) meter.current.style.transform = `scaleX(${Math.max(0.02, l)})`;
      };
      raf = requestAnimationFrame(tick);
      return () => cancelAnimationFrame(raf);
    }
    return startVisualiser(canvas.current, () => ({ mode: live.current.mode, mic: micA.current, voice: voiceA.current }));
  }, [p.open, reduced]);

  useEffect(() => {
    if (!p.open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") live.current.onEnd(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [p.open]);

  if (!p.open) return null;
  const mode = p.connecting ? "idle" : p.mode;
  const lines = p.transcript.slice(-2);

  return (
    <div
      role="dialog"
      aria-label="Voice mode"
      data-voice-mode={mode}
      className="voice-overlay pointer-events-none fixed inset-0 z-[60] flex flex-col items-center justify-center"
    >
      <div aria-hidden className="voice-overlay-dim absolute inset-0" />
      <div className="relative flex w-full max-w-[680px] flex-col items-center px-6">
        <p className="voice-overlay-label text-[12px] font-medium uppercase tracking-[0.22em] text-white/60" aria-live="polite">
          {LABEL[mode]}
        </p>
        {reduced ? (
          <div className="my-16 h-[3px] w-[260px] overflow-hidden rounded-full bg-white/15">
            <span ref={meter} className="block h-full w-full origin-left bg-white/80" />
          </div>
        ) : (
          <canvas ref={canvas} aria-hidden className="voice-overlay-canvas h-[min(62vh,520px)] w-[min(92vw,620px)]" />
        )}
        <p className="h-[18px] max-w-[520px] truncate text-center text-[12px] text-[#a3d65c]/85">
          {mode === "thinking" ? (p.step || "Reasoning with NVIDIA Nemotron") : ""}
        </p>
        <div className="mt-3 min-h-[44px] max-w-[560px] text-center text-[14px] leading-snug" aria-live="polite">
          {lines.map((l, i) => (
            <p key={`${i}-${l.text.slice(0, 12)}`} className={l.role === "user" ? "text-white/55" : "text-white/90"}>
              {l.text}
            </p>
          ))}
        </div>
        <button
          type="button"
          onClick={p.onEnd}
          className="press pointer-events-auto mt-6 rounded-full border border-white/25 px-5 py-2 text-[13px] font-medium text-white/90 transition-colors hover:bg-white/10"
        >
          End voice
        </button>
        <p className="mt-3 text-[11px] text-white/40">Voice by OpenAI Realtime - reasoning by NVIDIA Nemotron. You can keep typing.</p>
      </div>
      <style>{`
        .voice-overlay-dim{background:radial-gradient(ellipse at 50% 45%,rgb(8 10 14/.9) 0%,rgb(8 10 14/.84) 55%,rgb(8 10 14/.5) 82%,rgb(8 10 14/0) 100%);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);mask-image:linear-gradient(to bottom,#000 70%,transparent 92%);-webkit-mask-image:linear-gradient(to bottom,#000 70%,transparent 92%);animation:voice-in .32s cubic-bezier(.2,.8,.2,1)}
        .voice-overlay>.relative{animation:voice-in .4s cubic-bezier(.2,.8,.2,1)}
        @keyframes voice-in{from{opacity:0}to{opacity:1}}
        @media (prefers-reduced-motion:reduce){.voice-overlay-dim,.voice-overlay>.relative{animation:none}}
      `}</style>
    </div>
  );
}
