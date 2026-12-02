"use client";
import type { MatchCriterion, MatchResult, MatchTrial } from "@/engine";
import s from "./dots.module.css";

/**
 * Patient visualization in a dot style: one dot per patient (PatientDots) or per criterion (CriterionDots).
 * Placeholder look until the captain's reference screenshot arrives; colours follow the app tokens.
 */

export type DotVerdict = MatchTrial["verdict"] | "error";
export type PatientDot = { id: string; state: "queued" | "running" | "done" | "error"; verdict?: DotVerdict; hint?: string };

const FILL: Record<DotVerdict, string> = {
  eligible: "bg-met",
  excluded: "bg-viol",
  not_relevant: "bg-muted/45",
  error: "bg-unc",
};
const NAME: Record<DotVerdict, string> = { eligible: "Eligible match", excluded: "Excluded only", not_relevant: "No relevant trial", error: "Failed" };

/** Best verdict over a patient's trials: any eligible beats excluded beats not relevant. */
export function bestVerdict(res?: Pick<MatchResult, "trials">): MatchTrial["verdict"] | undefined {
  if (!res) return undefined;
  if (res.trials.some((t) => t.verdict === "eligible")) return "eligible";
  if (res.trials.some((t) => t.verdict === "excluded")) return "excluded";
  return "not_relevant";
}

export function PatientDots({ patients, onSelect, columns = 10 }: { patients: PatientDot[]; onSelect?: (id: string) => void; columns?: number }) {
  const count = (v: DotVerdict) => patients.filter((p) => p.state !== "queued" && p.state !== "running" && (p.state === "error" ? "error" : p.verdict) === v).length;
  const legend = (["eligible", "excluded", "not_relevant", "error"] as const).filter((v) => v !== "error" || count("error") > 0);
  return (
    <div className="flex flex-col gap-4">
      <div className="grid w-fit gap-2.5" style={{ gridTemplateColumns: `repeat(${columns}, 1.5rem)` }} role="list" aria-label="Patients by best verdict">
        {patients.map((p, i) => {
          const v: DotVerdict | undefined = p.state === "error" ? "error" : p.state === "done" ? p.verdict : undefined;
          const label = `Patient #${p.id}: ${v ? NAME[v] : p.state === "running" ? "screening" : "queued"}${p.hint ? `. ${p.hint}` : ""}`;
          const look = v ? FILL[v] : p.state === "running" ? "bg-accent/70" : "bg-transparent ring-2 ring-inset ring-line-strong";
          return (
            <button
              key={p.id}
              type="button"
              role="listitem"
              title={label}
              aria-label={label}
              onClick={() => onSelect?.(p.id)}
              className={`${s.dot} ${p.state === "running" ? s.running : ""} h-6 w-6 rounded-full ${look}`}
              style={{ animationDelay: `${Math.min(i, 60) * 12}ms` }}
            />
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-1.5 text-[0.85rem] text-muted">
        {legend.map((v) => (
          <span key={v} className="inline-flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${FILL[v]}`} />
            {NAME[v]} <span className="tnum font-semibold text-ink">{count(v)}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

const CRIT: Record<MatchCriterion["status"], string> = { met: "bg-met", violated: "bg-viol", unclear: "bg-unc" };

/** One dot per criterion of a trial: met / violated / unclear, animated in calmly. */
export function CriterionDots({ criteria }: { criteria: MatchCriterion[] }) {
  return (
    <div className="flex flex-wrap gap-1.5" role="list" aria-label="Criteria">
      {criteria.map((c, i) => (
        <span
          key={i}
          role="listitem"
          title={`${c.kind === "inclusion" ? "Inclusion" : "Exclusion"} · ${c.status}: ${c.text}`}
          aria-label={`${c.kind} criterion ${c.status}: ${c.text}`}
          className={`${s.dot} h-3.5 w-3.5 rounded-full ${CRIT[c.status]} ${c.kind === "exclusion" ? "ring-2 ring-surface ring-offset-1 ring-offset-ink/15" : ""}`}
          style={{ animationDelay: `${i * 35}ms` }}
        />
      ))}
    </div>
  );
}
