"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { startVoiceSession, type Speaker, type VoiceSession, type VoiceStatus } from "./realtime";
import { createVoiceToolRouter, type ToolOutcome, type VoiceContext, type VoiceEndpoints } from "./tools";

export const VOICE_SESSION_URL = "/api/realtime/session";
export const VOICE_LABEL = "Voice: OpenAI Realtime - Reasoning: NVIDIA Nemotron";
export const VOICE_NOTE = "Voice demo layer via OpenAI Realtime; production uses an open speech model on EU servers; patient reasoning always on Nemotron. Synthetic demo patients only.";

/**
 * The agent chat's composer API (AgentChat composerAccessory). With it, spoken questions become chat turns to the
 * Nemotron orchestrator; send should resolve to the AgentReply (otherwise voice falls back to /api/ask), session gives
 * the note + result on screen, and setAudioLevel pulses the orchestrator orb with the voice.
 */
export type ChatComposerApi = {
  send: (text: string) => unknown;
  setAudioLevel?: (level: number) => void;
  busy?: boolean;
  session?: VoiceContext | null;
};

export type VoiceButtonProps = {
  /** Agent chat mode: pass the composerAccessory api. */
  chat?: ChatComposerApi;
  /** Rendered instead of the mic while voice is off (MATCHLAB_VOICE not on), e.g. the normal send button. */
  fallback?: React.ReactNode;
  /** Patient note and last screening result currently on screen; the voice tools start from these. */
  context?: VoiceContext;
  /** screen_patient produced a new baseline (note + result). */
  onContextChange?: (ctx: VoiceContext) => void;
  onToolStart?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (o: ToolOutcome) => void;
  onTranscript?: (t: { role: Speaker; text: string }) => void;
  /** 0..1 audio level of whoever is speaking; pulse the orchestrator orb with it. */
  onAudioLevel?: (level: number, who: Speaker) => void;
  onStatus?: (s: VoiceStatus, detail?: string) => void;
  endpoints?: Partial<VoiceEndpoints>;
  sessionUrl?: string;
  /** Diameter in px (default 40). */
  size?: number;
  className?: string;
};

/** Server flag check: renders nothing unless MATCHLAB_VOICE=on and a key is configured. */
export function useVoiceEnabled(sessionUrl = VOICE_SESSION_URL) {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    let live = true;
    fetch(sessionUrl, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { enabled?: boolean } | null) => live && setEnabled(!!d?.enabled))
      .catch(() => {});
    return () => { live = false; };
  }, [sessionUrl]);
  return enabled;
}

function MicIcon({ size }: { size: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" />
    </svg>
  );
}
function StopIcon({ size }: { size: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden><rect x="7" y="7" width="10" height="10" rx="2.2" fill="currentColor" /></svg>;
}
function Ring({ size }: { size: number }) {
  return <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden><path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

/**
 * The blue microphone circle for the agent chat composer.
 * Off by default: hidden unless the server flag MATCHLAB_VOICE is on.
 */
export default function VoiceButton(props: VoiceButtonProps) {
  const { sessionUrl = VOICE_SESSION_URL, size = 40, className = "" } = props;
  const enabled = useVoiceEnabled(sessionUrl);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busyTool, setBusyTool] = useState<string | null>(null);
  const session = useRef<VoiceSession | null>(null);
  const halo = useRef<HTMLSpanElement>(null);
  const ctx = useRef<VoiceContext>(props.context ?? {});
  const cb = useRef(props);
  cb.current = props;

  const levels = useRef({ user: 0, assistant: 0 });

  useEffect(() => { if (props.context) ctx.current = props.context; }, [props.context]);
  useEffect(() => () => { void session.current?.stop("unmounted"); }, []);

  const start = useCallback(async () => {
    if (session.current) return;
    setDetail(undefined);
    const run = createVoiceToolRouter({
      fetch: (...a) => fetch(...a),
      endpoints: cb.current.endpoints,
      // In the agent chat the chat's own session (note + result) is the source of truth.
      getContext: () => cb.current.chat?.session ?? ctx.current,
      setContext: (c) => { ctx.current = c; cb.current.onContextChange?.(c); },
      askAgent: cb.current.chat ? (text) => cb.current.chat?.send(text) : undefined,
    });
    session.current = await startVoiceSession({
      sessionUrl,
      runTool: run,
      onStatus: (s, d) => {
        setStatus(s);
        if (d) setDetail(d);
        if (s === "idle" || s === "error") { session.current = null; setRemaining(null); setBusyTool(null); }
        cb.current.onStatus?.(s, d);
      },
      onAudioLevel: (level, who) => {
        levels.current[who] = level;
        // The orb follows the voice, and answers the nurse's own speech more softly.
        const orb = Math.max(levels.current.assistant, levels.current.user * 0.5);
        if (halo.current) halo.current.style.transform = `scale(${1 + orb * 0.55})`;
        cb.current.chat?.setAudioLevel?.(orb);
        cb.current.onAudioLevel?.(level, who);
      },
      onTranscript: (t) => cb.current.onTranscript?.(t),
      onToolStart: (n, a) => { setBusyTool(n); cb.current.onToolStart?.(n, a); },
      onToolResult: (o) => { setBusyTool(null); cb.current.onToolResult?.(o); },
      onRemaining: setRemaining,
    });
  }, [sessionUrl]);

  if (!enabled) return <>{props.fallback ?? null}</>;

  const live = status === "live";
  const busy = status === "connecting" || status === "ending";
  const label = live ? "Stop voice" : "Talk to MatchLab";
  const title = status === "error" && detail ? `Voice: ${detail}` : live ? `${VOICE_LABEL}. ${remaining !== null ? `${mmss(remaining)} left.` : ""}` : `${label} (${VOICE_LABEL})`;

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <span
        ref={halo}
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-full bg-accent/25 transition-opacity duration-200 motion-reduce:hidden"
        style={{ opacity: live ? 1 : 0, transition: "transform 90ms linear, opacity 200ms ease" }}
      />
      <button
        type="button"
        aria-label={label}
        aria-pressed={live}
        title={title}
        disabled={busy}
        onClick={() => (live ? void session.current?.stop("stopped") : void start())}
        className={`press relative inline-flex items-center justify-center rounded-full text-white shadow-[0_1px_2px_rgb(16_24_40/0.12)] disabled:cursor-wait ${
          status === "error" ? "bg-viol hover:bg-viol/90" : live ? "bg-accent-strong" : "bg-accent hover:bg-accent-strong"
        }`}
        style={{ width: size, height: size }}
      >
        {busy ? <Ring size={size * 0.5} /> : live ? <StopIcon size={size * 0.45} /> : <MicIcon size={size * 0.5} />}
      </button>
      {live && (
        <span className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-ink/85 px-2 py-0.5 text-[0.7rem] font-medium text-white tnum" aria-live="polite">
          {busyTool ? "Nemotron is checking" : remaining !== null ? mmss(remaining) : "Live"}
        </span>
      )}
    </span>
  );
}

/** One-line provenance label plus the honesty note; show it in the live panel while voice is enabled. */
export function VoiceLabel({ className = "", note = true, sessionUrl = VOICE_SESSION_URL }: { className?: string; note?: boolean; sessionUrl?: string }) {
  const enabled = useVoiceEnabled(sessionUrl);
  if (!enabled) return null;
  return (
    <div className={`text-[0.78rem] leading-snug text-muted ${className}`}>
      <p className="font-semibold text-body">
        Voice: OpenAI Realtime <span className="font-normal text-muted">-</span> Reasoning: <span className="text-[#4d7a00]">NVIDIA Nemotron</span>
      </p>
      {note && <p className="mt-0.5">{VOICE_NOTE}</p>}
    </div>
  );
}
