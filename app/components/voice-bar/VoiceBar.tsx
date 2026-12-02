"use client";
import { useEffect, useRef, useState } from "react";
import { attachAudioSource, createOrb, createOrbTheme, type OrbController } from "orbloom";
import "orbloom/styles.css";

export type VoiceMode = "listening" | "thinking" | "speaking" | "idle";

/** orbloom (MIT, Ricky Bharti) in a light mother-of-pearl variant: pearl base, soft blue accents, no dark sky. */
const LIGHT_THEME = createOrbTheme({
  preset: "spiral-cyan-02",
  id: "matchlab-pearl-light",
  colors: { base: "#eef1f7", interior: "#e9edf5", accents: ["#2257D6", "#9DB8F2", "#FFFFFF"] },
});

const LABEL: Record<VoiceMode, string> = {
  idle: "Connecting...",
  listening: "Listening",
  thinking: "Nemotron is thinking",
  speaking: "MatchLab is speaking",
};

export const VOICE_BAR_NOTE = "Voice by OpenAI Realtime · decisions by NVIDIA Nemotron · synthetic patients only";

export type VoiceBarProps = {
  mode: VoiceMode;
  connecting?: boolean;
  /** Current Nemotron step while thinking. */
  step?: string | null;
  mic: MediaStream | null;
  voice: MediaStream | null;
  onEnd: () => void;
};

/** Analyser on a stream (80 Hz high-pass), driving a calibrated 0..1 level. */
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
 * Inline voice mode: a light bar in the chat composer area (no overlay, no page change).
 * A small pearl orb reacts to whoever talks, the status line says listening / thinking / speaking, the end
 * button stops the session. The transcript goes into the chat history; typing below stays possible.
 */
export default function VoiceBar(p: VoiceBarProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const orb = useRef<OrbController | null>(null);
  const levels = useRef({ mic: 0, voice: 0 });
  const live = useRef(p);
  live.current = p;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const r = requestAnimationFrame(() => requestAnimationFrame(() => setShown(true)));
    return () => cancelAnimationFrame(r);
  }, []);

  const [ac, setAc] = useState<AudioContext | null>(null);
  useEffect(() => {
    const c = new AudioContext();
    void c.resume().catch(() => {});
    setAc(c);
    return () => { setAc(null); void c.close().catch(() => {}); };
  }, []);
  useEffect(() => {
    if (!ac || !p.mic) return;
    return streamLevel(ac, p.mic, (l) => { levels.current.mic = l; });
  }, [ac, p.mic]);
  useEffect(() => {
    if (!ac || !p.voice) return;
    return streamLevel(ac, p.voice, (l) => { levels.current.voice = l; });
  }, [ac, p.voice]);

  useEffect(() => {
    if (canvas.current) {
      try {
        orb.current = createOrb(canvas.current, { theme: LIGHT_THEME, quality: "balanced", state: "idle", reducedMotion: "user" });
      } catch {
        shell.current?.classList.add("orb-no-webgl");
      }
    }
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const m = live.current.connecting ? "idle" : live.current.mode;
      orb.current?.setAudioLevel(m === "speaking" ? levels.current.voice : m === "listening" ? levels.current.mic : 0);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); orb.current?.destroy(); orb.current = null; };
  }, []);

  const mode: VoiceMode = p.connecting ? "idle" : p.mode;
  useEffect(() => { orb.current?.setState(mode); }, [mode]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") live.current.onEnd(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, []);

  return (
    <div
      role="region"
      aria-label="Voice mode"
      data-voice-mode={mode}
      className="voice-bar mb-[8px] overflow-hidden"
      style={{ maxHeight: shown ? 120 : 0, opacity: shown ? 1 : 0, transition: "max-height 250ms cubic-bezier(.2,.8,.2,1), opacity 250ms ease" }}
    >
      <div className="voice-bar-card flex h-[60px] items-center gap-[12px] rounded-[18px] border border-[var(--ac-line)] pl-[8px] pr-[8px]">
        <div className="voice-bar-orb orb-motion shrink-0" style={{ ["--orb-diameter" as string]: "44px" }} data-ambient-motion="true">
          <div ref={shell} className="orb-shell">
            <div className="orb-clip">
              <canvas ref={canvas} aria-hidden className="orb-canvas" />
              <div className="orb-fallback" />
            </div>
            <div className="orb-chrome" />
          </div>
        </div>
        <div className="min-w-0 flex-1" aria-live="polite">
          <p className="truncate text-[14.5px] font-semibold text-[var(--ac-ink)]">{LABEL[mode]}</p>
          <p className="truncate text-[12.5px] text-[var(--ac-sub)]">
            {mode === "thinking" ? (p.step || "Reasoning with NVIDIA Nemotron") : mode === "idle" ? "Allow the microphone to start" : "Speak naturally, or keep typing below"}
          </p>
        </div>
        <button
          type="button"
          onClick={p.onEnd}
          className="press inline-flex h-[44px] shrink-0 items-center gap-[6px] rounded-full bg-[var(--ac-blue)] px-[16px] text-[14px] font-semibold text-white transition-colors duration-150 hover:bg-[var(--ac-blue-strong)] md:h-[38px]"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" aria-hidden><rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor" /></svg>
          End
        </button>
      </div>
      <p className="mt-[5px] text-center text-[11.5px] text-[var(--ac-faint)]">{VOICE_BAR_NOTE}</p>
      <style>{`
        .voice-bar-card{background:linear-gradient(180deg,#ffffff 0%,#f6f7fa 100%);box-shadow:0 1px 2px rgb(16 24 40/.06),0 4px 14px rgb(34 87 214/.07)}
        .voice-bar-orb .orb-clip{background:radial-gradient(circle at 35% 30%,#ffffff 0%,#eef1f7 55%,#dfe6f3 100%)}
        .voice-bar-orb .orb-canvas{filter:invert(1) hue-rotate(180deg) saturate(.85) brightness(1.03)}
        .voice-bar-orb .orb-fallback{background:radial-gradient(circle at 35% 30%,#ffffff 0%,#e8eef9 60%,#c9d7f2 100%)}
        .voice-bar-orb .orb-shell{box-shadow:0 1px 3px rgb(34 87 214/.18),inset 0 0 0 1px rgb(255 255 255/.8);border-radius:50%}
        @media (prefers-reduced-motion:reduce){.voice-bar{transition:none!important}}
      `}</style>
    </div>
  );
}
