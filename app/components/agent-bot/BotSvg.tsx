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

/**
 * Job accessories, drawn in the same vector style as the bot: one outline weight (INK, 2.2 units), flat fills with a
 * soft top-left highlight, never tinted by the bot's colour. Readable from 24 px.
 * quiff + glasses = the orchestrator (stylised hair and half-rim glasses, a generic bot, no person's likeness);
 * hardHat = the triage specialist (worker); judgeWig = the eligibility judge.
 */
export type BotAccessory = "quiff" | "glasses" | "hardHat" | "judgeWig";
const INK = "#23262f";
const SW = 2.2;

export function BotAccessories({ accessories, detail = 1 }: { accessories: BotAccessory[]; detail?: number }) {
  if (!accessories.length) return null;
  const sw = (SW * (1 + (1 - detail) * 0.5)).toFixed(2); // a touch heavier when small, like the eyes
  const dx = 7.4 * (1 + (1 - detail) * 0.25); // same eye spacing as BotEyes
  const y = CY - 1;
  return (
    <g strokeLinejoin="round" strokeLinecap="round">
      {accessories.includes("judgeWig") && (
        <g stroke={INK} strokeWidth={sw}>
          {/* side curls (three rolls each side) behind the cap */}
          {[0, 1, 2].map((i) => (
            <g key={i}>
              <circle cx={20.5} cy={33 + i * 8.5} r={5.4} fill="#f3f1ea" />
              <circle cx={79.5} cy={33 + i * 8.5} r={5.4} fill="#f3f1ea" />
            </g>
          ))}
          <path d="M22 35 C20 13 80 13 78 35 C70 29 30 29 22 35 Z" fill="#f7f5ef" />
          <path d="M33 22 C40 18 46 17 52 17" fill="none" stroke="#ffffff" strokeWidth={sw} opacity="0.9" />
          <path d="M36 30.5 C44 28.5 56 28.5 64 30.5" fill="none" stroke="#cfcabd" strokeWidth={(Number(sw) * 0.8).toFixed(2)} />
        </g>
      )}
      {accessories.includes("hardHat") && (
        <g stroke={INK} strokeWidth={sw}>
          <path d="M27 31 C27 9 73 9 73 31 Z" fill="#f6c21c" />
          <rect x="17" y="29.5" width="66" height="6.5" rx="3.25" fill="#e8ac00" />
          <path d="M50 12.5 L50 30" fill="none" />
          <path d="M34 22 C35 17 39 14 44 13" fill="none" stroke="#fff4c2" strokeWidth={sw} />
        </g>
      )}
      {accessories.includes("quiff") && (
        <g stroke={INK} strokeWidth={sw}>
          {/* swept-back silver-grey hair: a soft cap with a lifted front wave, combed towards the back */}
          {/* hair mass with a wavy hairline (scalloped lower edge), swept to the back (right) */}
          <path d="M21 38 C17 24 26 12 42 10 C58 8 74 12 80 25 C82 30 81 35 79 38 C76 33 71 30 65 30 C61 26 55 25 50 27 C45 24 39 25 35 29 C29 30 24 33 21 38 Z" fill="#b9bfc9" />
          {/* the lifted front wave (quiff), lighter where the light hits */}
          <path d="M25 27 C22 14 34 3 52 5 C45 8 41 13 40 20 C36 20 30 23 25 27 Z" fill="#e3e6ec" />
          {/* combed-back strands */}
          <g fill="none" stroke="#8b929e" strokeWidth={(Number(sw) * 0.75).toFixed(2)}>
            <path d="M41 13 C53 9 67 12 77 22" />
            <path d="M44 19 C55 16 66 19 75 28" />
            <path d="M33 24 C38 21 43 20 48 21" />
          </g>
        </g>
      )}
      {accessories.includes("glasses") && (
        <g fill="none" strokeLinecap="round">
          {/* half-rim glasses: a dark brow bar over each eye, faint lower rim, bridge and temples */}
          {[CX - dx, CX + dx].map((ex, i) => (
            <g key={i}>
              <path d={`M${(ex - 8.2).toFixed(2)} ${(y - 2.5).toFixed(2)} Q ${ex.toFixed(2)} ${(y - 5.5).toFixed(2)} ${(ex + 8.2).toFixed(2)} ${(y - 2.5).toFixed(2)}`} stroke="#15171c" strokeWidth={(Number(sw) * 1.7).toFixed(2)} />
              <path d={`M${(ex - 8).toFixed(2)} ${(y - 1.5).toFixed(2)} Q ${(ex - 7.5).toFixed(2)} ${(y + 8).toFixed(2)} ${ex.toFixed(2)} ${(y + 8).toFixed(2)} Q ${(ex + 7.5).toFixed(2)} ${(y + 8).toFixed(2)} ${(ex + 8).toFixed(2)} ${(y - 1.5).toFixed(2)}`} stroke="#15171c" strokeOpacity="0.6" strokeWidth={(Number(sw) * 0.7).toFixed(2)} fill="rgba(255,255,255,0.14)" />
            </g>
          ))}
          <path d={`M${(CX - dx + 8.2).toFixed(2)} ${(y - 2.8).toFixed(2)} Q ${CX} ${(y - 5).toFixed(2)} ${(CX + dx - 8.2).toFixed(2)} ${(y - 2.8).toFixed(2)}`} stroke="#15171c" strokeWidth={sw} />
          <path d={`M${(CX - dx - 8.2).toFixed(2)} ${(y - 2.5).toFixed(2)} L 21 ${(y - 4).toFixed(2)}`} stroke="#15171c" strokeWidth={sw} />
          <path d={`M${(CX + dx + 8.2).toFixed(2)} ${(y - 2.5).toFixed(2)} L 79 ${(y - 4).toFixed(2)}`} stroke="#15171c" strokeWidth={sw} />
        </g>
      )}
    </g>
  );
}

/** One self-contained SVG (shadow + body + eyes + accessories + optional "?"), for static exports and SSR-only places. */
export function StaticBot({ size, accessories = [], ...look }: BotLook & { size: number; accessories?: BotAccessory[] }) {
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
      <BotAccessories accessories={accessories} detail={detailFor(size)} />
      {state === "disagree" && (
        <g>
          <circle cx={83} cy={22} r={11} fill="#ffffff" stroke={botShades(botColor(look.family, "disagree")).deep} strokeWidth="2" />
          <text x={83} y={27.5} textAnchor="middle" fontSize="15" fontWeight="700" fontFamily="system-ui, sans-serif" fill="#8a5600">?</text>
        </g>
      )}
    </svg>
  );
}
