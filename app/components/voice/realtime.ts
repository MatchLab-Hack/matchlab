/**
 * Browser side of the optional voice layer: WebRTC to OpenAI Realtime with an ephemeral client secret.
 * Realtime hears the nurse and speaks; every function call it makes is executed by the MatchLab tool router
 * (NVIDIA Nemotron) and the grounded result is handed back as function_call_output.
 */
import type { ToolOutcome } from "./tools";

export type VoiceStatus = "idle" | "connecting" | "live" | "ending" | "error";
export type Speaker = "user" | "assistant";

export type VoiceCallbacks = {
  onStatus?: (status: VoiceStatus, detail?: string) => void;
  /** 0..1, about 30 times per second while live; drive the orchestrator orb with it. */
  onAudioLevel?: (level: number, who: Speaker) => void;
  onTranscript?: (t: { role: Speaker; text: string }) => void;
  onToolStart?: (name: string, args: Record<string, unknown>) => void;
  onToolResult?: (o: ToolOutcome) => void;
  onRemaining?: (seconds: number) => void;
  /** The local mic stream ("user") and the remote Realtime voice ("assistant"), for visualisers. */
  onStream?: (stream: MediaStream, who: Speaker) => void;
};

export type VoiceSessionOptions = VoiceCallbacks & {
  sessionUrl: string;
  runTool: (name: string, argsJson: string) => Promise<ToolOutcome>;
};

type SessionGrant = { sessionId: string; clientSecret: string; callsUrl: string; maxSeconds: number; error?: string };
type FunctionCallItem = { type: "function_call"; call_id: string; name: string; arguments: string };
type ServerEvent = {
  type: string;
  transcript?: string;
  error?: { message?: string };
  response?: { status?: string; output?: Array<{ type: string } & Partial<FunctionCallItem>>; usage?: unknown };
};

const HEARTBEAT_MS = 10_000;

export type VoiceSession = { stop: (reason?: string) => Promise<void> };

export async function startVoiceSession(o: VoiceSessionOptions): Promise<VoiceSession> {
  const status = (s: VoiceStatus, d?: string) => o.onStatus?.(s, d);
  status("connecting");

  let mic: MediaStream | null = null;
  let pc: RTCPeerConnection | null = null;
  let dc: RTCDataChannel | null = null;
  let ac: AudioContext | null = null;
  let audioEl: HTMLAudioElement | null = null;
  let raf = 0;
  let beat: ReturnType<typeof setInterval> | undefined;
  let cap: ReturnType<typeof setTimeout> | undefined;
  let grant: SessionGrant | null = null;
  let callId: string | undefined;
  let stopped = false;
  let usage: unknown[] = [];
  const handled = new Set<string>();

  const patch = (event: "heartbeat" | "end", keepalive = false) =>
    fetch(o.sessionUrl, {
      method: "PATCH",
      keepalive,
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sessionId: grant?.sessionId, event, callId, usage: usage.splice(0) }),
    })
      .then((r) => r.json() as Promise<{ remainingSeconds?: number; stop?: boolean }>)
      .catch(() => ({}) as { remainingSeconds?: number; stop?: boolean });

  async function stop(reason?: string) {
    if (stopped) return;
    stopped = true;
    status("ending", reason);
    clearInterval(beat);
    clearTimeout(cap);
    cancelAnimationFrame(raf);
    if (grant) await patch("end", true);
    try { dc?.close(); } catch {}
    try { pc?.close(); } catch {}
    mic?.getTracks().forEach((t) => t.stop());
    if (audioEl) { audioEl.srcObject = null; audioEl.remove(); }
    ac?.close().catch(() => {});
    o.onAudioLevel?.(0, "assistant");
    o.onAudioLevel?.(0, "user");
    status("idle", reason);
  }

  const send = (ev: unknown) => { if (dc?.readyState === "open") dc.send(JSON.stringify(ev)); };

  async function runCalls(calls: FunctionCallItem[]) {
    const fresh = calls.filter((c) => c.call_id && !handled.has(c.call_id));
    if (!fresh.length) return;
    fresh.forEach((c) => handled.add(c.call_id));
    const outs = await Promise.all(
      fresh.map(async (c) => {
        let args: Record<string, unknown> = {};
        try { args = JSON.parse(c.arguments || "{}"); } catch {}
        o.onToolStart?.(c.name, args);
        const out = await o.runTool(c.name, c.arguments);
        o.onToolResult?.(out);
        return { c, out };
      }),
    );
    if (stopped) return;
    for (const { c, out } of outs) send({ type: "conversation.item.create", item: { type: "function_call_output", call_id: c.call_id, output: JSON.stringify(out.output) } });
    send({ type: "response.create" });
  }

  function onEvent(ev: ServerEvent) {
    // Opt-in event trace for debugging: set window.__MATCHLAB_VOICE_DEBUG = true; events land in window.__MATCHLAB_VOICE_EVENTS.
    const g = globalThis as { __MATCHLAB_VOICE_DEBUG?: boolean; __MATCHLAB_VOICE_EVENTS?: ServerEvent[] };
    if (g.__MATCHLAB_VOICE_DEBUG) (g.__MATCHLAB_VOICE_EVENTS ??= []).push(ev);
    switch (ev.type) {
      case "conversation.item.input_audio_transcription.completed":
        if (ev.transcript?.trim()) o.onTranscript?.({ role: "user", text: ev.transcript.trim() });
        break;
      case "response.output_audio_transcript.done":
        if (ev.transcript?.trim()) o.onTranscript?.({ role: "assistant", text: ev.transcript.trim() });
        break;
      case "response.done": {
        if (ev.response?.usage) usage.push(ev.response.usage);
        const calls = (ev.response?.output ?? []).filter((x): x is FunctionCallItem => x.type === "function_call" && !!x.call_id && !!x.name);
        if (calls.length) void runCalls(calls);
        break;
      }
      case "error":
        console.warn("[voice] realtime error:", ev.error?.message);
        break;
    }
  }

  function meter(stream: MediaStream, who: Speaker) {
    if (!ac) return () => 0;
    const an = ac.createAnalyser();
    an.fftSize = 512;
    an.smoothingTimeConstant = 0.6;
    ac.createMediaStreamSource(stream).connect(an);
    const buf = new Float32Array(an.fftSize);
    let smooth = 0;
    return () => {
      an.getFloatTimeDomainData(buf);
      let sum = 0;
      for (const v of buf) sum += v * v;
      const rms = Math.sqrt(sum / buf.length);
      const level = Math.min(1, rms * 4);
      smooth = level > smooth ? level : smooth * 0.85 + level * 0.15;
      o.onAudioLevel?.(smooth, who);
      return smooth;
    };
  }

  try {
    mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });

    const res = await fetch(o.sessionUrl, { method: "POST" });
    grant = (await res.json().catch(() => ({ error: `HTTP ${res.status}` }))) as SessionGrant;
    if (!res.ok || !grant?.clientSecret) {
      const msg = grant?.error ?? `HTTP ${res.status}`;
      grant = null;
      throw new Error(msg);
    }

    pc = new RTCPeerConnection();
    ac = new AudioContext();
    // iOS Safari starts AudioContexts suspended; this runs inside the tap that opened voice mode.
    void ac.resume().catch(() => {});
    audioEl = document.createElement("audio");
    audioEl.autoplay = true;
    audioEl.setAttribute("playsinline", "");
    audioEl.style.display = "none";
    document.body.appendChild(audioEl);
    const meters: Array<() => number> = [meter(mic, "user")];
    o.onStream?.(mic, "user");
    pc.ontrack = (e) => {
      if (audioEl) audioEl.srcObject = e.streams[0];
      meters.push(meter(e.streams[0], "assistant"));
      o.onStream?.(e.streams[0], "assistant");
    };
    pc.onconnectionstatechange = () => {
      if (pc && ["failed", "closed", "disconnected"].includes(pc.connectionState)) void stop("connection lost");
    };
    pc.addTrack(mic.getAudioTracks()[0], mic);

    dc = pc.createDataChannel("oai-events");
    dc.onmessage = (m) => { try { onEvent(JSON.parse(m.data)); } catch {} };

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    const sdp = await fetch(grant.callsUrl, {
      method: "POST",
      body: offer.sdp,
      headers: { Authorization: `Bearer ${grant.clientSecret}`, "Content-Type": "application/sdp" },
    });
    if (!sdp.ok) throw new Error(`OpenAI Realtime refused the call (HTTP ${sdp.status})`);
    callId = sdp.headers.get("location")?.split("/").pop() || undefined;
    await pc.setRemoteDescription({ type: "answer", sdp: await sdp.text() });

    const startedAt = Date.now();
    const tick = () => {
      meters.forEach((m) => m());
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    beat = setInterval(async () => {
      const r = await patch("heartbeat");
      if (typeof r.remainingSeconds === "number") o.onRemaining?.(r.remainingSeconds);
      if (r.stop) void stop("time limit reached");
    }, HEARTBEAT_MS);
    cap = setTimeout(() => void stop("time limit reached"), grant.maxSeconds * 1000);
    o.onRemaining?.(grant.maxSeconds);
    const countdown = setInterval(() => {
      if (stopped) return clearInterval(countdown);
      o.onRemaining?.(Math.max(0, Math.round(grant!.maxSeconds - (Date.now() - startedAt) / 1000)));
    }, 1000);
    status("live");
  } catch (e) {
    const msg = e instanceof Error
      ? e.name === "NotAllowedError" || e.name === "SecurityError" ? "Microphone access was blocked. You can keep typing."
        : e.name === "NotFoundError" || e.name === "OverconstrainedError" ? "No microphone found. You can keep typing."
        : e.name === "NotReadableError" ? "The microphone is busy in another app. You can keep typing."
        : e.message
      : "Voice could not start.";
    await stop(msg);
    status("error", msg);
  }

  return { stop };
}
