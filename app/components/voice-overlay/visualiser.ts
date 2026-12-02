/**
 * Minimal line-field visualiser for the voice overlay (Canvas2D, no deps).
 * A ring of fine concentric lines that deform with live frequency bands:
 * - listening: bands from the local mic (AnalyserNode), reactive and quick
 * - thinking: a calm rhythmic orbit, independent of any level
 * - speaking: bands from the remote Realtime voice
 */
export type VoiceMode = "listening" | "thinking" | "speaking" | "idle";

const BANDS = 32;
const RINGS = 7;
const POINTS = 128;

export type Analysis = { bands: Float32Array; level: number };

/** Wraps an AnalyserNode on a stream; read() fills BANDS smoothed log-spaced bands (0..1) and an overall level. */
export function analyse(ac: AudioContext, stream: MediaStream) {
  const an = ac.createAnalyser();
  an.fftSize = 1024;
  an.smoothingTimeConstant = 0.72;
  const src = ac.createMediaStreamSource(stream);
  src.connect(an);
  const bins = new Uint8Array(an.frequencyBinCount);
  const out: Analysis = { bands: new Float32Array(BANDS), level: 0 };
  const n = bins.length;
  return {
    read(): Analysis {
      an.getByteFrequencyData(bins);
      let total = 0;
      for (let b = 0; b < BANDS; b++) {
        // Log-spaced bands over ~80 Hz..8 kHz, where speech lives.
        const lo = Math.floor(2 + Math.pow(b / BANDS, 1.8) * (n * 0.36));
        const hi = Math.max(lo + 1, Math.floor(2 + Math.pow((b + 1) / BANDS, 1.8) * (n * 0.36)));
        let s = 0;
        for (let i = lo; i < hi; i++) s += bins[i];
        const v = Math.min(1, (s / (hi - lo) / 255) * 1.35);
        out.bands[b] = v > out.bands[b] ? v : out.bands[b] * 0.86 + v * 0.14;
        total += out.bands[b];
      }
      out.level = Math.min(1, (total / BANDS) * 2.2);
      return out;
    },
    dispose() { try { src.disconnect(); an.disconnect(); } catch {} },
  };
}

type Source = { read: () => Analysis } | null;

export function startVisualiser(
  canvas: HTMLCanvasElement,
  get: () => { mode: VoiceMode; mic: Source; voice: Source },
  onLevel?: (level: number) => void,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return () => {};
  let raf = 0;
  let w = 0, h = 0, dpr = 1;
  const energy = new Float32Array(BANDS);
  let glow = 0;
  let modeMix = { listen: 1, think: 0, speak: 0 };
  const t0 = performance.now();

  const resize = () => {
    dpr = Math.min(2, window.devicePixelRatio || 1);
    const r = canvas.getBoundingClientRect();
    w = r.width; h = r.height;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);

  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    const t = (now - t0) / 1000;
    const { mode, mic, voice } = get();
    const src = mode === "speaking" ? voice : mode === "listening" ? mic : null;
    const a = src?.read();
    for (let b = 0; b < BANDS; b++) {
      const target = a ? a.bands[b] : 0;
      energy[b] += (target - energy[b]) * (target > energy[b] ? 0.5 : 0.12);
    }
    const lvl = a ? a.level : 0;
    glow += (lvl - glow) * 0.2;
    onLevel?.(mode === "thinking" ? 0.35 + 0.15 * Math.sin(t * 2.4) : glow);
    const k = 0.08;
    modeMix = {
      listen: modeMix.listen + ((mode === "listening" || mode === "idle" ? 1 : 0) - modeMix.listen) * k,
      think: modeMix.think + ((mode === "thinking" ? 1 : 0) - modeMix.think) * k,
      speak: modeMix.speak + ((mode === "speaking" ? 1 : 0) - modeMix.speak) * k,
    };

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    const base = Math.min(w, h) * 0.26;
    ctx.lineWidth = 1;
    ctx.lineJoin = "round";

    for (let r = 0; r < RINGS; r++) {
      const rf = r / (RINGS - 1);
      const radius = base * (0.62 + rf * 0.55);
      // Colour: neutral white, tinted blue while speaking, Nemotron green while thinking.
      const alpha = 0.16 + (1 - Math.abs(rf - 0.5) * 2) * 0.5;
      const cr = Math.round(255 - 140 * modeMix.speak - 92 * modeMix.think);
      const cg = Math.round(255 - 70 * modeMix.speak - 41 * modeMix.think);
      const cb = Math.round(255 - 10 * modeMix.speak - 163 * modeMix.think);
      ctx.strokeStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(3)})`;
      ctx.beginPath();
      for (let p = 0; p <= POINTS; p++) {
        const th = (p / POINTS) * Math.PI * 2;
        // Mirror the bands around the circle so the shape stays symmetric.
        const u = Math.abs(((p / POINTS) * 2) % 2 - 1);
        const bf = u * (BANDS - 1);
        const i0 = Math.floor(bf), i1 = Math.min(BANDS - 1, i0 + 1);
        const e = energy[i0] + (energy[i1] - energy[i0]) * (bf - i0);
        const reactive = e * base * (0.22 + rf * 0.35) * (modeMix.listen + modeMix.speak);
        const wobble = Math.sin(th * (3 + r) + t * (0.6 + rf * 0.8) + r) * base * 0.012 * (1 + glow * 3);
        // Thinking: slow orbiting lobes that breathe on a fixed rhythm.
        const breath = 0.5 + 0.5 * Math.sin(t * 2.4 - rf * 1.6);
        const think = modeMix.think * base * (0.05 * Math.sin(th * 3 - t * 1.1 + rf * 2.2) + 0.035 * breath);
        const rr = radius + reactive + wobble + think;
        const x = cx + Math.cos(th) * rr, y = cy + Math.sin(th) * rr;
        if (p === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Orbiting particles while thinking.
    if (modeMix.think > 0.02) {
      ctx.fillStyle = `rgba(163,214,92,${(0.85 * modeMix.think).toFixed(3)})`;
      for (let i = 0; i < 3; i++) {
        const th = t * 1.3 + (i * Math.PI * 2) / 3;
        const rr = base * (1.25 + 0.04 * Math.sin(t * 2.4 + i));
        ctx.beginPath();
        ctx.arc(cx + Math.cos(th) * rr, cy + Math.sin(th) * rr, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  };
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); ro.disconnect(); };
}
