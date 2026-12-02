"use client";
/**
 * StippleMorph: a dot cloud (stippling) that morphs between shapes. Canvas2D, no deps.
 * Each shape is a draw function on an offscreen canvas; dark/colored pixels become dot targets
 * (rejection sampling by ink density), and every dot eases from its spot in shape i to shape i+1.
 * Pauses off-screen; with reduced motion it draws the final shape once and stops.
 */
import { useEffect, useRef } from "react";

export type StippleShape = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;

export type StippleMorphProps = {
  shapes: StippleShape[];
  /** dot ink for neutral (grey/black) pixels; saturated pixels keep their own color */
  palette?: { ink: string; bg?: string };
  /** ms per morph; each shape also holds for `hold` ms */
  duration?: number;
  hold?: number;
  loop?: boolean;
  /** force the static final shape (also on when the OS asks for reduced motion) */
  reducedMotion?: boolean;
  dots?: number;
  dotSize?: number;
  className?: string;
  ariaLabel?: string;
};

type Cloud = { x: Float32Array; y: Float32Array; c: Uint8Array };

const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

/** Sample `n` dots from what `shape` draws on a w x h offscreen canvas, ordered top-to-bottom for a sweeping morph. */
function sample(shape: StippleShape, w: number, h: number, n: number, colors: string[]): Cloud {
  const ink = colors[0];
  const cv = document.createElement("canvas");
  cv.width = w; cv.height = h;
  const ctx = cv.getContext("2d", { willReadFrequently: true })!;
  shape(ctx, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  const pts: { x: number; y: number; k: string }[] = [];
  const idx = new Map<string, number>(colors.map((c, i) => [c, i]));
  let tries = 0;
  while (pts.length < n && tries < n * 60) {
    tries++;
    const x = Math.random() * w, y = Math.random() * h;
    const o = ((y | 0) * w + (x | 0)) * 4;
    const a = d[o + 3] / 255;
    if (a < 0.05 || Math.random() > a) continue;
    const r = d[o], g = d[o + 1], b = d[o + 2];
    const sat = Math.max(r, g, b) - Math.min(r, g, b);
    pts.push({ x, y, k: sat > 40 ? `rgb(${r},${g},${b})` : ink });
  }
  while (pts.length < n) pts.push(pts.length ? { ...pts[(Math.random() * pts.length) | 0] } : { x: w / 2, y: h / 2, k: ink });
  pts.sort((p, q) => p.y - q.y || p.x - q.x);
  const cl: Cloud = { x: new Float32Array(n), y: new Float32Array(n), c: new Uint8Array(n) };
  pts.forEach((p, i) => {
    if (!idx.has(p.k)) { idx.set(p.k, colors.length); colors.push(p.k); }
    cl.x[i] = p.x; cl.y[i] = p.y; cl.c[i] = idx.get(p.k)!;
  });
  return cl;
}

export default function StippleMorph({
  shapes, palette = { ink: "#1a1614" }, duration = 1400, hold = 1100, loop = true,
  reducedMotion, dots = 2600, dotSize = 1.6, className = "", ariaLabel = "Animated dot illustration",
}: StippleMorphProps) {
  const ref = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const cv = ref.current;
    if (!cv || !shapes.length) return;
    const ctx = cv.getContext("2d")!;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth || 300, H = cv.clientHeight || 300;
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const colors = [palette.ink];
    const clouds = shapes.map((s) => sample(s, W, H, dots, colors));
    const still = reducedMotion ?? window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const r = dotSize;
    // per-dot stagger along the sort order + a little jitter, so the cloud flows instead of sliding as a block
    const lag = new Float32Array(dots).map((_, i) => (i / dots) * 0.35 + Math.random() * 0.1);

    const draw = (a: Cloud, b: Cloud, t: number) => {
      ctx.clearRect(0, 0, W, H);
      if (palette.bg) { ctx.fillStyle = palette.bg; ctx.fillRect(0, 0, W, H); }
      for (let k = 0; k < colors.length; k++) {
        ctx.fillStyle = colors[k];
        ctx.beginPath();
        for (let i = 0; i < dots; i++) {
          const e = easeInOutCubic(Math.min(1, Math.max(0, (t - lag[i]) / 0.55)));
          if ((e < 0.5 ? a.c[i] : b.c[i]) !== k) continue;
          const x = a.x[i] + (b.x[i] - a.x[i]) * e, y = a.y[i] + (b.y[i] - a.y[i]) * e;
          ctx.rect(x, y, r, r);
        }
        ctx.fill();
      }
    };

    const last = clouds[clouds.length - 1];
    if (still || clouds.length < 2) { draw(last, last, 1); return; }

    let raf = 0, visible = true, t0 = performance.now(), paused = 0;
    const cycle = duration + hold;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      if (!visible) return;
      // rAF's timestamp can predate t0 on the first frame; a negative time would index clouds[-1].
      const el = Math.max(0, now - t0 - paused);
      let seg = Math.floor(el / cycle);
      if (!loop && seg >= clouds.length - 1) { draw(last, last, 1); cancelAnimationFrame(raf); return; }
      seg %= clouds.length;
      const t = Math.min(1, Math.max(0, ((el % cycle) - hold) / duration));
      draw(clouds[seg], clouds[(seg + 1) % clouds.length], t);
    };
    let hiddenAt = 0;
    const io = new IntersectionObserver(([en]) => {
      const now = performance.now();
      if (en.isIntersecting && !visible) paused += now - hiddenAt;
      if (!en.isIntersecting && visible) hiddenAt = now;
      visible = en.isIntersecting;
    });
    io.observe(cv);
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); io.disconnect(); };
  }, [shapes, palette.ink, palette.bg, duration, hold, loop, reducedMotion, dots, dotSize]);

  return <canvas ref={ref} role="img" aria-label={ariaLabel} className={className} style={{ width: "100%", height: "100%", display: "block" }} />;
}
