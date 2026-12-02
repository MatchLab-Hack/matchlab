"use client";
/**
 * The orb stage: the Nemotron orchestrator orb on the left fans out one triage orb per candidate trial,
 * judge orbs follow for the relevant trials, then the Nemotron check; finished rows send a light back
 * to the orchestrator (fan-in). Data in, no global state: <OrbStage model={buildTraceModel(trace)} />.
 */
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { isIrrelevant, specialistName, type TraceModel, type TraceStep, type TrialRow } from "../model";
import styles from "./orbs.module.css";
import { AgentBot } from "../../agent-bot/AgentBot";
import { useBots } from "../../agent-bot/flag";
import type { BotAccessory } from "../../agent-bot/BotSvg";
import { accessoriesFor, BOT_FAMILIES, specialistFamily, type BotFamilyId, type BotState, type BotTone } from "../../agent-bot/tokens";
import { ORB_COLORS, ORB_HIGHLIGHT, ORB_LABELS, ORB_SIZES, ORB_TIMINGS, orbShadow, toneFor, type OrbTone } from "./tokens";

const ROW_H = 40;
const TOP = 38;
const MIN_ROWS = 5;

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    setW(el.clientWidth);
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(5)}` : `$${x.toFixed(4)}`);
const secs = (s?: TraceStep) => (s && s.endedMs !== undefined ? `${((s.endedMs - s.startedMs) / 1000).toFixed(1)} s` : "running");
const VERDICT: Record<string, string> = { eligible: "Eligible", excluded: "Excluded", not_relevant: "Not relevant" };

/** A row's result is final (no stage still working, not an intermediate specialist result): send the fan-in light. */
const isFinal = (r: TrialRow) => !r.pending && !["running", "waiting", "relevant", "judged_eligible", "judged_excluded"].includes(r.outcome);

type Tip = { x: number; y: number; who: keyof typeof ORB_LABELS; step?: TraceStep; row?: TrialRow; note?: string };

/** Bot state for an orb's tone (MATCHLAB_BOTS=on): verdict tones = done, amber = disagree, family tones = idle / thinking. */
function botLook(tone: OrbTone, thinking: boolean): { state: BotState; tone?: BotTone } {
  if (tone === "disagree") return { state: "disagree" };
  if (tone === "eligible" || tone === "excluded" || tone === "notRelevant" || tone === "error") return { state: thinking ? "thinking" : "done", tone };
  return { state: thinking ? "thinking" : "idle" };
}

function Orb({ x, y, size, tone, thinking, from, delay = 0, phase = 0, badge, label, onTip, bot }: { x: number; y: number; size: number; tone: OrbTone; thinking: boolean; from?: { x: number; y: number }; delay?: number; phase?: number; badge?: string; label: string; onTip: (on: boolean) => void; bot?: { family: BotFamilyId; seed: string; accessories?: BotAccessory[] } }) {
  const c = ORB_COLORS[tone];
  const style = {
    left: x, top: y, width: size, height: size,
    backgroundColor: bot ? "transparent" : c.core,
    boxShadow: bot ? "none" : orbShadow(tone, size > 50 ? 1.6 : 1),
    ...(bot ? { backgroundImage: "none", overflow: "visible" } : {}),
    "--highlight": ORB_HIGHLIGHT,
    "--glow-solid": c.core,
    "--from-x": `${(from?.x ?? x) - x}px`,
    "--from-y": `${(from?.y ?? y) - y}px`,
    "--delay": `${delay}ms`,
    "--phase": `${phase}ms`,
  } as CSSProperties;
  return (
    <button type="button" aria-label={label} className={`${styles.orb} ${thinking && !bot ? styles.thinking : ""} ${bot ? styles.botHost : ""}`} style={style}
      onMouseEnter={() => onTip(true)} onMouseLeave={() => onTip(false)} onFocus={() => onTip(true)} onBlur={() => onTip(false)}>
      {bot ? (
        <AgentBot family={bot.family} seed={bot.seed} accessories={bot.accessories} size={Math.round(size * 1.45)} {...botLook(tone, thinking)} className="pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" />
      ) : badge && <span className={styles.badge} aria-hidden>{badge}</span>}
    </button>
  );
}

const OUTCOME: Record<TrialRow["outcome"], { text: string; cls: string }> = {
  running: { text: "Working", cls: "bg-accent-soft text-accent-strong" },
  waiting: { text: "Waiting", cls: "bg-ink/[0.05] text-muted" },
  eligible: { text: "✓ Eligible", cls: "bg-met-soft text-met" },
  excluded: { text: "✗ Excluded", cls: "bg-viol-soft text-viol" },
  not_relevant: { text: "✗ Not relevant", cls: "bg-ink/[0.05] text-muted" },
  relevant: { text: "✓ Relevant", cls: "bg-accent-soft text-accent-strong" },
  judged_eligible: { text: "✓ Judge: eligible", cls: "bg-met-soft text-met" },
  judged_excluded: { text: "✗ Judge: excluded", cls: "bg-viol-soft text-viol" },
  dropped: { text: "Dropped by triage", cls: "bg-ink/[0.05] text-muted" },
  unchecked: { text: "Not checked by Nemotron", cls: "bg-ink/[0.05] text-muted" },
  unclear: { text: "? Unclear, please check", cls: "bg-unc-soft text-unc" },
  error: { text: "Check failed", cls: "bg-ink/[0.05] text-muted" },
};

export default function OrbStage({ model, bots: botsProp }: { model: TraceModel; /** Bot avatars instead of orbs; default: the MATCHLAB_BOTS flag. */ bots?: boolean }) {
  const botsFlag = useBots();
  const bots = botsProp ?? botsFlag;
  const [ref, W] = useWidth<HTMLDivElement>();
  const [tip, setTip] = useState<Tip | null>(null);
  const [showIrrelevant, setShowIrrelevant] = useState(false);
  // Obviously irrelevant trials (triage: not relevant, no later result) are greyed out and collapsed once triage is in.
  const triageIn = model.rows.length > 0 && model.rows.every((r) => !r.triage || r.triage.status !== "running");
  const hidden = triageIn ? model.rows.filter(isIrrelevant) : [];
  const rows = showIrrelevant ? model.rows : model.rows.filter((r) => !hidden.includes(r));
  const hasJudge = model.rows.some((r) => r.judge);
  const hasDeep = model.rows.some((r) => r.deep);
  // with bots on, legend and lines take the bots' family colours (honest: Lightning greens unless the Qwen endpoints ran)
  const triColor = bots ? BOT_FAMILIES[specialistFamily("triage", model.rows.find((r) => r.triage)?.triage?.model)].base : undefined;
  const judColor = bots ? BOT_FAMILIES[specialistFamily("judge", model.rows.find((r) => r.judge)?.judge?.model)].base : undefined;
  const n = Math.max(MIN_ROWS, rows.length);
  const H = TOP + n * ROW_H + 12 + (hidden.length ? 34 : 0);
  const ox = 70, oy = TOP + (n * ROW_H) / 2;
  const xT = Math.max(230, Math.round(W * 0.24));
  const xJ = xT + 84, xD = xJ + 84, xL = xD + 40;
  const rowY = (i: number) => TOP + (n - rows.length) * (ROW_H / 2) + i * ROW_H + ROW_H / 2;
  const fan = (ty: number) => { const mx = ox + (xT - ox) * 0.55; return { out: `M ${ox} ${oy} C ${mx} ${oy} ${mx} ${ty} ${xT} ${ty}`, back: `M ${xT} ${ty} C ${mx} ${ty} ${mx} ${oy} ${ox} ${oy}`, len: Math.hypot(xT - ox, ty - oy) * 1.15 }; };

  // reset an open tooltip if its row disappears (new run)
  useEffect(() => { if (tip?.row && !rows.some((r) => r.nctId === tip.row!.nctId)) setTip(null); }, [rows, tip]);

  const orchTone: OrbTone = model.orchestrator.status === "error" ? "error" : "nemotron";
  const show = (t: Tip) => (on: boolean) => setTip(on ? t : null);

  return (
    <div ref={ref} className={styles.stage} style={{ height: H }}>
      {W > 0 && (
        <>
          {/* column captions */}
          {rows.length > 0 && (
            <div className="pointer-events-none absolute left-0 right-0 top-1 text-[0.8rem] font-medium text-muted" aria-hidden>
              <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: xT }}><Dot tone="triage" color={triColor} />Triage</span>
              {hasJudge && <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: xJ }}><Dot tone="judge" color={judColor} />Judge</span>}
              {hasDeep && <span className="absolute -translate-x-1/2 whitespace-nowrap" style={{ left: xD }}><Dot tone="nemotron" />Nemotron</span>}
            </div>
          )}

          <svg className={styles.svg} width={W} height={H} aria-hidden>
            {rows.map((r, i) => {
              const y = rowY(i);
              const f = fan(y);
              const done = isFinal(r);
              const tone = r.disagree ? "disagree" : done && (r.outcome === "dropped" || r.outcome === "unchecked" || r.outcome === "not_relevant" || r.outcome === "error") ? "notRelevant" : "triage";
              return (
                <g key={r.nctId}>
                  <path d={f.out} className={styles.line} stroke={tone === "triage" && triColor ? triColor : ORB_COLORS[tone].core} strokeOpacity={tone === "notRelevant" ? 0.35 : 0.5} strokeWidth={1.5} style={{ "--len": `${f.len}`, "--delay": `${i * ORB_TIMINGS.staggerMs}ms` } as CSSProperties} />
                  {r.judge && <path d={`M ${xT} ${y} L ${xJ} ${y}`} className={styles.line} stroke={judColor ?? ORB_COLORS.judge.core} strokeOpacity={0.45} strokeWidth={1.5} style={{ "--len": `${xJ - xT}` } as CSSProperties} />}
                  {r.deep && <path d={`M ${r.judge ? xJ : xT} ${y} L ${xD} ${y}`} className={styles.line} stroke={ORB_COLORS.nemotron.core} strokeOpacity={0.5} strokeWidth={1.5} style={{ "--len": `${xD - (r.judge ? xJ : xT)}` } as CSSProperties} />}
                </g>
              );
            })}
          </svg>

          {/* fan-in pulses: one light per finished row, travelling back to the orchestrator */}
          {rows.map((r, i) => {
            if (!isFinal(r)) return null;
            const tone: OrbTone = r.disagree ? "disagree" : r.outcome === "eligible" ? "eligible" : r.outcome === "excluded" ? "excluded" : "notRelevant";
            return <span key={`${r.nctId}-${r.outcome}`} className={styles.pulse} style={{ offsetPath: `path("${fan(rowY(i)).back}")`, background: ORB_COLORS[tone].core, boxShadow: `0 0 10px 2px ${ORB_COLORS[tone].glow}` }} />;
          })}

          {/* orchestrator */}
          <Orb x={ox} y={oy} size={ORB_SIZES.orchestrator} tone={orchTone} thinking={model.running} label={`${ORB_LABELS.orchestrator}: ${model.running ? "working" : "done"}`}
            onTip={show({ x: ox, y: oy - ORB_SIZES.orchestrator / 2 + 6, who: "orchestrator", note: model.orchestrator.answer ?? model.orchestrator.plan })} bot={bots ? { family: "nemotron", seed: "orchestrator", accessories: accessoriesFor("orchestrator") } : undefined} />
          <div className="pointer-events-none absolute -translate-x-1/2 text-center" style={{ left: ox, top: oy + ORB_SIZES.orchestrator / 2 + 10 }}>
            <p className="whitespace-nowrap text-[0.85rem] font-semibold text-ink">Nemotron 3.5 Super VL</p>
            <p className="whitespace-nowrap text-[0.8rem] text-muted">Orchestrator</p>
          </div>

          {rows.map((r, i) => {
            const y = rowY(i);
            const d = i * ORB_TIMINGS.staggerMs;
            const label = OUTCOME[r.outcome];
            return (
              <div key={r.nctId}>
                {r.triage && (
                  <Orb x={xT} y={y} size={ORB_SIZES.specialist} from={{ x: ox, y: oy }} delay={d} phase={(i * 137) % ORB_TIMINGS.pulseMs}
                    tone={toneFor({ agent: "triage", status: r.triage.status, verdict: r.triage.verdict })} thinking={r.triage.status === "running"}
                    label={`Triage subagent for ${r.nctId}: ${r.triage.status === "running" ? "working" : r.triage.verdict === "not_relevant" ? "not relevant" : "relevant"}`}
                    onTip={show({ x: xT, y: y - 13, who: "triage", step: r.triage, row: r })} bot={bots ? { family: specialistFamily("triage", r.triage.model), seed: `t${r.nctId}`, accessories: accessoriesFor("triage") } : undefined} />
                )}
                {r.judge && (
                  <Orb x={xJ} y={y} size={ORB_SIZES.specialist} from={{ x: xT, y }} phase={(i * 211) % ORB_TIMINGS.pulseMs}
                    tone={toneFor({ agent: "judge", status: r.judge.status, verdict: r.judge.verdict })} thinking={r.judge.status === "running"}
                    label={`Eligibility judge for ${r.nctId}: ${r.judge.status === "running" ? "working" : VERDICT[r.judge.verdict ?? ""] ?? ""}`}
                    onTip={show({ x: xJ, y: y - 13, who: "judge", step: r.judge, row: r })} bot={bots ? { family: specialistFamily("judge", r.judge.model), seed: `j${r.nctId}`, accessories: accessoriesFor("judge") } : undefined} />
                )}
                {r.deep && (
                  <Orb x={xD} y={y} size={ORB_SIZES.deep} from={{ x: r.judge ? xJ : xT, y }} phase={(i * 97) % ORB_TIMINGS.pulseMs} badge={r.disagree ? "?" : undefined}
                    tone={toneFor({ agent: "nemotron", status: r.deep.status, verdict: r.deep.verdict, disagree: r.disagree })} thinking={r.deep.status === "running"}
                    label={`Nemotron check for ${r.nctId}: ${r.deep.status === "running" ? "working" : r.disagree ? "unclear, please check" : VERDICT[r.deep.verdict ?? ""] ?? ""}`}
                    onTip={show({ x: xD, y: y - 15, who: "nemotron", step: r.deep, row: r, note: r.nurse?.summary })} bot={bots ? { family: "nemotron", seed: `d${r.nctId}` } : undefined} />
                )}
                <div className={`${styles.rowLabel} flex min-w-0 items-center gap-3`} style={{ left: xL, top: y, width: Math.max(120, W - xL - 4), "--delay": `${d + 120}ms` } as CSSProperties}>
                  <span className="tnum shrink-0 text-[0.9rem] font-semibold text-accent">{r.nctId}</span>
                  <span className={`min-w-0 flex-1 truncate text-[0.95rem] ${isIrrelevant(r) || r.outcome === "unchecked" ? "text-muted" : "text-ink"}`} title={r.title}>{r.title}</span>
                  <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.8rem] font-semibold leading-none transition-colors duration-300 ${label.cls}`}>
                    {label.text}
                    {r.pending && <span className="h-1.5 w-1.5 rounded-full bg-current opacity-60 motion-safe:animate-pulse" aria-label="still checking" />}
                  </span>
                </div>
              </div>
            );
          })}

          {hidden.length > 0 && (
            <button type="button" className="absolute flex items-center gap-2 rounded-full px-3 py-1 text-[0.85rem] font-medium text-muted transition-colors hover:bg-ink/[0.05] hover:text-ink" style={{ left: xL - 12, top: TOP + n * ROW_H + 4 }}
              aria-expanded={showIrrelevant} onClick={() => setShowIrrelevant((v) => !v)}>
              <span aria-hidden className={`inline-block transition-transform duration-200 ${showIrrelevant ? "rotate-90" : ""}`}>›</span>
              {showIrrelevant ? `Hide ${hidden.length} not relevant` : `${hidden.length} not relevant`}
            </button>
          )}

          {model.rows.length === 0 && (
            <p className="absolute -translate-y-1/2 text-[1rem] text-muted" style={{ left: ox + 70, top: oy }}>{model.orchestrator.plan ?? "Planning the screening..."}</p>
          )}

          {tip && <TipCard tip={tip} />}
        </>
      )}
    </div>
  );
}

function Dot({ tone, color }: { tone: OrbTone; color?: string }) {
  return <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-[1px]" style={{ background: color ?? ORB_COLORS[tone].core }} />;
}

function TipCard({ tip }: { tip: Tip }) {
  const s = tip.step;
  const conf = s?.confidence !== undefined ? `${Math.round(s.confidence * 100)}%` : undefined;
  const verdict = s?.verdict ? (tip.who === "triage" ? (s.verdict === "not_relevant" ? "Not relevant" : "Relevant") : VERDICT[s.verdict]) : undefined;
  return (
    <div className={styles.tip} style={{ left: tip.x, top: tip.y }} role="tooltip">
      <p className="text-[0.8rem] font-semibold uppercase tracking-[0.04em] text-muted">{tip.who === "triage" || tip.who === "judge" ? specialistName(tip.who, s?.model) : ORB_LABELS[tip.who]}</p>
      {tip.row && <p className="mt-1 text-[0.9rem] font-semibold text-ink">{tip.row.nctId} <span className="font-normal text-body">{tip.row.title.length > 70 ? tip.row.title.slice(0, 70).replace(/\s\S*$/, "") + "..." : tip.row.title}</span></p>}
      {s && (
        <dl className="tnum mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-0.5 text-[0.85rem]">
          {verdict && <><dt className="text-muted">Verdict</dt><dd className="font-semibold text-ink">{tip.row?.disagree && tip.who === "nemotron" ? `${verdict} (disagrees)` : verdict}</dd></>}
          {conf && <><dt className="text-muted">Confidence</dt><dd className="text-ink">{conf}</dd></>}
          <dt className="text-muted">Time</dt><dd className="text-ink">{secs(s)}</dd>
          <dt className="text-muted">Cost</dt><dd className="text-ink">{usd(s.costUsd)}</dd>
          <dt className="text-muted">Model</dt><dd className="truncate text-ink">{s.model.split("/").pop()}</dd>
        </dl>
      )}
      {tip.note && <p className="mt-2 text-[0.85rem] leading-snug text-body">{tip.note.length > 220 ? tip.note.slice(0, 220).replace(/\s\S*$/, "") + "..." : tip.note}</p>}
    </div>
  );
}
