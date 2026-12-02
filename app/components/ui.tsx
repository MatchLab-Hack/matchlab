import type { ReactNode } from "react";

export type Status = "met" | "violated" | "unclear";

export function StatusIcon({ status, size = 18 }: { status: Status; size?: number }) {
  const p = { width: size, height: size, viewBox: "0 0 20 20", fill: "none", stroke: "currentColor", strokeWidth: 2.4, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true };
  if (status === "met") return <svg {...p}><path d="M4.5 10.5l3.5 3.5 7.5-8" /></svg>;
  if (status === "violated") return <svg {...p}><path d="M5 5l10 10M15 5L5 15" /></svg>;
  return <svg {...p}><path d="M7.7 7.6a2.4 2.4 0 114 1.8c-.8.6-1.7 1.1-1.7 2.3" /><circle cx="10" cy="14.7" r=".6" fill="currentColor" /></svg>;
}

const CHIP: Record<Status, string> = {
  met: "bg-met-soft text-met border-met/25",
  violated: "bg-viol-soft text-viol border-viol/25",
  unclear: "bg-unc-soft text-unc border-unc/30",
};
const CHIP_LABEL: Record<Status, string> = { met: "Met", violated: "Violated", unclear: "Unclear" };

export function StatusChip({ status, count }: { status: Status; count?: number }) {
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[0.9rem] font-semibold leading-none whitespace-nowrap ${CHIP[status]}`}>
      <StatusIcon status={status} size={16} />
      {count !== undefined ? <span className="tnum">{count}</span> : null}
      {CHIP_LABEL[status]}
    </span>
  );
}

export function VerdictPill({ verdict }: { verdict: "eligible" | "excluded" | "not_relevant" }) {
  const map = {
    eligible: ["bg-met text-white", "Likely eligible"],
    excluded: ["bg-viol text-white", "Excluded"],
    not_relevant: ["bg-slate-200 text-slate-800", "Not relevant"],
  } as const;
  const [cls, label] = map[verdict];
  return <span className={`inline-flex items-center rounded-full px-3.5 py-1 text-[0.9rem] font-semibold whitespace-nowrap ${cls}`}>{label}</span>;
}

export function modelShort(id: string): { name: string; role: string } {
  const s = id.toLowerCase();
  if (s.includes("qwen") && s.includes("embed")) return { name: "Qwen3-Embedding-8B", role: "Retrieval" };
  if (s.includes("lightning")) return { name: "Nemotron Lightning", role: "Pre-filter" };
  if (s.includes("super")) return { name: "Nemotron Super 120B", role: "Criterion check" };
  if (s.includes("nemotron")) return { name: "Nemotron " + id.split("/").pop(), role: "Fallback" };
  if (s.includes("gpt-oss")) return { name: "gpt-oss-120b", role: "Fallback" };
  return { name: id.split("/").pop() ?? id, role: "" };
}

export function ModelBadge({ id, withRole = true }: { id: string; withRole?: boolean }) {
  const m = modelShort(id);
  const nv = m.name.startsWith("Nemotron");
  return (
    <span className={`inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-[0.9rem] font-semibold ${nv ? "border-[#76b900]/50 bg-[#f4fae6] text-[#2f4a00]" : "border-line-strong bg-white text-ink"}`}>
      <span className={`h-2.5 w-2.5 rounded-sm ${nv ? "bg-[#76b900]" : "bg-accent"}`} />
      {m.name}
      {withRole && m.role && <span className="font-medium text-muted">{m.role}</span>}
    </span>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <div className={`rounded-2xl border border-line bg-surface shadow-card ${className}`}>{children}</div>;
}

export function Spinner({ size = 20 }: { size?: number }) {
  return <svg className="spin" width={size} height={size} viewBox="0 0 24 24" fill="none" aria-hidden><circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".2" strokeWidth="3" /><path d="M21 12a9 9 0 00-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" /></svg>;
}

export const usd = (x: number) => (x === 0 ? "$0" : x < 0.1 ? `$${x.toPrecision(4)}` : `$${x.toFixed(3)}`);
