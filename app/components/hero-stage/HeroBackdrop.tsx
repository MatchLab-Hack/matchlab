"use client";
import { useEffect, useRef, useState } from "react";
import { buildScene, drawScene, LOOP, STATIC_T, type Palette } from "./scene";

// Animated backdrop for the landing hero: a canvas behind the headline, never in the layout flow.
// Off unless MATCHLAB_HERO_ANIMATION=on at build time; ?hero=on or ?hero=off overrides it for previews.
// Starts after the page has loaded and the browser is idle (LCP stays the headline), pauses off-screen and in
// hidden tabs, hides below 1100 px where the side zones are too narrow, and shows one static frame for
// prefers-reduced-motion.

const FLAG = process.env.MATCHLAB_HERO_ANIMATION === "on";
const MIN_WIDTH = 1100;

function enabled() {
  const q = new URLSearchParams(window.location.search).get("hero");
  if (q === "on") return true;
  if (q === "off") return false;
  return FLAG;
}

function palette(): Palette {
  // next/font puts --ml-mono on <html> or <body>; canvas fonts cannot resolve var(), so read the family itself.
  const css = getComputedStyle(document.documentElement);
  const monoFamily = (css.getPropertyValue("--ml-mono") || getComputedStyle(document.body).getPropertyValue("--ml-mono")).trim();
  const v = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  return {
    ink: v("--ml-ink", "#1a1614"),
    paper: v("--ml-paper", "#f5f6f1"),
    muted: v("--ml-ink-muted", "#726f6c"),
    line: v("--ml-greige", "#574a3f"),
    orchestrator: "#76b900", // NVIDIA green, the orchestrator orb (app/components/agent-chat/tokens.ts)
    triage: "#5f87a3",
    judge: "#8a6a9a",
    met: v("--ml-sage", "#6d8352"),
    excluded: "#c35e49",
    mark: "#c9e59a", // evidence marker: a light tint of the orchestrator green
    mono: `${monoFamily ? monoFamily + ", " : ""}ui-monospace, SFMono-Regular, Menlo, monospace`,
  };
}

export default function HeroBackdrop() {
  const [on, setOn] = useState(false);
  const [shown, setShown] = useState(false);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => { setOn(enabled()); }, []);

  useEffect(() => {
    if (!on) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    // ?heroT=<seconds> freezes the loop at one moment (used for the comparison board and visual checks).
    const freeze = parseFloat(new URLSearchParams(window.location.search).get("heroT") ?? "");
    const fixedT = Number.isFinite(freeze) ? freeze % LOOP : window.matchMedia("(prefers-reduced-motion: reduce)").matches ? STATIC_T : null;
    let scene: ReturnType<typeof buildScene> | null = null;
    let w = 0, h = 0, raf = 0, visible = true, started = false, cancelled = false;
    let clock = 0, last = 0; // seconds of animation played; only advances while visible

    const size = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      w = r.width; h = r.height;
      canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const frame = (now: number) => {
      raf = 0;
      if (!scene || cancelled) return;
      if (w < MIN_WIDTH) { ctx.clearRect(0, 0, w, h); return; }
      if (fixedT !== null) { drawScene(ctx, scene, fixedT, w, h); return; }
      clock += Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      drawScene(ctx, scene, clock % LOOP, w, h);
      if (visible && !document.hidden) raf = requestAnimationFrame(frame);
    };
    const kick = () => { if (!raf && started) { last = 0; raf = requestAnimationFrame(frame); } };

    const ro = new ResizeObserver(() => { size(); if (started) { if (raf) cancelAnimationFrame(raf); raf = 0; kick(); } });
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible) kick(); });
    const onVis = () => { if (!document.hidden) kick(); };

    const start = () => {
      if (cancelled) return;
      scene = buildScene(palette());
      size();
      started = true;
      ro.observe(canvas); io.observe(canvas);
      document.addEventListener("visibilitychange", onVis);
      kick();
      setShown(true);
    };
    // Start after load + idle so the canvas never competes with the headline for LCP.
    const idle = () => {
      const ric = (window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number }).requestIdleCallback;
      if (ric) ric(start, { timeout: 1500 }); else setTimeout(start, 300);
    };
    const t0 = window.setTimeout(() => { if (document.readyState === "complete") idle(); else window.addEventListener("load", idle, { once: true }); }, 900);

    return () => {
      cancelled = true;
      clearTimeout(t0);
      window.removeEventListener("load", idle);
      if (raf) cancelAnimationFrame(raf);
      ro.disconnect(); io.disconnect();
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [on]);

  if (!on) return null;
  return (
    <canvas
      ref={canvasRef}
      aria-hidden
      className="hero-backdrop"
      style={{
        position: "absolute", left: 0, top: 0, width: "100%", height: 720, zIndex: 0, pointerEvents: "none",
        opacity: shown ? 1 : 0, transition: "opacity 0.9s cubic-bezier(0.22, 1, 0.36, 1)",
      }}
    />
  );
}
