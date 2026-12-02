// Hero backdrop scene: one 10 s loop drawn on a 2D canvas, a pure function of time.
// Story: a patient letter is scanned, the NVIDIA-green orchestrator orb sends specialist orbs out,
// they land on a field of trial cards, the cards flip to verdicts (met with a check, excluded, not relevant),
// one card quotes its evidence, then the field dissolves in a ring from its centre and the loop starts again.
// Motion language measured on a reference hero (see the hh-hero board): typewriter captions with a block caret,
// a particle burst that builds a tile field, stochastic colour takeover with extrusion, ring dissolve, calm reset.

export const LOOP = 10; // seconds
export const STATIC_T = 6.9; // the frame shown for prefers-reduced-motion: every verdict and the evidence visible

export type Palette = {
  ink: string; paper: string; muted: string; line: string;
  orchestrator: string; triage: string; judge: string;
  met: string; excluded: string; mark: string;
  mono: string;
};

const N = 6; // 6 x 6 trial cards
type Tile = { i: number; j: number; land: number; flip: number; verdict: 0 | 1 | 2; dist: number; tint: string };
type Particle = { tile: number; t0: number; dur: number; lift: number; r: number; tint: string; bot: boolean };
type Caption = { at: number; text: string };

const CAPTIONS: Caption[] = [
  { at: 0.15, text: "Reading the patient letter." },
  { at: 1.75, text: "Specialists screen 36 trials." },
  { at: 4.2, text: "Every criterion: met or not." },
  { at: 6.0, text: "Quoting the evidence." },
];
const CHAR_MS = 0.03;
const BEST = 3 * N + 4; // index of the card that quotes its evidence (front-right of centre)

// Small deterministic PRNG so every loop and every client draws the same scene.
function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const prog = (t: number, a: number, d: number) => clamp01((t - a) / d);
const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeReveal = (x: number) => 1 - Math.pow(1 - x, 4); // close to cubic-bezier(0.22, 1, 0.36, 1)
const backOut = (x: number) => { const c = 1.7; return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2); };
const smooth = (a: number, b: number, x: number) => { const k = clamp01((x - a) / (b - a)); return k * k * (3 - 2 * k); };

export function buildScene(p: Palette) {
  const r = rng(12);
  const tiles: Tile[] = [];
  // Verdicts: a handful met, a few excluded, the rest not relevant. BEST is always met.
  const order = Array.from({ length: N * N }, (_, k) => k).sort(() => r() - 0.5);
  const verdictOf = new Map<number, 0 | 1 | 2>();
  order.forEach((k, idx) => verdictOf.set(k, idx < 8 ? 1 : idx < 14 ? 2 : 0));
  if (verdictOf.get(BEST) !== 1) { const swap = order.find((k) => verdictOf.get(k) === 1)!; verdictOf.set(swap, verdictOf.get(BEST)!); verdictOf.set(BEST, 1); }
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
    const k = i * N + j;
    const di = i - (N - 1) / 2, dj = j - (N - 1) / 2;
    tiles.push({ i, j, land: 0, flip: 4.25 + r() * 1.35, verdict: verdictOf.get(k)!, dist: Math.hypot(di, dj), tint: p.line });
  }
  // Particles: two per card, launched back-to-front with a short stagger, so the field builds like a wave.
  const parts: Particle[] = [];
  const launchOrder = tiles.map((_, k) => k).sort((a, b) => (tiles[a].i + tiles[a].j) - (tiles[b].i + tiles[b].j) || r() - 0.5);
  const tints = [p.triage, p.judge, p.orchestrator];
  launchOrder.forEach((k, idx) => {
    for (let c = 0; c < 2; c++) {
      const t0 = 1.55 + idx * 0.028 + c * 0.12 + r() * 0.08;
      const dur = 1.15 + r() * 0.35;
      // A few of the travellers are small helper bots (Nemotron 3.5 Lightning stand-ins, light and dark green); the rest are dots.
      const bot = c === 0 && idx % 7 === 3;
      parts.push({ tile: k, t0, dur, lift: 0.75 + r() * 0.5, r: bot ? 6.5 : 2.1 + r() * 1.6, tint: bot ? (idx % 14 === 3 ? p.triage : p.judge) : tints[(idx + c) % 3], bot });
      if (c === 0) tiles[k].land = t0 + dur;
    }
  });
  return { tiles, parts, p };
}

export type Scene = ReturnType<typeof buildScene>;

function typed(t: number) {
  // The active caption, typed in at CHAR_MS per character, faded to 40% just before the next one starts.
  let cur: Caption | null = null, next: Caption | null = null;
  for (let k = 0; k < CAPTIONS.length; k++) if (t >= CAPTIONS[k].at) { cur = CAPTIONS[k]; next = CAPTIONS[k + 1] ?? null; }
  if (!cur) return null;
  const n = Math.min(cur.text.length, Math.floor((t - cur.at) / CHAR_MS));
  const end = next ? next.at : 8.6;
  const alpha = 1 - 0.6 * prog(t, end - 0.35, 0.3) - (next ? 0 : 0.4 * prog(t, 8.6, 0.5)) ;
  const done = n >= cur.text.length;
  return { text: cur.text.slice(0, n), alpha: next ? alpha : Math.max(0, alpha), caret: !done || Math.floor(t * 2) % 2 === 0, gone: t > 9.4 };
}

/** Where things sit for a canvas `w` CSS px wide. Left zone: letter + orchestrator. Right zone: the trial field. */
export function layout(w: number) {
  const s = Math.max(0.72, Math.min(1, w / 1920));
  // Keep both zones clear of the centred headline (~740 px wide at most): letter half-width ~90, field half-width 6a.
  const clearL = w / 2 - 386 - 90 * s, clearR = w / 2 + 386 + 156 * s;
  const xL = Math.min(clearL, Math.max(150 * s, w * 0.135));
  const xR = Math.min(w - 156 * s - 20, Math.max(clearR, w * 0.865));
  const docY = 360 * s, fieldY = 292 * s;
  return { s, xL, xR, docY, fieldY, orbX: xL + 8 * s, orbY: docY - 128 * s };
}

/** Orchestrator presence at `t`: 0 hidden, 1 fully in (pops in with a back-out ease, leaves before the loop ends). */
export const orchestratorPop = (t: number) => backOut(prog(t, 1.05, 0.45)) * (1 - easeInOut(prog(t, 8.7, 0.6)));
/** The orchestrator is "thinking" while it reads and sends the swarm, idle (breathing, blinking) otherwise. */
export const orchestratorThinking = (t: number) => t >= 0.9 && t < 4.3;

/**
 * Draws frame `t` (seconds into the loop). w/h are CSS pixels; the context is already scaled for DPR.
 * With `bot`, the orchestrator itself is an HTML bot laid over the canvas, so only its pulse ring is drawn here.
 */
export function drawScene(ctx: CanvasRenderingContext2D, sc: Scene, t: number, w: number, h: number, bot = false) {
  const { tiles, parts, p } = sc;
  ctx.clearRect(0, 0, w, h);
  const { s, xL, xR, docY, fieldY, orbX, orbY } = layout(w);
  const a = 26 * s, b = 15 * s; // iso half-width / half-height of one card cell

  // ---------- Patient letter (isometric, lying flat like the reference's laptop) ----------
  const iso = (x: number, y: number, ox: number, oy: number) => [ox + (x - y) * 0.866, oy + (x + y) * 0.5] as const;
  const dw = 96 * s, dh = 124 * s;
  const ox = xL, oy = docY - 70 * s;
  ctx.save();
  ctx.lineJoin = "round";
  const c0 = iso(0, 0, ox, oy), c1 = iso(dw, 0, ox, oy), c2 = iso(dw, dh, ox, oy), c3 = iso(0, dh, ox, oy);
  // Soft shadow
  ctx.fillStyle = withAlpha(p.ink, 0.05);
  ctx.beginPath(); ctx.moveTo(c0[0] + 6 * s, c0[1] + 9 * s); ctx.lineTo(c1[0] + 6 * s, c1[1] + 9 * s); ctx.lineTo(c2[0] + 6 * s, c2[1] + 9 * s); ctx.lineTo(c3[0] + 6 * s, c3[1] + 9 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.strokeStyle = withAlpha(p.ink, 0.16);
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(...c0); ctx.lineTo(...c1); ctx.lineTo(...c2); ctx.lineTo(...c3); ctx.closePath(); ctx.fill(); ctx.stroke();
  // Text lines; the scanner marks each line in turn, then the marks fade at the end of the loop.
  const lines = [0.82, 0.64, 0.9, 0.55, 0.78, 0.7, 0.42];
  const unmark = 1 - prog(t, 8.9, 0.6);
  lines.forEach((len, k) => {
    const y = 18 * s + k * 14 * s;
    const l0 = iso(12 * s, y, ox, oy), l1 = iso(12 * s + (dw - 24 * s) * len, y, ox, oy);
    ctx.strokeStyle = withAlpha(p.ink, 0.18); ctx.lineWidth = 2.2 * s; ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(...l0); ctx.lineTo(...l1); ctx.stroke();
    const m = easeOut(prog(t, 0.35 + k * 0.16, 0.22)) * unmark;
    if (m > 0 && (k === 0 || k === 2 || k === 4)) {
      const mk = iso(12 * s + (dw - 24 * s) * len * m, y, ox, oy);
      ctx.strokeStyle = withAlpha(p.mark, 0.55); ctx.lineWidth = 6 * s;
      ctx.beginPath(); ctx.moveTo(...l0); ctx.lineTo(...mk); ctx.stroke();
    }
  });
  // Scan beam sweeping the letter once
  const sb = prog(t, 0.3, 1.2);
  if (sb > 0 && sb < 1) {
    const y = dh * easeInOut(sb);
    const s0 = iso(-4 * s, y, ox, oy), s1 = iso(dw + 4 * s, y, ox, oy);
    ctx.strokeStyle = withAlpha(p.orchestrator, 0.8 * Math.sin(sb * Math.PI)); ctx.lineWidth = 1.6 * s;
    ctx.beginPath(); ctx.moveTo(...s0); ctx.lineTo(...s1); ctx.stroke();
  }
  ctx.restore();

  // ---------- Orchestrator orb ----------
  const pop = orchestratorPop(t);
  const bob = bot ? 0 : Math.sin(t * 2.1) * 2.5 * s;
  if (pop > 0.001) {
    const R = (bot ? 20 : 15) * s * pop;
    // pulse rings as the swarm leaves
    for (const at of bot ? [1.45, 2.25] : [1.45]) {
      const pr = prog(t, at, 0.9);
      if (pr > 0 && pr < 1) { ctx.strokeStyle = withAlpha(p.orchestrator, 0.5 * (1 - pr)); ctx.lineWidth = 1.5 * s; ctx.beginPath(); ctx.arc(orbX, orbY + bob, R + 34 * s * easeOut(pr), 0, Math.PI * 2); ctx.stroke(); }
    }
    if (!bot) orb(ctx, orbX, orbY + bob, R, p.orchestrator, 0.5);
  }

  // ---------- Trial field ----------
  const cell = (i: number, j: number) => [xR + (i - j) * a, fieldY + (i + j) * b - (N - 1) * b] as const;
  const draw = [...tiles.keys()].sort((x, y) => (tiles[x].i + tiles[x].j) - (tiles[y].i + tiles[y].j));
  const dissolveAt = (tl: Tile) => 7.75 + tl.dist * 0.17;
  for (const k of draw) {
    const tl = tiles[k];
    const appear = easeReveal(prog(t, tl.land - 0.05, 0.35));
    if (appear <= 0) continue;
    const dz = prog(t, dissolveAt(tl), 0.45);
    const alpha = appear * (1 - dz);
    if (alpha <= 0.002) continue;
    const [cx, cy0] = cell(tl.i, tl.j);
    const fl = easeOut(prog(t, tl.flip, 0.45));
    const verdictColor = tl.verdict === 1 ? p.met : tl.verdict === 2 ? mix(p.paper, p.excluded, 0.8) : null;
    let height = 3 * s;
    if (tl.verdict === 1) height += 13 * s * backOut(fl);
    if (tl.verdict === 2) height += 3 * s * fl;
    if (k === BEST) height += 14 * s * easeOut(prog(t, 6.0, 0.5));
    const cy = cy0 - (1 - appear) * 14 * s + dz * 12 * s;
    const ga = 0.86; // gap between cards
    const top: [number, number][] = [[cx, cy - b * ga - height], [cx + a * ga, cy - height], [cx, cy + b * ga - height], [cx - a * ga, cy - height]];
    const fade = tl.verdict === 0 ? 1 - 0.45 * fl : 1;
    // side faces
    const sideL = verdictColor ? mix(p.paper, verdictColor, fl * 0.85) : p.paper;
    ctx.globalAlpha = alpha * fade;
    ctx.fillStyle = shade(sideL, -0.1);
    ctx.beginPath(); ctx.moveTo(...top[3]); ctx.lineTo(...top[2]); ctx.lineTo(top[2][0], top[2][1] + height); ctx.lineTo(top[3][0], top[3][1] + height); ctx.closePath(); ctx.fill();
    ctx.fillStyle = shade(sideL, -0.18);
    ctx.beginPath(); ctx.moveTo(...top[2]); ctx.lineTo(...top[1]); ctx.lineTo(top[1][0], top[1][1] + height); ctx.lineTo(top[2][0], top[2][1] + height); ctx.closePath(); ctx.fill();
    // top face
    ctx.fillStyle = verdictColor ? mix("#ffffff", verdictColor, fl) : "#ffffff";
    ctx.strokeStyle = withAlpha(p.ink, 0.14);
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(...top[0]); ctx.lineTo(...top[1]); ctx.lineTo(...top[2]); ctx.lineTo(...top[3]); ctx.closePath(); ctx.fill(); ctx.stroke();
    // card content: two text lines before the verdict, a check or a cross after it
    const cxT = cx, cyT = cy - height;
    if (fl < 1) {
      ctx.strokeStyle = withAlpha(p.ink, 0.22 * (1 - fl)); ctx.lineWidth = 1.2 * s;
      for (const off of [-3, 1.5]) { ctx.beginPath(); ctx.moveTo(cxT - 8 * s + off * 0.866 * s, cyT + off * 0.5 * s - 4 * s * 0.5); ctx.lineTo(cxT + 6 * s + off * 0.866 * s, cyT + off * 0.5 * s + 3 * s * 0.5); ctx.stroke(); }
    }
    if (tl.verdict === 1 && fl > 0) {
      // isometric check on the top face
      const ck = prog(t, tl.flip + 0.15, 0.3);
      // drawn in screen space, flattened to the card's iso aspect
      const P = (x: number, y: number) => [cxT + x * s, cyT + y * s] as const;
      const pts = [P(-6, 0), P(-2, 2.6), P(6.5, -2.8)];
      ctx.strokeStyle = withAlpha("#ffffff", 0.95); ctx.lineWidth = 2 * s; ctx.lineCap = "round"; ctx.lineJoin = "round";
      strokePartial(ctx, pts, easeOut(ck));
    }
    if (tl.verdict === 2 && fl > 0.3) {
      const P = (x: number, y: number) => [cxT + x * s, cyT + y * s] as const;
      ctx.strokeStyle = withAlpha("#ffffff", 0.9 * fl); ctx.lineWidth = 1.5 * s; ctx.lineCap = "round";
      ctx.beginPath(); ctx.moveTo(...P(-4.5, -2.6)); ctx.lineTo(...P(4.5, 2.6)); ctx.moveTo(...P(4.5, -2.6)); ctx.lineTo(...P(-4.5, 2.6)); ctx.stroke();
    }
    // landing ping
    const ping = prog(t, tl.land, 0.5);
    if (ping > 0 && ping < 1) {
      ctx.globalAlpha = (1 - ping) * 0.5;
      ctx.strokeStyle = p.orchestrator; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.ellipse(cx, cy - height, a * (0.5 + ping * 0.8), b * (0.5 + ping * 0.8), 0, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }
  // Field glow once the met cards rise (the reference's lime bloom, in NVIDIA green and much quieter)
  const glow = smooth(4.3, 5.8, t) * (1 - smooth(7.7, 8.8, t));
  if (glow > 0) {
    const g = ctx.createRadialGradient(xR, fieldY, 0, xR, fieldY, 190 * s);
    g.addColorStop(0, withAlpha(p.orchestrator, 0.13 * glow)); g.addColorStop(1, withAlpha(p.orchestrator, 0));
    ctx.globalCompositeOperation = "multiply";
    ctx.fillStyle = g; ctx.fillRect(xR - 200 * s, fieldY - 200 * s, 400 * s, 400 * s);
    ctx.globalCompositeOperation = "source-over";
  }

  // ---------- Swarm ----------
  const cxMid = w / 2;
  for (const pt of parts) {
    const u = (t - pt.t0) / pt.dur;
    if (u <= 0 || u >= 1.02) continue;
    const tl = tiles[pt.tile];
    const [tx, ty] = cell(tl.i, tl.j);
    const sx = orbX, sy = orbY + bob;
    const peak = Math.min(sy, ty) - (150 + 60 * pt.lift) * s;
    const q1x = sx + (tx - sx) * 0.2, q1y = peak, q2x = sx + (tx - sx) * 0.8, q2y = peak + 10 * s;
    for (let g = 4; g >= 0; g--) {
      const uu = clamp01(u - g * 0.022);
      if (uu <= 0) continue;
      const e = easeInOut(uu);
      const x = bez(sx, q1x, q2x, tx, e), y = bez(sy, q1y, q2y, ty - 3 * s, e);
      // quieter while crossing behind the headline
      const centre = 0.3 + 0.7 * smooth(w * 0.16, w * 0.3, Math.abs(x - cxMid));
      const al = (g === 0 ? 0.95 : 0.32 / g) * centre * (u > 0.96 ? (1.02 - u) / 0.06 : 1);
      if (g === 0) { if (pt.bot) miniBot(ctx, x, y, pt.r * s, pt.tint, al, x < tx); else orb(ctx, x, y, pt.r * s, pt.tint, al); }
      else if (pt.bot) continue;
      else { ctx.globalAlpha = al; ctx.fillStyle = pt.tint; ctx.beginPath(); ctx.arc(x, y, pt.r * s * (1 - g * 0.15), 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1; }
    }
  }

  // ---------- Evidence callout under the field ----------
  const ev = easeReveal(prog(t, 6.05, 0.5)) * (1 - prog(t, 7.6, 0.4));
  if (ev > 0) {
    const bw = 236 * s, bh = 62 * s;
    const bx = xR - bw / 2, by = fieldY + (N - 1) * b + 46 * s + (1 - ev) * 10 * s;
    ctx.globalAlpha = ev;
    ctx.fillStyle = "#ffffff"; ctx.strokeStyle = withAlpha(p.ink, 0.12); ctx.lineWidth = 1;
    roundRect(ctx, bx, by, bw, bh, 8 * s); ctx.fill(); ctx.stroke();
    ctx.font = `500 ${11.5 * s}px ${p.mono}`;
    ctx.fillStyle = p.ink; ctx.textBaseline = "alphabetic";
    ctx.fillText("Age 18 or older", bx + 12 * s, by + 22 * s);
    // Met chip
    const chipW = 44 * s;
    ctx.fillStyle = withAlpha(p.met, 0.14); roundRect(ctx, bx + bw - chipW - 10 * s, by + 10 * s, chipW, 17 * s, 8.5 * s); ctx.fill();
    ctx.fillStyle = p.met; ctx.font = `600 ${10 * s}px ${p.mono}`; ctx.fillText("✓ Met", bx + bw - chipW - 3 * s, by + 22 * s);
    // quoted evidence with a marker sweep
    const q = "“A 47-year-old man”";
    ctx.font = `italic ${11.5 * s}px ${p.mono}`;
    const qw = ctx.measureText(q).width;
    const sweep = easeOut(prog(t, 6.45, 0.45));
    ctx.fillStyle = withAlpha(p.mark, 0.5); ctx.fillRect(bx + 10 * s, by + 37 * s, (qw + 4 * s) * sweep, 16 * s);
    ctx.fillStyle = p.muted; ctx.fillText(q, bx + 12 * s, by + 49 * s);
    ctx.globalAlpha = 1;
  }

  // ---------- Caption (typewriter with block caret), under the letter ----------
  const cap = typed(t);
  if (cap && !cap.gone) {
    ctx.font = `${12.5 * s}px ${p.mono}`;
    ctx.textBaseline = "alphabetic"; ctx.textAlign = "left";
    const full = CAPTIONS.find((c) => c.text.startsWith(cap.text))?.text ?? cap.text;
    const fw = ctx.measureText(full).width;
    const tx = xL - 12 * s - fw / 2, ty = docY + 76 * s;
    ctx.globalAlpha = cap.alpha;
    ctx.fillStyle = p.muted; ctx.fillText(cap.text, tx, ty);
    if (cap.caret) { const cw = ctx.measureText(cap.text).width; ctx.fillStyle = p.orchestrator; ctx.fillRect(tx + cw + 2 * s, ty - 10 * s, 6.5 * s, 12 * s); }
    ctx.globalAlpha = 1;
  }
}

function orb(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, tint: string, alpha: number) {
  // Glass-and-light orb, after the app's Orb component: white highlight top-left, tint body, darker rim, soft glow.
  ctx.globalAlpha = alpha;
  const glow = ctx.createRadialGradient(x, y, R * 0.4, x, y, R * 2.4);
  glow.addColorStop(0, withAlpha(tint, 0.28)); glow.addColorStop(1, withAlpha(tint, 0));
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, R * 2.4, 0, Math.PI * 2); ctx.fill();
  const g = ctx.createRadialGradient(x - R * 0.32, y - R * 0.44, 0, x, y, R);
  g.addColorStop(0, "#ffffff"); g.addColorStop(0.22, mix("#ffffff", tint, 0.35)); g.addColorStop(0.62, tint); g.addColorStop(1, shade(tint, -0.3));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, R, 0, Math.PI * 2); ctx.fill();
  ctx.globalAlpha = 1;
}

function miniBot(ctx: CanvasRenderingContext2D, x: number, y: number, R: number, tint: string, alpha: number, right: boolean) {
  // A tiny helper bot in flight, after the agent-bot avatars: rounded body in the family colour, two dark eyes
  // glancing the way it flies. Generic bot, no face.
  ctx.globalAlpha = alpha;
  const glow = ctx.createRadialGradient(x, y, R * 0.3, x, y, R * 2);
  glow.addColorStop(0, withAlpha(tint, 0.25)); glow.addColorStop(1, withAlpha(tint, 0));
  ctx.fillStyle = glow; ctx.beginPath(); ctx.arc(x, y, R * 2, 0, Math.PI * 2); ctx.fill();
  const g = ctx.createLinearGradient(x, y - R, x, y + R);
  g.addColorStop(0, mix("#ffffff", tint, 0.7)); g.addColorStop(1, shade(tint, -0.2));
  ctx.fillStyle = g; roundRect(ctx, x - R, y - R * 0.92, R * 2, R * 1.84, R * 0.62); ctx.fill();
  ctx.fillStyle = shade(tint, -0.78);
  const dx = right ? R * 0.14 : -R * 0.14;
  for (const ex of [-0.34, 0.34]) { ctx.beginPath(); ctx.ellipse(x + ex * R + dx, y - R * 0.05, R * 0.13, R * 0.22, 0, 0, Math.PI * 2); ctx.fill(); }
  // Hard hat, as the agent-bot triage accessory: yellow dome with a brim
  ctx.fillStyle = "#f6c21c";
  ctx.beginPath(); ctx.ellipse(x, y - R * 0.78, R * 0.72, R * 0.62, 0, Math.PI, 0); ctx.fill();
  ctx.fillStyle = "#e8ac00";
  roundRect(ctx, x - R * 0.95, y - R * 0.84, R * 1.9, R * 0.22, R * 0.1); ctx.fill();
  ctx.globalAlpha = 1;
}

function strokePartial(ctx: CanvasRenderingContext2D, pts: readonly (readonly [number, number])[], k: number) {
  const segs = pts.length - 1;
  const lens = Array.from({ length: segs }, (_, i) => Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]));
  let left = lens.reduce((x, y) => x + y, 0) * k;
  ctx.beginPath(); ctx.moveTo(...pts[0]);
  for (let i = 0; i < segs && left > 0; i++) {
    const f = Math.min(1, left / lens[i]);
    ctx.lineTo(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * f, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * f);
    left -= lens[i];
  }
  ctx.stroke();
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

const bez = (a: number, b: number, c: number, d: number, t: number) => { const m = 1 - t; return m * m * m * a + 3 * m * m * t * b + 3 * m * t * t * c + t * t * t * d; };

function hex(c: string): [number, number, number] {
  if (c.startsWith("rgb")) { const m = c.slice(c.indexOf("(") + 1, -1).split(",").map(Number); return [m[0], m[1], m[2]]; }
  const h = c.trim().replace("#", "");
  const f = h.length === 3 ? h.split("").map((x) => x + x).join("") : h.slice(0, 6);
  const n = parseInt(f, 16);
  return Number.isNaN(n) ? [26, 22, 20] : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function withAlpha(c: string, a: number) { const [r, g, b] = hex(c); return `rgba(${r},${g},${b},${a})`; }
function mix(c1: string, c2: string, k: number) { const A = hex(c1), B = hex(c2); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * k)).join(",")})`; }
function shade(c: string, k: number) {
  const m = hex(c);
  return `rgb(${m.map((v) => Math.round(k < 0 ? v * (1 + k) : v + (255 - v) * k)).join(",")})`;
}
