"use client";
import { useEffect, useRef, useState } from "react";
import AgentChat from "@/app/components/agent-chat/AgentChat";
import VoiceBar, { type VoiceMode } from "@/app/components/voice-bar/VoiceBar";
import type { ComposerApi } from "@/app/components/agent-chat/AgentChat";
import VoiceButton, { useVoiceEnabled } from "./VoiceButton";
import type { Speaker, VoiceStatus } from "./realtime";

type Line = { role: Speaker; text: string };

/**
 * The agent chat with the optional voice button in the composer's mic slot.
 * Voice off (default): exactly the plain AgentChat. Voice on: the blue mic starts an OpenAI Realtime session whose
 * every answer comes from the Nemotron orchestrator: a described patient runs the live screening in the chat (with its
 * reasoning block), questions become chat turns, so answers and evidence also show as text.
 * While a session runs, a light voice bar sits inline in the composer area and the transcript joins the chat history.
 */
export default function AgentChatVoice() {
  const voice = useVoiceEnabled();
  const [status, setStatus] = useState<VoiceStatus>("idle");
  const [mic, setMic] = useState<MediaStream | null>(null);
  const [remote, setRemote] = useState<MediaStream | null>(null);
  const [, setLines] = useState<Line[]>([]);
  const [tool, setTool] = useState<string | null>(null);
  const [speaking, setSpeaking] = useState(false);
  const stop = useRef<(() => void) | null>(null);
  const chatApi = useRef<ComposerApi | null>(null);
  const activity = useRef<string | null>(null);
  const [step, setStep] = useState<string | null>(null);
  const demo = useVoiceDemo(setMic, setRemote, setStatus, setLines, setStep, setSpeaking);
  // Phones: the mic is a 44 px touch target like the composer's other buttons.
  const [micSize, setMicSize] = useState(38);
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 767px)");
    const sync = () => setMicSize(mq.matches ? 44 : 38);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const open = status === "connecting" || status === "live" || !!demo;
  const thinking = !!tool || !!step;
  const mode: VoiceMode = demo ?? (speaking ? "speaking" : thinking ? "thinking" : "listening");

  return (
    <>
      <AgentChat
        composerBar={open && (voice || demo) ? (
          <VoiceBar
            connecting={status === "connecting"}
            mode={mode}
            step={tool && !step ? `Nemotron: ${tool.replace(/_/g, " ")}` : step}
            mic={mic}
            voice={remote}
            onEnd={() => (demo ? location.assign(location.pathname) : stop.current?.())}
          />
        ) : undefined}
        composerAccessory={voice ? (api) => {
          chatApi.current = api;
          if (api.activity !== activity.current) {
            activity.current = api.activity;
            queueMicrotask(() => setStep(api.activity));
          }
          return (
            <VoiceButton
              chat={api}
              size={micSize}
              color={{ base: "#2257d6", strong: "#1a46b0" }}
              onStream={(s, who) => (who === "user" ? setMic(s) : setRemote(s))}
              onSession={(s) => { stop.current = s; }}
              onBusyTool={setTool}
              hideLiveCard
              onTranscript={(t) => { setLines((l) => [...l, t].slice(-6)); chatApi.current?.addTranscript(t); }}
              onAudioLevel={(level, who) => { if (who === "assistant") setSpeaking((was) => (was ? level > 0.03 : level > 0.08)); }}
              onStatus={(s, d) => {
                setStatus(s);
                if (s === "idle" || s === "error") { setMic(null); setRemote(null); setLines([]); setSpeaking(false); }
                // Live: the overlay carries the one provenance line, so no status line here.
                if (s === "live") api.notify(null);
                else if (s === "error") api.notify(d ? `Voice: ${d}` : "Voice could not start. You can keep typing.");
                else if (s === "idle") api.notify(d && d !== "stopped" ? `Voice ended: ${d}.` : null);
              }}
            />
          );
        } : undefined}
      />
    </>
  );
}

/**
 * Local preview of the overlay without a Realtime session: /agent#voice-demo=listening|thinking|speaking.
 * Listening uses the real mic (or Chrome's fake device), speaking a test tone, thinking mocked Nemotron steps.
 */
function useVoiceDemo(
  setMic: (s: MediaStream | null) => void,
  setRemote: (s: MediaStream | null) => void,
  setStatus: (s: VoiceStatus) => void,
  setLines: (l: Line[]) => void,
  setStep: (s: string | null) => void,
  setSpeaking: (b: boolean) => void,
): VoiceMode | null {
  const [demo, setDemo] = useState<VoiceMode | null>(null);
  useEffect(() => {
    const m = /^#voice-demo(?:=(listening|thinking|speaking))?$/.exec(location.hash);
    if (!m) return;
    const mode = (m[1] ?? "listening") as VoiceMode;
    setDemo(mode);
    let ac: AudioContext | null = null;
    let timer: ReturnType<typeof setInterval> | undefined;
    let micStream: MediaStream | null = null;
    if (mode === "listening") {
      navigator.mediaDevices?.getUserMedia({ audio: true }).then((s) => { micStream = s; setMic(s); }).catch(() => setStatus("error"));
      setLines([{ role: "user", text: "62-year-old woman, metastatic HER2-positive breast cancer, ECOG 1..." }]);
    } else if (mode === "speaking") {
      ac = new AudioContext();
      const dest = ac.createMediaStreamDestination();
      const osc = ac.createOscillator();
      const mod = ac.createOscillator();
      const gain = ac.createGain();
      const modGain = ac.createGain();
      osc.type = "sawtooth"; osc.frequency.value = 180;
      mod.frequency.value = 3.2; modGain.gain.value = 0.5; gain.gain.value = 0.5;
      mod.connect(modGain).connect(gain.gain);
      osc.connect(gain).connect(dest);
      osc.start(); mod.start();
      setRemote(dest.stream);
      setSpeaking(true);
      setLines([{ role: "user", text: "Which trials fit patient 12?" }, { role: "assistant", text: "Three trials fit. The strongest is a HER2-targeted phase 2 study in Berlin." }]);
    } else {
      const steps = ["Reading the note", "Retrieving candidate trials", "Nemotron checks inclusion criteria", "Nemotron checks exclusion criteria", "Ranking the matches"];
      let i = 0;
      setStep(steps[0]);
      timer = setInterval(() => setStep(steps[++i % steps.length]), 1400);
      setLines([{ role: "user", text: "Screen patient 12 for open trials." }]);
    }
    return () => {
      clearInterval(timer);
      micStream?.getTracks().forEach((t) => t.stop());
      void ac?.close().catch(() => {});
    };
  }, [setMic, setRemote, setStatus, setLines, setStep, setSpeaking]);
  return demo;
}
