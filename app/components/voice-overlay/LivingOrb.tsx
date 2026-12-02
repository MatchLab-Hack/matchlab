"use client";
import { useEffect, useRef } from "react";
import { createOrb, type OrbController, type OrbState } from "orbloom";
import "orbloom/styles.css";
import { ORB_THEME } from "./theme";

/**
 * The voice-mode orbloom sphere as a small living status indicator.
 * idle = calm breathing, thinking = the orb's thinking pattern, level (0..1) = reacts while voice is live.
 */
export default function LivingOrb({ state, level = 0, size = 120 }: { state: OrbState; level?: number; size?: number }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const shell = useRef<HTMLDivElement>(null);
  const orb = useRef<OrbController | null>(null);
  useEffect(() => {
    if (!canvas.current) return;
    try {
      orb.current = createOrb(canvas.current, { theme: ORB_THEME, quality: "balanced", state, reducedMotion: "user" });
    } catch {
      shell.current?.classList.add("orb-no-webgl");
    }
    return () => { orb.current?.destroy(); orb.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { orb.current?.setState(state); }, [state]);
  useEffect(() => { orb.current?.setAudioLevel(level); }, [level]);
  return (
    <div className="orb-motion" style={{ ["--orb-diameter" as string]: `${size}px` }} data-ambient-motion="true">
      <div ref={shell} className="orb-shell">
        <div className="orb-clip">
          <canvas ref={canvas} aria-hidden className="orb-canvas" />
          <div className="orb-fallback" />
        </div>
        <div className="orb-chrome" />
      </div>
    </div>
  );
}
