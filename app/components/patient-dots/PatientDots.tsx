"use client";
import type { MatchCriterion } from "@/engine";
import { StatusIcon } from "@/app/components/ui";
import s from "./dots.module.css";

/**
 * Patient visualization in the "dots" style: one dot per criterion of a trial, met / violated / unclear.
 * Each dot carries its own shape (check, cross, question mark), so the status never depends on colour alone.
 * Look is provisional until the captain's reference screenshot; only this file needs to change for it.
 */

type Status = MatchCriterion["status"];
const ORDER: Status[] = ["met", "violated", "unclear"];
const FILL: Record<Status, string> = { met: "bg-met", violated: "bg-viol", unclear: "bg-unc" };

export function criteriaSummary(criteria: MatchCriterion[]) {
  const n = (k: Status) => criteria.filter((c) => c.status === k).length;
  return `${criteria.length} criteria: ${ORDER.map((k) => `${n(k)} ${k}`).join(", ")}`;
}

function Dot({ c, i, size }: { c: MatchCriterion; i: number; size: "sm" | "md" }) {
  return (
    <span
      title={`${c.kind === "inclusion" ? "Inclusion" : "Exclusion"}, ${c.status}: ${c.text}`}
      className={`${s.dot} inline-flex shrink-0 items-center justify-center rounded-full text-white ${size === "sm" ? "h-4 w-4" : "h-5 w-5"} ${FILL[c.status]}`}
      style={{ animationDelay: `${Math.min(i, 40) * 35}ms` }}
    >
      <StatusIcon status={c.status} size={size === "sm" ? 10 : 13} />
    </span>
  );
}

/** One dot per criterion, inclusion criteria first, then exclusion criteria after a thin divider. */
export function CriterionDots({ criteria, size = "md" }: { criteria: MatchCriterion[]; size?: "sm" | "md" }) {
  if (!criteria.length) return <span className="text-[0.85rem] text-muted">No criteria checked</span>;
  const inc = criteria.filter((c) => c.kind === "inclusion");
  const exc = criteria.filter((c) => c.kind === "exclusion");
  return (
    <span role="img" aria-label={criteriaSummary(criteria)} className="inline-flex flex-wrap items-center gap-1">
      {inc.map((c, i) => <Dot key={`i${i}`} c={c} i={i} size={size} />)}
      {inc.length > 0 && exc.length > 0 && <span aria-hidden className="mx-1 h-4 w-px bg-line-strong" />}
      {exc.map((c, i) => <Dot key={`e${i}`} c={c} i={inc.length + i} size={size} />)}
    </span>
  );
}

/** Legend with the same shapes, so the dots read without colour. */
export function CriterionLegend() {
  return (
    <span className="inline-flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.85rem] text-muted">
      {ORDER.map((k) => (
        <span key={k} className="inline-flex items-center gap-1.5">
          <span aria-hidden className={`inline-flex h-4 w-4 items-center justify-center rounded-full text-white ${FILL[k]}`}><StatusIcon status={k} size={10} /></span>
          Criterion {k}
        </span>
      ))}
      <span className="inline-flex items-center gap-1.5"><span aria-hidden className="h-4 w-px bg-line-strong" />Inclusion, then exclusion</span>
    </span>
  );
}
