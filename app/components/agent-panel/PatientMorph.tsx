"use client";
import { useMemo } from "react";
import type { MatchCriterion, MatchResult } from "@/engine";
import { StippleMorph, patient, useStipple, type StippleShape } from "@/app/components/stipple-morph";

/** Saturated tones (the morph keeps saturated pixels' own colour): met green, blocking red, unclear amber. */
const TONE = { met: "#76b900", violated: "#e0654a", unclear: "#e8b84a" } as const;
const INK = { ink: "#e9e4da" };
const MAX = 16;
// The canvas is a 3:2 box; geometry in those units so the tooltip targets line up with the drawn dots.
const AW = 3, AH = 2;

function grid(n: number) {
  const cols = Math.min(n, n > 9 ? 4 : 3), rows = Math.ceil(n / cols);
  const cell = Math.min(AW / (cols + 1), AH / (rows + 1));
  const ox = (AW - cols * cell) / 2 + cell / 2, oy = (AH - rows * cell) / 2 + cell / 2;
  return { at: (i: number) => ({ x: ox + (i % cols) * cell, y: oy + Math.floor(i / cols) * cell }), r: cell * 0.34 };
}

const label = (c: MatchCriterion) =>
  `${c.status === "met" ? "Met" : c.status === "violated" ? "Blocking" : "Unclear"} (${c.kind}): ${c.text}`;

/**
 * MATCHLAB_STIPPLE: a neutral fictional patient silhouette (no face) morphs into the top hit's criterion dots.
 * Each dot has a tooltip with its criterion. Renders nothing with the flag off or without criteria.
 */
export default function PatientMorph({ result }: { result?: MatchResult | null }) {
  const on = useStipple();
  const top = result?.trials.find((t) => t.verdict !== "not_relevant" && t.criteria.length) ?? result?.trials.find((t) => t.criteria.length);
  const crit = useMemo(() => (top?.criteria ?? []).slice(0, MAX), [top]);
  const g = useMemo(() => grid(Math.max(1, crit.length)), [crit.length]);
  const shapes = useMemo<StippleShape[]>(() => [
    patient,
    (c, w, h) => {
      const k = w / AW;
      crit.forEach((cr, i) => {
        const p = g.at(i);
        c.fillStyle = TONE[cr.status];
        c.beginPath(); c.arc(p.x * k, p.y * (h / AH), g.r * k, 0, Math.PI * 2); c.fill();
      });
    },
  ], [crit, g]);
  if (!on || !top || !crit.length) return null;
  return (
    <figure>
      <div className="overflow-hidden rounded-[18px] bg-[#1a1614] p-[8px] shadow-[0_8px_24px_rgb(0_0_0/0.18)]">
        <div className="relative aspect-[3/2] w-full">
          <StippleMorph key={top.nctId} shapes={shapes} palette={INK} loop={false} duration={1600} hold={900} dots={2200} ariaLabel={`Patient to the criteria of ${top.nctId}`} />
          {crit.map((c, i) => {
            const p = g.at(i);
            return (
              <span
                key={i}
                title={label(c)}
                aria-label={label(c)}
                className="absolute rounded-full"
                style={{ left: `${((p.x - g.r) / AW) * 100}%`, top: `${((p.y - g.r) / AH) * 100}%`, width: `${((2 * g.r) / AW) * 100}%`, height: `${((2 * g.r) / AH) * 100}%` }}
              />
            );
          })}
        </div>
      </div>
      <figcaption className="mt-[8px] text-center text-[13.5px] text-[var(--ac-sub)]">
        Top hit {top.nctId}: <span style={{ color: TONE.met }}>met</span> · <span style={{ color: TONE.violated }}>blocking</span> · <span style={{ color: "#b8860b" }}>unclear</span>
      </figcaption>
    </figure>
  );
}
