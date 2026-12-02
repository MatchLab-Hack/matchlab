"use client";
import { useMemo, useState } from "react";
import { rowStyle } from "./palette";

export interface ChartRow {
  id: string;
  name: string;
  tag: string;
  group: string;
  live?: boolean;
  acc: { value: number; lo: number; hi: number };
  f1: { value: number; lo: number; hi: number };
  costPerPatient: number;
  p50: number;
}

type Metric = "acc" | "f1";
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const money = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(4)}` : `$${x.toFixed(3)}`);
const TAG_CLS: Record<string, string> = {
  "Open weights": "bg-met-soft text-met",
  "Closed, comparison only": "bg-ink/[0.06] text-muted",
  "No AI": "bg-ink/[0.05] text-muted",
  "MatchLab system": "bg-accent-soft text-accent",
  "Fine-tuned specialist": "bg-met-soft text-met",
  "Previous pipeline": "bg-ink/[0.05] text-muted",
};

function Mark({ x, y, r, row, strong }: { x: number; y: number; r: number; row: ChartRow; strong: boolean }) {
  const st = rowStyle(row.id, row.group);
  return st.shape === "ring" ? (
    <circle cx={x} cy={y} r={r - 1} fill="var(--color-surface)" stroke={st.color} strokeWidth={2.5} />
  ) : (
    <circle cx={x} cy={y} r={r} fill={st.color} stroke={strong ? "var(--color-ink)" : "var(--color-surface)"} strokeWidth={strong ? 2 : 1.5} />
  );
}

export function EvalChart({ rows, opusRatio }: { rows: ChartRow[]; opusRatio: number | null }) {
  const [tab, setTab] = useState<"board" | "cost">("board");
  const [metric, setMetric] = useState<Metric>("acc");
  const [hover, setHover] = useState<string | null>(null);
  const live = rows.find((r) => r.live);
  const sel = hover ?? live?.id ?? null;
  const ordered = useMemo(() => {
    const rest = rows.filter((r) => !r.live).sort((a, b) => b[metric].value - a[metric].value);
    return live ? [live, ...rest] : rest;
  }, [rows, metric, live]);
  const m = (r: ChartRow) => r[metric];
  const metricName = metric === "acc" ? "Accuracy (3 classes)" : "Macro-F1 (3 classes)";

  return (
    <div>
      <style>{`@keyframes evalGlide{from{opacity:0;transform:translateX(-28px)}to{opacity:1;transform:none}}.eval-glide{animation:evalGlide 520ms cubic-bezier(.2,.8,.2,1) backwards}@media (prefers-reduced-motion: reduce){.eval-glide{animation:none}}`}</style>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="tablist" className="flex gap-1 rounded-full bg-ink/[0.05] p-1">
          {([["board", "Leaderboard"], ["cost", "Quality vs cost"]] as const).map(([k, l]) => (
            <button key={k} role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={`rounded-full px-4 py-1.5 text-[0.95rem] font-medium transition-colors duration-150 ${tab === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{l}</button>
          ))}
        </div>
        <div className="flex items-center gap-4">
          <div className="flex gap-1 rounded-full bg-ink/[0.05] p-1" aria-label="Metric">
            {([["acc", "Accuracy"], ["f1", "Macro-F1"]] as const).map(([k, l]) => (
              <button key={k} aria-pressed={metric === k} onClick={() => setMetric(k)} className={`rounded-full px-3.5 py-1 text-[0.85rem] font-medium transition-colors duration-150 ${metric === k ? "bg-surface text-ink shadow-sm" : "text-muted hover:text-ink"}`}>{l}</button>
            ))}
          </div>
          <Legend />
        </div>
      </div>
      {tab === "board" ? (
        <Board rows={ordered} metric={metric} metricName={metricName} m={m} sel={sel} liveId={live?.id} setHover={setHover} />
      ) : (
        <Cost rows={rows} m={m} metricName={metricName} sel={sel} liveId={live?.id} setHover={setHover} opusRatio={opusRatio} />
      )}
    </div>
  );
}

function Legend() {
  const items: [string, string][] = [["Nemotron", "#76B900"], ["Claude", "#A9482A"], ["GPT", "#1F2328"], ["DeepSeek", "#2F62C8"], ["gpt-oss", "#5E9C8A"], ["Qwen", "#9A6BD0"], ["No AI", "#B8BEC8"]];
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.8rem] text-muted">
      {items.map(([n, c]) => <span key={n} className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: c }} />{n}</span>)}
      <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border-2 border-muted" />closed</span>
    </div>
  );
}

const ROW_H = 38;
const GRID = "grid min-w-[44rem] grid-cols-[2rem_minmax(16rem,22rem)_10.5rem_1fr_4.5rem] items-center gap-x-3"; // min width: on phones the chart scrolls sideways inside its wrapper

/** One HTML row per model (name, tag, plot, value), so labels and marks are aligned by construction. Plot positions are percentages. */
function Board({ rows, metric, metricName, m, sel, setHover }: { rows: ChartRow[]; metric: Metric; metricName: string; m: (r: ChartRow) => { value: number; lo: number; hi: number }; sel: string | null; liveId?: string; setHover: (id: string | null) => void }) {
  const lo = 0.3, hi = 0.8;
  const X = (v: number) => `${((Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo)) * 100}%`;
  const ticks = [0.3, 0.4, 0.5, 0.6, 0.7, 0.8];
  const plotBg = (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {ticks.map((t) => <div key={t} className="absolute inset-y-0 border-l border-line" style={{ left: X(t) }} />)}
      <div className="absolute inset-y-0 border-l-[1.5px] border-dashed border-muted/50" style={{ left: X(1 / 3) }} />
    </div>
  );
  return (
    <div className="mt-5 overflow-x-auto" role="table" aria-label={`${metricName} with 95% confidence intervals per model`}>
      <div className={`${GRID} h-7 text-[0.8rem] text-muted`} role="row">
        <span /><span>Model or system</span><span /><span className="relative h-full"><span className="absolute bottom-1 -translate-x-1/2 whitespace-nowrap" style={{ left: X(1 / 3) }}>chance 33%</span></span><span className="text-right">{metric === "acc" ? "Accuracy" : "Macro-F1"}</span>
      </div>
      {rows.map((r, i) => {
        const v = m(r), on = sel === r.id, dim = !!sel && !on;
        const st = rowStyle(r.id, r.group);
        const stroke = st.family === "none" ? "#8b93a1" : st.color;
        const size = r.live || on ? 14 : 11;
        return (
          <div key={r.id} role="row" onMouseEnter={() => setHover(r.id)} onMouseLeave={() => setHover(null)} title={`${r.name}: ${metricName} ${pct(v.value)} (95% CI ${pct(v.lo)} to ${pct(v.hi)}), ${money(r.costPerPatient)} per patient, p50 ${(r.p50 / 1000).toFixed(1)} s per check`}
            className={`${GRID} rounded-lg transition-colors duration-150 ${on ? "bg-accent-soft/70" : ""} ${r.live ? "mb-1.5 border border-line bg-canvas/60" : ""}`} style={{ height: ROW_H }}>
            <span className="tnum text-right text-[0.85rem] text-muted">{r.live ? "" : i}</span>
            <span className={`flex min-w-0 items-center gap-2.5 ${dim ? "opacity-70" : ""}`}>
              <span className="inline-block h-3 w-3 shrink-0 rounded-full" style={st.shape === "ring" ? { border: `2.5px solid ${st.color}` } : { background: st.color }} />
              <span className={`truncate ${r.live || on ? "font-semibold" : ""} text-ink`}>{r.name}</span>
            </span>
            <span className={`justify-self-start whitespace-nowrap rounded-full px-2 py-0.5 text-[0.72rem] font-medium ${TAG_CLS[r.tag] ?? "bg-ink/[0.05] text-muted"} ${dim ? "opacity-70" : ""}`}>{r.tag}</span>
            <span className="relative h-full">
              {plotBg}
              <span key={`${r.id}-${metric}`} className="eval-glide absolute inset-0" style={{ animationDelay: `${i * 35}ms`, opacity: dim ? 0.45 : 1, transition: "opacity 150ms ease" }}>
                <span className="absolute top-1/2 -translate-y-1/2 rounded-full" style={{ left: X(v.lo), width: `calc(${X(v.hi)} - ${X(v.lo)})`, height: on || r.live ? 3 : 2, background: stroke }} />
                <span className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full" style={{ left: X(v.value), width: size, height: size, ...(st.shape === "ring" ? { background: "var(--color-surface)", border: `2.5px solid ${st.color}` } : { background: st.color, boxShadow: r.live ? "0 0 0 2px var(--color-surface), 0 0 0 3.5px var(--color-ink)" : "0 0 0 2px var(--color-surface)" }) }} />
              </span>
            </span>
            <span className={`tnum text-right ${r.live || on ? "font-semibold text-ink" : dim ? "text-muted" : "text-ink"}`}>{pct(v.value)}</span>
          </div>
        );
      })}
      <div className={`${GRID} mt-1 h-6 text-[0.8rem] text-muted`}>
        <span /><span /><span />
        <span className="relative h-full">{ticks.map((t) => <span key={t} className="absolute top-0 -translate-x-1/2" style={{ left: X(t) }}>{t * 100}%</span>)}</span>
        <span />
      </div>
      <p className="mt-2 text-center text-[0.85rem] text-muted">{metricName}, 95% CI. Hover a row for exact values; top row: the configuration the live demo runs.</p>
    </div>
  );
}

function Cost({ rows, m, metricName, sel, liveId, setHover, opusRatio }: { rows: ChartRow[]; m: (r: ChartRow) => { value: number; lo: number; hi: number }; metricName: string; sel: string | null; liveId?: string; setHover: (id: string | null) => void; opusRatio: number | null }) {
  const pts = rows.filter((r) => r.costPerPatient > 0);
  const W = 1100, H = 520, L = 70, R = 40, T = 30, B = 60;
  const lx = pts.map((p) => Math.log10(p.costPerPatient));
  const x0 = Math.floor(Math.min(...lx) * 2) / 2 - 0.1, x1 = Math.ceil(Math.max(...lx) * 2) / 2;
  const y0 = 0.45, y1 = 0.8;
  const X = (c: number) => L + ((Math.log10(c) - x0) / (x1 - x0)) * (W - L - R);
  const Y = (v: number) => T + (1 - (Math.max(y0, Math.min(y1, v)) - y0) / (y1 - y0)) * (H - T - B);
  const dom = (o: ChartRow, p: ChartRow) => o !== p && o.costPerPatient <= p.costPerPatient && m(o).value >= m(p).value && (o.costPerPatient < p.costPerPatient || m(o).value > m(p).value);
  const front = pts.filter((p) => !pts.some((o) => dom(o, p))).sort((a, b) => a.costPerPatient - b.costPerPatient);
  const liveRow = pts.find((p) => p.id === liveId), opus = pts.find((p) => p.id === "claude-opus-5-5");
  // label placement: right, then above / below / left, avoiding dots and earlier labels
  const boxes: number[][] = pts.map((p) => [X(p.costPerPatient) - 10, Y(m(p).value) - 9, X(p.costPerPatient) + 10, Y(m(p).value) + 9]);
  const pos = new Map<string, [number, number, "start" | "end"]>();
  // selective direct labels: one configuration per model; the other variants are drawn and named on hover
  const VARIANT = new Set(["super-120b", "super-120b-nothink-fewshot", "super-vl-nothink", "lightning-nothink", "claude-opus-5-5-high", "claude-sonnet-5-5-nothink", "triage-8b-base", "triage-8b"]);
  const labelled = (p: ChartRow) => !VARIANT.has(p.id) || p.id === sel;
  for (const p of [...pts].filter(labelled).sort((a, b) => (a.id === liveId ? -1 : b.id === liveId ? 1 : m(b).value - m(a).value))) {
    const cx = X(p.costPerPatient), cy = Y(m(p).value), w = p.name.length * 7.4 + 8;
    const tries: [number, number, "start" | "end"][] = [[cx + 10, cy + 4, "start"], [cx + 10, cy - 11, "start"], [cx + 10, cy + 19, "start"], [cx - 10, cy + 4, "end"], [cx - 10, cy - 11, "end"], [cx - 10, cy + 19, "end"], [cx + 10, cy - 26, "start"], [cx + 10, cy + 34, "start"], [cx - 10, cy - 26, "end"], [cx - 10, cy + 34, "end"]];
    const box = ([x, y, a]: [number, number, "start" | "end"]) => (a === "start" ? [x, y - 12, x + w, y + 3] : [x - w, y - 12, x, y + 3]);
    const ok = tries.find((t) => { const b = box(t); return b[2] < W - 4 && b[0] > L && !boxes.some((o) => b[0] < o[2] && b[2] > o[0] && b[1] < o[3] && b[3] > o[1]); }) ?? (box(tries[0])[2] < W - 4 ? tries[0] : tries[3]);
    pos.set(p.id, ok);
    boxes.push(box(ok));
  }
  const xt: number[] = [];
  for (let e = Math.ceil(x0); e <= Math.floor(x1); e++) xt.push(10 ** e);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="mt-5 h-auto w-full" role="img" aria-label={`${metricName} versus cost per patient`}>
      {[0.5, 0.6, 0.7, 0.8].map((v) => <g key={v}><line x1={L} x2={W - R} y1={Y(v)} y2={Y(v)} stroke="var(--color-line)" /><text x={L - 10} y={Y(v) + 4} textAnchor="end" fontSize={12} fill="var(--color-muted)">{v * 100}%</text></g>)}
      {xt.map((t) => <g key={t}><line x1={X(t)} x2={X(t)} y1={T} y2={H - B} stroke="var(--color-line)" /><text x={X(t)} y={H - B + 20} textAnchor="middle" fontSize={12} fill="var(--color-muted)">{t >= 0.01 ? `$${t}` : `$${t.toFixed(4).replace(/0+$/, "")}`}</text></g>)}
      <text x={(L + W - R) / 2} y={H - 14} textAnchor="middle" fontSize={13} fill="var(--color-muted)">USD per patient (6 trial checks), log scale. Cheaper to the left.</text>
      <text x={L + 8} y={H - B - 10} fontSize={12} fill="var(--color-muted)">Green line: Pareto front (nothing is both cheaper and better). Unlabelled dots: other configurations of the same models, hover for details. BM25 costs $0 and is not drawn.</text>
      <text x={18} y={(T + H - B) / 2} textAnchor="middle" fontSize={13} fill="var(--color-muted)" transform={`rotate(-90 18 ${(T + H - B) / 2})`}>{metricName}</text>
      <polyline points={front.map((p) => `${X(p.costPerPatient)},${Y(m(p).value)}`).join(" ")} fill="none" stroke="#76B900" strokeWidth={2} opacity={0.55} />
      {liveRow && opus && opusRatio && (
        <g>
          <line x1={X(liveRow.costPerPatient) + 10} x2={X(opus.costPerPatient) - 10} y1={Y(m(liveRow).value) - 30} y2={Y(m(liveRow).value) - 30} stroke="var(--color-ink)" strokeWidth={1.25} markerEnd="url(#arr)" markerStart="url(#arr)" />
          <text x={(X(liveRow.costPerPatient) + X(opus.costPerPatient)) / 2} y={Y(m(liveRow).value) - 38} textAnchor="middle" fontSize={14} fontWeight={600} fill="var(--color-ink)">1/{Math.round(opusRatio)} of Claude Opus 5.5 cost, same quality</text>
          <defs><marker id="arr" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="var(--color-ink)" /></marker></defs>
        </g>
      )}
      {pts.map((p, i) => {
        const v = m(p), cx = X(p.costPerPatient), cy = Y(v.value), on = sel === p.id, dim = sel && !on && p.id !== liveId;
        const st = rowStyle(p.id, p.group);
        const lp = pos.get(p.id);
        return (
          <g key={p.id} className="eval-glide" style={{ animationDelay: `${i * 35}ms`, opacity: dim ? 0.5 : 1, transition: "opacity 150ms ease" }} onMouseEnter={() => setHover(p.id)} onMouseLeave={() => setHover(null)}>
            <circle cx={cx} cy={cy} r={16} fill="transparent" />
            <line x1={cx} x2={cx} y1={Y(v.lo)} y2={Y(v.hi)} stroke={st.color} strokeWidth={1.5} opacity={0.35} />
            <Mark x={cx} y={cy} r={p.live || on ? 8 : 6} row={p} strong={!!p.live} />
            {lp && <text x={lp[0]} y={lp[1]} textAnchor={lp[2]} fontSize={13} fontWeight={p.live || on ? 600 : 400} fill="var(--color-ink)">{p.name}</text>}
            <title>{`${p.name}: ${metricName} ${pct(v.value)} (95% CI ${pct(v.lo)} to ${pct(v.hi)}), ${money(p.costPerPatient)} per patient`}</title>
          </g>
        );
      })}
    </svg>
  );
}
