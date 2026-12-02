import type { HTMLAttributes, ReactNode } from "react";
import { criterionLabel, type CriterionKind } from "./criterion-label";

export type Status = "met" | "violated" | "unclear";

export function StatusIcon({ status, size = 18 }: { status: Status; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (status === "met") return <svg {...p}><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>;
  if (status === "violated") return <svg {...p}><path d="M5 5l10 10M15 5L5 15" /></svg>;
  return <svg {...p}><path d="M7.7 7.6a2.4 2.4 0 114 1.8c-.8.6-1.7 1.1-1.7 2.3" /><circle cx="10" cy="14.7" r=".6" fill="currentColor" /></svg>;
}

const CHIP: Record<Status, string> = {
  met: "bg-met-soft text-met",
  violated: "bg-viol-soft text-viol",
  unclear: "bg-unc-soft text-unc",
};
const CHIP_LABEL: Record<Status, string> = { met: "Met", violated: "Violated", unclear: "Unclear" };

/** With `kind`, a single criterion's chip reads by criterion type ("Not excluded" / "Excludes" for exclusions). */
export function StatusChip({ status, count, kind }: { status: Status; count?: number; kind?: CriterionKind }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.85rem] font-semibold leading-none whitespace-nowrap ${CHIP[status]}`}>
      <StatusIcon status={status} size={15} />
      {count !== undefined ? <span className="tnum">{count}</span> : null}
      {kind ? criterionLabel(kind, status) : CHIP_LABEL[status]}
    </span>
  );
}

export function VerdictPill({ verdict, check }: { verdict: "eligible" | "excluded" | "not_relevant"; check?: "agree" | "disagree" }) {
  const map = {
    eligible: ["bg-met-soft text-met", "bg-met", "Likely eligible"],
    excluded: ["bg-viol-soft text-viol", "bg-viol", "Excluded"],
    not_relevant: ["bg-ink/[0.05] text-muted", "bg-muted", "Not relevant"],
    disagree: ["bg-unc-soft text-unc", "bg-unc", "Unclear, please check"],
  } as const;
  const [cls, dot, label] = map[check === "disagree" ? "disagree" : verdict];
  return (
    <span className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[0.85rem] font-semibold whitespace-nowrap ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {label}
    </span>
  );
}

export function modelShort(id: string): { name: string; role: string } {
  const s = id.toLowerCase();
  if (s.includes("qwen") && s.includes("embed")) return { name: "Qwen3-Embedding-8B", role: "Retrieval" };
  // Current roles: Super VL reads documents and orchestrates, Super 120B judges; Lightning only stands in for a specialist endpoint.
  if (s.includes("lightning")) return { name: "Nemotron 3.5 Lightning", role: "Specialist stand-in" };
  if (s.includes("super-vl") || s.includes("super_vl")) return { name: "Nemotron 3.5 Super VL", role: "Reads and orchestrates" };
  if (s.includes("super")) return { name: "Nemotron 3 Super 120B", role: "Judges" };
  if (s.includes("nemotron")) return { name: "Nemotron " + id.split("/").pop(), role: "Fallback" };
  if (s.includes("gpt-oss")) return { name: "gpt-oss-120b", role: "Fallback" };
  return { name: id.split("/").pop() ?? id, role: "" };
}

export function ModelBadge({ id, withRole = true, role }: { id: string; withRole?: boolean; role?: string }) {
  const m = modelShort(id);
  const nv = m.name.startsWith("Nemotron");
  const r = role ?? m.role;
  return (
    <span className="inline-flex items-center gap-2 rounded-full bg-ink/[0.04] px-3 py-1 text-[0.85rem] font-medium text-ink whitespace-nowrap">
      <span className={`h-2 w-2 rounded-full ${nv ? "bg-nv" : "bg-muted/60"}`} />
      {m.name}
      {withRole && r && <span className="text-muted">{r}</span>}
    </span>
  );
}

export function Card({ children, className = "", ...rest }: { children: ReactNode; className?: string } & Omit<HTMLAttributes<HTMLDivElement>, "className" | "children">) {
  return <div {...rest} className={`rounded-2xl bg-surface shadow-card ${className}`}>{children}</div>;
}

export function Spinner({ size = 20 }: { size?: number }) {
  return <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" /><path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
}

export const usd = (x: number) => (x === 0 ? "$0" : x < 0.1 ? `$${x.toPrecision(4)}` : `$${x.toFixed(3)}`);
