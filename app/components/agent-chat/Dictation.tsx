"use client";
import { useEffect, useRef, useState } from "react";

type Rec = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};
type RecCtor = new () => Rec;

function recognizer(): RecCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecCtor; webkitSpeechRecognition?: RecCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Small grey dictation mic (browser Web Speech API). Spoken words go into the message field; it never sends.
 * Hidden where the browser has no speech recognition.
 */
export default function Dictation({ onText, disabled }: { onText: (text: string) => void; disabled?: boolean }) {
  const [supported, setSupported] = useState(false);
  const [on, setOn] = useState(false);
  const rec = useRef<Rec | null>(null);
  const cb = useRef(onText);
  cb.current = onText;

  useEffect(() => { setSupported(!!recognizer()); }, []);
  useEffect(() => () => rec.current?.stop(), []);

  if (!supported) return null;

  const toggle = () => {
    if (on) { rec.current?.stop(); return; }
    const Ctor = recognizer();
    if (!Ctor) return;
    const r = new Ctor();
    r.lang = "en-US";
    r.continuous = false;
    r.interimResults = false;
    r.onresult = (e) => {
      let text = "";
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) text += e.results[i][0].transcript;
      if (text.trim()) cb.current(text.trim());
    };
    r.onend = () => { setOn(false); rec.current = null; };
    r.onerror = () => { setOn(false); rec.current = null; };
    rec.current = r;
    try { r.start(); setOn(true); } catch { setOn(false); rec.current = null; }
  };

  return (
    <button
      type="button"
      onClick={toggle}
      disabled={disabled}
      aria-pressed={on}
      aria-label={on ? "Stop dictation" : "Dictate a message"}
      title={on ? "Stop dictation" : "Dictate (types into the message, does not send)"}
      className={`inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center rounded-full transition-colors duration-150 md:h-[34px] md:w-[34px] disabled:opacity-45 ${on ? "bg-[color-mix(in_oklab,var(--ac-blue)_12%,transparent)] text-[var(--ac-blue)]" : "text-[var(--ac-faint)] hover:bg-[var(--ac-active)] hover:text-[var(--ac-sub)]"}`}
    >
      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <rect x="9" y="3" width="6" height="11" rx="3" />
        <path d="M5.5 11a6.5 6.5 0 0013 0M12 17.5V21" />
      </svg>
    </button>
  );
}
