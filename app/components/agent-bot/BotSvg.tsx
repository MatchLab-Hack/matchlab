/**
 * The bot drawing as plain SVG parts (no CSS import, no client hooks besides useId), so the app component and the
 * static export script (renderToStaticMarkup) draw exactly the same bot. Coordinates live in a 100 x 100 box.
 */
import { useId } from "react";
import { BOT_FAMILIES, botColor, botShades, type BotFamilyId, type BotShape, type BotState, type BotTone } from "./tokens";

export const CX = 50, CY = 52, R = 33;

/** Polar radius of each silhouette (theta = 0 points right, -pi/2 up; SVG y grows down). */
function radius(shape: BotShape, t: number): number {
  switch (shape) {
    case "squircle": { const n = 3.4; return R * 0.97 / Math.pow(Math.pow(Math.abs(Math.cos(t)), n) + Math.pow(Math.abs(Math.sin(t)), n), 1 / n); }
    case "flower": return R * (1 + 0.085 * Math.cos(5 * (t + Math.PI / 2)));
    case "trefoil": return R * (1 + 0.1 * Math.cos(3 * (t + Math.PI / 2)));
    case "burst": return R * (1 + 0.055 * Math.cos(8 * t));
    case "egg": return R * (1 - 0.045 * Math.cos(2 * t)) * (1 + 0.03 * Math.sin(t));
    case "drop": return R * 0.94 * (1 + 0.24 * Math.pow(Math.max(0, -Math.sin(t)), 6));
  }
}

const SHAPE_CACHE = new Map<BotShape, string>();
/** Smooth closed outline (Catmull-Rom through 48 polar samples, as cubic Beziers). */
export function bodyPath(shape: BotShape): string {
  const hit = SHAPE_CACHE.get(shape);
  if (hit) return hit;
  const N = 48;
  const pts = Array.from({ length: N }, (_, i) => {
    const t = -Math.PI / 2 + (i / N) * Math.PI * 2;
    const r = radius(shape, t);
    return [CX + Math.cos(t) * r, CY + Math.sin(t) * r];
  });
  const f = (v: number) => v.toFixed(2);
  let d = `M${f(pts[0][0])} ${f(pts[0][1])}`;
  for (let i = 0; i < N; i++) {
    const [p0, p1, p2, p3] = [pts[(i - 1 + N) % N], pts[i], pts[(i + 1) % N], pts[(i + 2) % N]];
    d += `C${f(p1[0] + (p2[0] - p0[0]) / 6)} ${f(p1[1] + (p2[1] - p0[1]) / 6)} ${f(p2[0] - (p3[0] - p1[0]) / 6)} ${f(p2[1] - (p3[1] - p1[1]) / 6)} ${f(p2[0])} ${f(p2[1])}`;
  }
  d += "Z";
  SHAPE_CACHE.set(shape, d);
  return d;
}

export function hashSeed(seed: string | number | undefined): number {
  const s = String(seed ?? "");
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return Math.abs(h) % 997;
}

export interface BotLook {
  family: BotFamilyId;
  state?: BotState;
  tone?: BotTone;
  seed?: string | number;
  /** Fur strength 0..1 (fuzzy edge + fibres). Smaller bots need less, or they look muddy. */
  detail?: number;
}

/** Fur strength for a rendered size in px: full from 96 px, about half at 28 px. */
export const detailFor = (size: number) => Math.max(0.35, Math.min(1, (size - 8) / 88));

/** Done bots with a "not relevant" or failed outcome doze off (closed eyes); everyone else is awake. */
export const isAsleep = (state: BotState, tone?: BotTone) => state === "done" && (tone === "notRelevant" || tone === "error");

/** The plush body: matte felt with a fuzzy edge and fine fibres, lit from the top left. */
export function BotBody({ family, state = "idle", tone, seed, detail = 1 }: BotLook) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const fam = BOT_FAMILIES[family];
  const c = botShades(botColor(family, state, tone));
  const s = hashSeed(seed ?? family);
  const d = bodyPath(fam.shape);
  return (
    <>
      <defs>
        <radialGradient id={`${uid}l`} cx="0.36" cy="0.28" r="0.82">
          <stop offset="0" stopColor={c.light} />
          <stop offset="0.5" stopColor={c.base} />
          <stop offset="1" stopColor={c.deep} />
        </radialGradient>
        <radialGradient id={`${uid}s`} cx="0.5" cy="1.02" r="0.62">
          <stop offset="0" stopColor="#000" stopOpacity="0.2" />
          <stop offset="1" stopColor="#000" stopOpacity="0" />
        </radialGradient>
        <filter id={`${uid}f`} x="-15%" y="-15%" width="130%" height="130%" colorInterpolationFilters="sRGB">
          <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed={s} result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale={(2.6 * detail).toFixed(2)} xChannelSelector="R" yChannelSelector="G" result="raw" />
          <feGaussianBlur in="raw" stdDeviation="0.35" result="d" />
          <feTurbulence type="fractalNoise" baseFrequency="1.4" numOctaves="2" seed={s + 7} result="t" />
          <feColorMatrix in="t" type="matrix" values={`0 0 0 0 0  0 0 0 0 0  0 0 0 0 0  ${(0.6 * detail).toFixed(3)} 0 0 0 ${(-0.27 * detail).toFixed(3)}`} result="dk" />
          <feComposite in="dk" in2="d" operator="in" result="dark" />
          <feColorMatrix in="t" type="matrix" values={`0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 ${(0.5 * detail).toFixed(3)} 0 0 ${(-0.27 * detail).toFixed(3)}`} result="lt" />
          <feComposite in="lt" in2="d" operator="in" result="lite" />
          <feMerge><feMergeNode in="d" /><feMergeNode in="dark" /><feMergeNode in="lite" /></feMerge>
        </filter>
      </defs>
      <g filter={`url(#${uid}f)`}>
        <path d={d} fill={`url(#${uid}l)`} />
        <path d={d} fill={`url(#${uid}s)`} />
      </g>
    </>
  );
}

/** Two dark oval eyes (closed curves when asleep). Class names let the app animate them; static exports ignore them. */
export function BotEyes({ family, state = "idle", tone, detail = 1 }: BotLook) {
  const fam = BOT_FAMILIES[family];
  const eye = state === "disagree" ? "#3a2600" : fam.eye;
  const y = CY - 1;
  // small bots get relatively larger, wider-set eyes so they still read at 28 px
  const k = 1 + (1 - detail) * 0.45;
  const dx = 7.4 * (1 + (1 - detail) * 0.25);
  if (isAsleep(state, tone)) {
    const w = 3.6 * k;
    return (
      <g className="ab-eyes" fill="none" stroke={eye} strokeWidth={(2.6 * k).toFixed(2)} strokeLinecap="round">
        <path d={`M${(CX - dx - w).toFixed(2)} ${y + 1} q ${w.toFixed(2)} ${(3 * k).toFixed(2)} ${(2 * w).toFixed(2)} 0`} />
        <path d={`M${(CX + dx - w).toFixed(2)} ${y + 1} q ${w.toFixed(2)} ${(3 * k).toFixed(2)} ${(2 * w).toFixed(2)} 0`} />
      </g>
    );
  }
  return (
    <g className="ab-eyes" fill={eye}>
      <ellipse className="ab-eye" cx={(CX - dx).toFixed(2)} cy={y} rx={(3.9 * k).toFixed(2)} ry={(5.3 * k).toFixed(2)} />
      <ellipse className="ab-eye" cx={(CX + dx).toFixed(2)} cy={y} rx={(3.9 * k).toFixed(2)} ry={(5.3 * k).toFixed(2)} />
    </g>
  );
}

/** One self-contained SVG (shadow + body + eyes + optional "?"), for static exports and SSR-only places. */
export function StaticBot({ size, ...look }: BotLook & { size: number }) {
  const state = look.state ?? "idle";
  return (
    <svg xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 100 100" role="img" aria-label={`${BOT_FAMILIES[look.family].label} bot`}>
      <defs>
        <radialGradient id="shadow" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="#141828" stopOpacity="0.3" />
          <stop offset="1" stopColor="#141828" stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse cx={CX} cy={91} rx={27} ry={5} fill="url(#shadow)" />
      <BotBody detail={detailFor(size)} {...look} />
      <BotEyes detail={detailFor(size)} {...look} />
      {state === "disagree" && (
        <g>
          <circle cx={83} cy={22} r={11} fill="#ffffff" stroke={botShades(botColor(look.family, "disagree")).deep} strokeWidth="2" />
          <text x={83} y={27.5} textAnchor="middle" fontSize="15" fontWeight="700" fontFamily="system-ui, sans-serif" fill="#8a5600">?</text>
        </g>
      )}
    </svg>
  );
}
