"use client";
import { useEffect, useRef } from "react";
import { STAGE_HTML } from "./slides";
import { initDeck } from "./runtime";
import "./pitch.css";
import "./pitch-theme.css";

/** The 5-minute pitch as a page of the app: a 1920 x 1080 stage scaled to any screen, keyboard and click navigation. */
export default function PitchDeck() {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => (root.current ? initDeck(root.current) : undefined), []);
  return (
    <div ref={root} className="pr">
      {/* Static, trusted markup authored in this folder (slides.ts); the runtime animates it in place. */}
      <div dangerouslySetInnerHTML={{ __html: STAGE_HTML }} />
      <div id="notes" role="note" />
      <div id="help">← → or click: slides · N: speaker notes · F: fullscreen · Home / End</div>
    </div>
  );
}
