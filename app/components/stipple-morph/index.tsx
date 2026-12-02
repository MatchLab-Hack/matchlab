"use client";
/**
 * MATCHLAB_STIPPLE=on|off (default off): the stipple morph shown while the agent reads a document.
 * Read once per page from /api/stipple, like MATCHLAB_BOTS. Mount: `<StippleReading active={readingDocument} />`.
 */
import { useEffect, useState } from "react";
import StippleMorph from "./StippleMorph";
import { MATCHLAB_SHAPES } from "./shapes";

export { default as StippleMorph } from "./StippleMorph";
export type { StippleShape, StippleMorphProps } from "./StippleMorph";
export { MATCHLAB_SHAPES, documentPage, patient, criterionGrid } from "./shapes";

let flag: Promise<boolean> | null = null;
const load = () => (flag ??= fetch("/api/stipple").then((r) => (r.ok ? r.json() : { on: false })).then((d: { on?: boolean }) => !!d.on).catch(() => false));

export function useStipple(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => { let live = true; load().then((v) => { if (live) setOn(v); }); return () => { live = false; }; }, []);
  return on;
}

/** Document -> patient -> criterion dots, only while `active` and only with the flag on; renders nothing otherwise. */
export function StippleReading({ active, className = "h-56 w-full" }: { active: boolean; className?: string }) {
  const on = useStipple();
  if (!on || !active) return null;
  return (
    <div className={className}>
      <StippleMorph shapes={MATCHLAB_SHAPES} ariaLabel="Reading the document: page, patient, criteria" />
    </div>
  );
}
