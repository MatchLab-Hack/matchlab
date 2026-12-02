"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { startVoiceSession, type Speaker, type VoiceSession, type VoiceStatus } from "./realtime";
import { agentChatAsker, createVoiceToolRouter, type ToolOutcome, type VoiceContext, type VoiceEndpoints } from "./tools";

export const VOICE_SESSION_URL = "/api/realtime/session";
export const VOICE_LABEL = "Voice: OpenAI Realtime - Reasoning: NVIDIA Nemotron";
export const VOICE_NOTE = "Voice by OpenAI Realtime - reasoning and decisions by NVIDIA Nemotron. Use synthetic patients only.";

/**
 * The agent chat's composer API (AgentChat composerAccessory).
 * - setAudioLevel pulses the orchestrator orb with the voice.
 * - If the api also carries `session` (note + result), spoken questions are sent as chat turns with `send`, which
 *   should resolve to the AgentReply so the voice can speak it. Without `session`, voice asks the same Nemotron
 *   orchestrator directly (/api/agent-chat) with the context from `getContext`.
 */
export type ChatComposerApi = {
  send: (text: string) => unknown;
  setAudioLevel?: (level: number) => void;
  busy?: boolean;
  session?: VoiceContext | null;
  /** Runs a screening in the chat (spoken patient description or demo patient), with its reasoning block. */
  screen?: (input: { patientId?: string; text?: string }) => Promise<{ note: string; result: import("@/engine").MatchResult } | null>;
};

export type VoiceButtonProps = {
  /** Agent chat mode: pass the composerAccessory api. */
  chat?: ChatComposerApi;
  /** Rendered instead of the mic while voice is off (MATCHLAB_VOICE not on). */
  fallback?: React.ReactNode;
  /** Patient note and last screening result currently on screen; the voice tools start from these. */
  context?: VoiceContext;
  /** Live read of the context at tool-call time (wins over `context`). */
  getContext?: () => VoiceContext | null | undefined;
  /** screen_patient produced a new baseline (note + result). */
  onContextChange?: (ctx: VoiceContext) => void;
  onToolStart?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (o: ToolOutcome) => void;
  onTranscript?: (t: { role: Speaker; text: string }) => void;
  /** 0..1 audio level per speaker, about 30 times per second. */
  onAudioLevel?: (level: number, who: Speaker) => void;
  onStatus?: (s: VoiceStatus, detail?: string) => void;
  /** Local mic and remote voice streams as they appear (for the voice overlay's visualiser). */
  onStream?: (stream: MediaStream, who: Speaker) => void;
  /** Receives a stop function while a session runs, null after it ends (the overlay's end button). */
  onSession?: (stop: (() => void) | null) => void;
  /** Tool call in flight (Nemotron is thinking), null when done. */
  onBusyTool?: (name: string | null) => void;
  /** The voice overlay shows its own status and note: hide the button's live card. */
  hideLiveCard?: boolean;
  endpoints?: Partial<VoiceEndpoints>;
  sessionUrl?: string;
  /** Diameter in px (default 40). */
  size?: number;
  /** Button colours (default MatchLab accent blue). */
  color?: { base: string; strong: string };
  className?: string;
};

/** Server flag check: false unless MATCHLAB_VOICE=on and a key is configured. */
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
 * The blue microphone circle (agent chat composer, or any page).
 * Off by default: renders `fallback` unless the server flag MATCHLAB_VOICE is on.
 */
export default function VoiceButton(props: VoiceButtonProps) {
  const { sessionUrl = VOICE_SESSION_URL, size = 40, className = "", color = { base: "#2257d6", strong: "#1a46b0" } } = props;
  const enabled = useVoiceEnabled(sessionUrl);
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [detail, setDetail] = useState<string | undefined>();
  const [remaining, setRemaining] = useState<number | null>(null);
  const [busyTool, setBusyTool] = useState<string | null>(null);
  const session = useRef<VoiceSession | null>(null);
  const halo = useRef<HTMLSpanElement>(null);
  const ctx = useRef<VoiceContext>(props.context ?? {});
  const levels = useRef({ user: 0, assistant: 0 });
  const cb = useRef(props);
  cb.current = props;

  useEffect(() => { if (props.context) ctx.current = props.context; }, [props.context]);
  useEffect(() => () => { void session.current?.stop("unmounted"); }, []);

  const start = useCallback(async () => {
    if (session.current) return;
    setDetail(undefined);
    const f: typeof fetch = (...a) => fetch(...a);
    const getContext = (): VoiceContext => cb.current.chat?.session ?? cb.current.getContext?.() ?? ctx.current;
    const chat = cb.current.chat;
    const direct = agentChatAsker(f, getContext);
    const run = createVoiceToolRouter({
      fetch: f,
      endpoints: cb.current.endpoints,
      getContext,
      setContext: (c) => { ctx.current = c; cb.current.onContextChange?.(c); },
      // Agent chat: the Nemotron 3.5 Super VL orchestrator answers; as a chat turn when the api can return the reply.
      askAgent: chat ? (text) => (cb.current.chat?.session ? cb.current.chat.send(text) : direct(text)) : undefined,
      screenPatient: chat?.screen ? (input) => cb.current.chat?.screen?.(input) ?? Promise.resolve(null) : undefined,
    });
    session.current = await startVoiceSession({
      sessionUrl,
      runTool: run,
      onStatus: (s, d) => {
        setStatus(s);
        if (d) setDetail(d);
        if (s === "idle" || s === "error") { session.current = null; setRemaining(null); setBusyTool(null); cb.current.onSession?.(null); cb.current.onBusyTool?.(null); }
        cb.current.onStatus?.(s, d);
      },
      onAudioLevel: (level, who) => {
        levels.current[who] = level;
        // The orb follows the voice, and the nurse's own speech more softly.
        const orb = Math.max(levels.current.assistant, levels.current.user * 0.5);
        if (halo.current) halo.current.style.transform = `scale(${1 + orb * 0.55})`;
        cb.current.chat?.setAudioLevel?.(orb);
        cb.current.onAudioLevel?.(level, who);
      },
      onTranscript: (t) => cb.current.onTranscript?.(t),
      onToolStart: (n, a) => { setBusyTool(n); cb.current.onBusyTool?.(n); cb.current.onToolStart?.(n, a); },
      onToolResult: (o) => { setBusyTool(null); cb.current.onBusyTool?.(null); cb.current.onToolResult?.(o); },
      onRemaining: setRemaining,
      onStream: (s, who) => cb.current.onStream?.(s, who),
    });
    const s = session.current;
    cb.current.onSession?.(s ? () => void s.stop("stopped") : null);
  }, [sessionUrl]);

  if (!enabled) return <>{props.fallback ?? null}</>;

  const live = status === "live";
  const busy = status === "connecting" || status === "ending";
  const label = live ? "Stop voice" : "Talk to MatchLab";
  const title = status === "error" && detail ? `Voice: ${detail}` : `${label}. ${VOICE_LABEL}`;
  const bg = status === "error" ? "#b42a22" : live ? color.strong : color.base;

  return (
    <span className={`relative inline-flex shrink-0 items-center justify-center ${className}`} style={{ width: size, height: size }}>
      <span
        ref={halo}
        aria-hidden
        className="pointer-events-none absolute inset-0 rounded-full motion-reduce:hidden"
        style={{ background: color.base, opacity: live ? 0.22 : 0, transition: "transform 90ms linear, opacity 200ms ease" }}
      />
      <button
        type="button"
        aria-label={label}
        aria-pressed={live}
        title={title}
        disabled={busy}
        onClick={() => (live ? void session.current?.stop("stopped") : void start())}
        className="press relative inline-flex items-center justify-center rounded-full text-white shadow-[0_1px_2px_rgb(16_24_40/0.12)] transition-[background-color,transform] duration-150 hover:brightness-95 disabled:cursor-wait"
        style={{ width: size, height: size, background: bg }}
      >
        {busy ? <Ring size={size * 0.5} /> : live ? <StopIcon size={size * 0.42} /> : <MicIcon size={size * 0.5} />}
      </button>
      {live && !props.hideLiveCard && (
        <span
          role="status"
          className="fade-up pointer-events-none absolute bottom-[calc(100%+10px)] right-0 w-[300px] rounded-xl bg-[#1d1f22]/90 px-3 py-2 text-left text-[12px] leading-snug text-white/75 shadow-[0_8px_28px_rgb(16_24_40/0.18)] backdrop-blur"
        >
          <span className="flex items-center justify-between gap-3 font-semibold text-white">
            <span>{busyTool ? "Nemotron is checking..." : "Listening"}</span>
            <span className="tnum font-medium text-white/70">{remaining !== null ? mmss(remaining) : ""}</span>
          </span>
          <span className="mt-1 block text-white/90">Voice by OpenAI Realtime - reasoning and decisions by <span className="text-[#a3d65c]">NVIDIA Nemotron</span>.</span>
          <span className="mt-0.5 block">Use synthetic patients only.</span>
        </span>
      )}
    </span>
  );
}

/** One-line provenance label plus the honesty note; show it in a live panel while voice is enabled. */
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
