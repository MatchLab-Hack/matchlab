"use client";
import { ORB_COLORS } from "./orbs/tokens";

/** "Agent mode" switch; render it only when the feature flag allows agent mode. */
export default function AgentToggle({ on, onChange, disabled }: { on: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`inline-flex cursor-pointer select-none items-center gap-2.5 whitespace-nowrap text-[0.95rem] font-medium text-ink ${disabled ? "pointer-events-none opacity-50" : ""}`} title="Nemotron orchestrator with specialist subagents">
      <button type="button" role="switch" aria-checked={on} onClick={() => onChange(!on)} disabled={disabled}
        className={`press relative h-6 w-11 shrink-0 rounded-full transition-colors duration-200 ${on ? "" : "bg-ink/[0.14]"}`} style={on ? { background: ORB_COLORS.nemotron.core } : undefined}>
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow-[0_1px_3px_rgba(16,24,40,0.25)] transition-transform duration-200 ease-[var(--ease-out)] ${on ? "translate-x-5" : ""}`} />
      </button>
      Agent mode
    </label>
  );
}
