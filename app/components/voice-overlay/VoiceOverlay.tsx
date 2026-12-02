"use client";
import { useEffect, useRef, useState } from "react";
import { attachAudioSource, createOrb, type OrbController } from "orbloom";
import { ORB_THEME as THEME } from "./theme";
import "orbloom/styles.css";

export type VoiceMode = "listening" | "thinking" | "speaking" | "idle";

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



/** Analyser on a stream (80 Hz high-pass, as orbloom's own mic path), driving a calibrated 0..1 level. */
function streamLevel(ac: AudioContext, stream: MediaStream, set: (l: number) => void) {
  const src = ac.createMediaStreamSource(stream);
  const hp = ac.createBiquadFilter();
  hp.type = "highpass";
  hp.frequency.value = 80;
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0;
  src.connect(hp).connect(an);
  const detach = attachAudioSource(an, set, { calibration: { warmupSeconds: 0.35 } });
  return () => { detach(); try { src.disconnect(); hp.disconnect(); } catch {} };
}

/**
 * Voice focus view on /agent: the chat dims and an orbloom orb sits in the centre. It reacts to the mic
 * (listening), runs its calm thinking rhythm with the current Nemotron step below (thinking), and follows
 * the Realtime voice (speaking). The backdrop never takes pointer events, so the composer stays usable.
 */
export default function VoiceOverlay(p: VoiceOverlayProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const meter = useRef<HTMLSpanElement>(null);
  const orb = useRef<OrbController | null>(null);
  const levels = useRef({ mic: 0, voice: 0 });
  const live = useRef(p);
  live.current = p;
  const [reduced, setReduced] = useState(false);
  // Mounted while open plus a 260 ms fade-out; `shown` drives the opacity transition both ways.
  const [present, setPresent] = useState(p.open);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (p.open) {
      setPresent(true);
      const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
      return () => cancelAnimationFrame(r);
    }
    setShown(false);
    const t = setTimeout(() => setPresent(false), 260);
    return () => clearTimeout(t);
  }, [p.open]);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setReduced(mq.matches);
    const on = () => setReduced(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);

  // One AudioContext per open overlay; calibrated levels follow the streams.
  const [ac, setAc] = useState<AudioContext | null>(null);
  useEffect(() => {
    if (!present) return;
    const c = new AudioContext();
    void c.resume().catch(() => {});
    setAc(c);
    return () => { setAc(null); void c.close().catch(() => {}); };
  }, [present]);
  useEffect(() => {
    if (!ac || !p.mic) return;
    return streamLevel(ac, p.mic, (l) => { levels.current.mic = l; });
  }, [ac, p.mic]);
  useEffect(() => {
    if (!ac || !p.voice) return;
    return streamLevel(ac, p.voice, (l) => { levels.current.voice = l; });
  }, [ac, p.voice]);

  // The orb, plus one frame loop that feeds it the level of whoever is talking.
  useEffect(() => {
    if (!present) return;
    if (!reduced && canvas.current) {
      try {
        orb.current = createOrb(canvas.current, { theme: THEME, quality: "high", state: "idle", reducedMotion: "user" });
      } catch {
        shell.current?.classList.add("orb-no-webgl");
      }
    }
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const m = live.current.connecting ? "idle" : live.current.mode;
      const l = m === "speaking" ? levels.current.voice : m === "listening" ? levels.current.mic : 0;
      orb.current?.setAudioLevel(l);
      if (meter.current) meter.current.style.transform = `scaleX(${Math.max(0.02, m === "thinking" ? 0.4 : l)})`;
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); orb.current?.destroy(); orb.current = null; };
  }, [present, reduced]);

  const mode = p.connecting ? "idle" : p.mode;
  useEffect(() => { orb.current?.setState(mode); }, [mode, present, reduced]);

  useEffect(() => {
    if (!p.open) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") live.current.onEnd(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [p.open]);

  if (!present) return null;
  const lines = p.transcript.slice(-2);

  return (
    <div
      role="dialog"
      aria-label="Voice mode"
      data-voice-mode={mode}
      className="voice-overlay pointer-events-none fixed inset-0 z-[60] flex flex-col items-center justify-center transition-opacity duration-[260ms] ease-out"
      style={{ opacity: shown ? 1 : 0 }}
    >
      <div aria-hidden className="voice-overlay-dim absolute inset-0" />
      <div className="voice-overlay-body relative flex w-full max-w-[680px] flex-col items-center px-6">
        <p className="text-[12px] font-medium uppercase tracking-[0.22em] text-white/60" aria-live="polite">
          {LABEL[mode]}
        </p>
        {reduced ? (
          <div className="my-24 h-[3px] w-[260px] overflow-hidden rounded-full bg-white/15">
            <span ref={meter} className="block h-full w-full origin-left bg-[#a3d65c]" />
          </div>
        ) : (
          <div className="orb-motion my-10" style={{ ["--orb-diameter" as string]: "min(64vw, 300px)" }} data-ambient-motion="true" data-entrance="true">
            <div ref={shell} className="orb-shell">
              <div className="orb-clip">
                <canvas ref={canvas} aria-hidden className="orb-canvas" />
                <div className="orb-fallback" />
              </div>
              <div className="orb-chrome" />
            </div>
          </div>
        )}
        <p className="h-[18px] max-w-[520px] truncate text-center text-[12px] text-[#a3d65c]/90">
          {mode === "thinking" ? (p.step || "Reasoning with NVIDIA Nemotron") : ""}
        </p>
        <div className="mt-3 flex min-h-[64px] w-full max-w-[560px] flex-col gap-[10px] text-center text-[14px] leading-snug" aria-live="polite">
          {lines.map((l, i) => (
            <p key={`${i}-${l.text.slice(0, 12)}`} className={`line-clamp-2 ${l.role === "user" ? "text-white/55" : "text-white/90"}`}>
              <span className="mr-[6px] text-[11px] font-medium uppercase tracking-[0.14em] text-white/35">{l.role === "user" ? "You" : "MatchLab"}</span>
              {l.text}
            </p>
          ))}
        </div>
        <button
          type="button"
          onClick={p.onEnd}
          className="press pointer-events-auto mt-6 rounded-full border border-white/20 bg-white/[0.04] px-5 py-2 text-[13px] font-medium text-white/90 transition-colors hover:bg-white/10"
        >
          End voice
        </button>
        <p className="mt-4 text-center text-[11.5px] text-white/45">Voice by OpenAI Realtime - reasoning and decisions by NVIDIA Nemotron. Use synthetic patients only.</p>
      </div>
      <style>{`
        .voice-overlay-dim{background:radial-gradient(ellipse at 50% 42%,rgb(12 12 12/.95) 0%,rgb(8 8 8/.985) 75%);backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px)}
        .voice-overlay-body{animation:voice-in .3s cubic-bezier(.2,.8,.2,1)}
        @keyframes voice-in{from{opacity:0}to{opacity:1}}
        @media (prefers-reduced-motion:reduce){.voice-overlay-body{animation:none}.voice-overlay{transition:none!important}}
      `}</style>
    </div>
  );
}
