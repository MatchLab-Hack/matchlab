"use client";
import { useEffect, useRef, useState } from "react";
import { accessoriesFor, AgentBot, BOT_FAMILIES } from "@/app/components/agent-bot";

const ORCHESTRATOR_KIT = accessoriesFor("orchestrator"); // half-rim glasses + silver quiff
import { buildScene, drawScene, layout, LOOP, orchestratorPop, orchestratorThinking, STATIC_T, type Palette } from "./scene";

const BOT_SIZE = 64; // CSS px box at 1920 wide; scaled with the scene below that

// Animated backdrop for the landing hero: a canvas behind the headline, never in the layout flow.
// Off unless MATCHLAB_HERO_ANIMATION=on at build time; ?hero=on or ?hero=off overrides it for previews.
// Starts after the page has loaded and the browser is idle (LCP stays the headline), pauses off-screen and in
// hidden tabs, hides below 1280 px where the side zones are too narrow, and shows one static frame for
// prefers-reduced-motion.

const FLAG = process.env.MATCHLAB_HERO_ANIMATION === "on";
const MIN_WIDTH = 1280;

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
    triage: BOT_FAMILIES.lightningTriage.base, // the helpers that run in prod: Nemotron 3.5 Lightning stand-ins
    judge: BOT_FAMILIES.lightningJudge.base,
    met: v("--ml-sage", "#6d8352"),
    excluded: "#c35e49",
    mark: "#c9e59a", // evidence marker: a light tint of the orchestrator green
    mono: `${monoFamily ? monoFamily + ", " : ""}ui-monospace, SFMono-Regular, Menlo, monospace`,
  };
}

export default function HeroBackdrop() {
  const [on, setOn] = useState(false);
  const [shown, setShown] = useState(false);
  const [botState, setBotState] = useState<"idle" | "thinking">("idle");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const botRef = useRef<HTMLDivElement>(null);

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

    // The orchestrator is the Nemotron bot (an HTML element over the canvas); the loop moves it with transform/opacity
    // only and flips its state between thinking and idle at most twice per loop.
    let botThinking: boolean | null = null;
    const placeBot = (t: number) => {
      const el = botRef.current;
      if (!el) return;
      if (t < 0) { el.style.opacity = "0"; return; }
      const { orbX, orbY, s } = layout(w);
      const pop = orchestratorPop(t);
      el.style.opacity = String(Math.min(1, Math.max(0, pop * 1.4)));
      el.style.transform = `translate3d(${(orbX - BOT_SIZE / 2).toFixed(1)}px, ${(orbY - BOT_SIZE / 2).toFixed(1)}px, 0) scale(${(s * Math.max(0.001, pop)).toFixed(3)})`;
      const think = orchestratorThinking(t);
      if (think !== botThinking) { botThinking = think; setBotState(think ? "thinking" : "idle"); }
    };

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
      if (w < MIN_WIDTH) { ctx.clearRect(0, 0, w, h); placeBot(-1); return; }
      if (fixedT !== null) { drawScene(ctx, scene, fixedT, w, h, true); placeBot(fixedT); return; }
      clock += Math.min(0.05, last ? (now - last) / 1000 : 0);
      last = now;
      drawScene(ctx, scene, clock % LOOP, w, h, true);
      placeBot(clock % LOOP);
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
    <div
      aria-hidden
      className="hero-backdrop"
      style={{
        position: "absolute", left: 0, top: 0, width: "100%", height: 720, zIndex: 0, pointerEvents: "none", overflow: "hidden",
        opacity: shown ? 1 : 0, transition: "opacity 0.9s cubic-bezier(0.22, 1, 0.36, 1)",
      }}
    >
      <canvas ref={canvasRef} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
      <div ref={botRef} style={{ position: "absolute", left: 0, top: 0, width: BOT_SIZE, height: BOT_SIZE, opacity: 0, transformOrigin: "50% 50%", willChange: "transform, opacity" }}>
        <AgentBot family="nemotron" size={BOT_SIZE} state={botState} seed="hero" accessories={ORCHESTRATOR_KIT} />
      </div>
    </div>
  );
}
