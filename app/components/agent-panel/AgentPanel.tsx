"use client";
import { useEffect, useState } from "react";
import LivingOrb from "@/app/components/voice-overlay/LivingOrb";
import { MATCHLAB_SHAPES, StippleMorph, useStipple } from "@/app/components/stipple-morph";

/** Light ink: the stipple's default dark ink would vanish on the dark card. Stable object so the morph does not restart. */
const STIPPLE_INK = { ink: "#e9e4da" };
import type { TraceStep } from "@/engine/agent-chat";

type AgentId = "orchestrator" | "triage" | "judge";
export type PanelAgent = { id: AgentId; name: string; model: string; role: string; tint: string; bot: string };

const SLIDES: { id: AgentId; title: string; line: string; model?: string }[] = [
  { id: "orchestrator", title: "MatchLab reads and plans", line: "reads documents, plans, calls the specialists" },
  { id: "triage", title: "Triage specialist sorts", line: "fast first pass over every trial" },
  { id: "judge", title: "Eligibility judge decides", line: "criterion-by-criterion verdict with quoted evidence", model: "NVIDIA Nemotron 3 Super" },
];

function useReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(mq.matches);
    const on = () => setR(mq.matches);
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, []);
  return r;
}

/** Slide scene: the bot at work on a tiny prop (document, trial tiles, criteria). Calm CSS loops only. */
function Scene({ id }: { id: AgentId }) {
  if (id === "orchestrator") {
    return (
      <div className="ap-scene">
        <div className="ap-doc" aria-hidden>
          {[0, 1, 2, 3, 4].map((i) => <span key={i} className="ap-docline" style={{ width: `${[86, 70, 92, 60, 78][i]}%`, animationDelay: `${i * 0.35}s` }} />)}
        </div>
      </div>
    );
  }
  if (id === "triage") {
    return (
      <div className="ap-scene">
        <div className="ap-sort" aria-hidden>
          <div className="ap-bin"><span className="ap-binlabel">relevant</span>{[0, 1].map((i) => <span key={i} className="ap-tile ap-tile-in" style={{ animationDelay: `${i * 1.3}s` }} />)}</div>
          <div className="ap-bin ap-bin-out"><span className="ap-binlabel">not relevant</span>{[0, 1].map((i) => <span key={i} className="ap-tile ap-tile-out" style={{ animationDelay: `${0.65 + i * 1.3}s` }} />)}</div>
        </div>
      </div>
    );
  }
  return (
    <div className="ap-scene">
      <ul className="ap-crit" aria-hidden>
        {(["met", "violated", "unclear"] as const).map((s, i) => (
          <li key={s} style={{ animationDelay: `${i * 0.6}s` }}>
            <span className={`ap-mark ap-mark-${s}`}>{s === "met" ? "✓" : s === "violated" ? "✕" : "?"}</span>
            <span className="ap-critline" />
          </li>
        ))}
      </ul>
    </div>
  );
}

const carousel: { slide: number; selected?: AgentId } = { slide: 0, selected: "orchestrator" };

/** Idle dark card: three explanatory slides, auto-advance every 4 s, dots are clickable. */
export function AgentCarousel({ agents, selected, reading = false, working = false, level = 0 }: { agents: PanelAgent[]; selected?: AgentId; reading?: boolean; working?: boolean; level?: number }) {
  const reduced = useReducedMotion();
  const stipple = useStipple();
  const [i, setIdx] = useState(() => carousel.slide);
  const setI = (f: number | ((n: number) => number)) => setIdx((n) => (carousel.slide = typeof f === "function" ? f(n) : f));
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    // Selecting an agent on the left jumps to its slide; a remount keeps the current one.
    if (!selected || selected === carousel.selected) return;
    carousel.selected = selected;
    setI(Math.max(0, SLIDES.findIndex((s) => s.id === selected)));
  }, [selected]);
  useEffect(() => {
    if (reduced || paused) return;
    const t = setInterval(() => setI((n) => (n + 1) % SLIDES.length), 4000);
    return () => clearInterval(t);
  }, [reduced, paused, i]);
  const s = SLIDES[i];
  const a = agents.find((x) => x.id === s.id);
  if (reading && stipple) {
    // MATCHLAB_STIPPLE: while Nemotron 3.5 Super VL reads the document, the page morphs into the patient and the criteria.
    return (
      <div className="ap-card">
        <div className="h-48 w-full"><StippleMorph shapes={MATCHLAB_SHAPES} palette={STIPPLE_INK} ariaLabel="Reading the document: page, patient, criteria" /></div>
        <p className="ap-line mx-auto pb-[8px] text-center">Reading the document with <span className="ap-accent">{agents.find((x) => x.id === "orchestrator")?.model ?? "NVIDIA Nemotron"}</span></p>
        <style>{CSS}</style>
      </div>
    );
  }
  return (
    <div className={`ap-card ${reduced ? "ap-still" : ""}`} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      <div className="ap-orb-light flex justify-center pt-[2px]"><LivingOrb state={level > 0.02 ? "speaking" : working ? "thinking" : "idle"} level={level} size={112} /></div>
      <div key={s.id} className="ap-slide" aria-live="polite">
        <Scene id={s.id} />
        <p className="ap-title">{s.title}</p>
        <p className="ap-line"><span className="ap-accent">{s.model ?? a?.model ?? "NVIDIA Nemotron"}</span> - {s.line}</p>
      </div>
      <div className="flex justify-center gap-[6px] pb-[4px] pt-[8px]" role="tablist" aria-label="What the agents do">
        {SLIDES.map((x, n) => (
          <button key={x.id} type="button" role="tab" aria-selected={n === i} aria-label={x.title} onClick={() => setI(n)} className="h-[6px] w-[14px] rounded-full transition-opacity" style={{ background: agents.find((g) => g.id === x.id)?.tint ?? "#fff", opacity: n === i ? 1 : 0.4 }} />
        ))}
      </div>
      <style>{CSS}</style>
    </div>
  );
}

const STAGES: { key: string; label: string; match: (s: TraceStep) => boolean }[] = [
  { key: "read", label: "Read document", match: (s) => /read_document|plan/.test(s.step) },
  { key: "find", label: "Find candidate trials", match: (s) => /search_trials|retrieve/.test(s.step) },
  { key: "triage", label: "Triage", match: (s) => /triage/.test(s.step) },
  { key: "judge", label: "Judge", match: (s) => /judge|screen_trial$|deep_check|^screen$/.test(s.step) },
  { key: "answer", label: "Answer with evidence", match: (s) => /answer|advisory/.test(s.step) },
];

const usd = (n: number) => (n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`);
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;

/**
 * The real pipeline as a grey preview at rest; stages light up from the live step events
 * (pulsing while running, check + time when done), then one summary line.
 */
export function PipelineSteps({ trace, working, selected }: { trace: TraceStep[]; working: boolean; selected?: AgentId }) {
  const rows = STAGES.map((st) => {
    const hits = trace.filter(st.match);
    const done = hits.filter((h) => h.status !== "running");
    const running = hits.some((h) => h.status === "running" && !done.some((d) => d.step === h.step && d.startedMs === h.startedMs && d.trialId === h.trialId));
    const start = hits.length ? Math.min(...hits.map((h) => h.startedMs)) : 0;
    const end = done.length ? Math.max(...done.map((h) => h.endedMs)) : 0;
    return { ...st, n: done.length, running: running && working, done: done.length > 0 && !(running && working), ms: Math.max(0, end - start), error: done.some((h) => h.status === "error") };
  });
  // Stages the stream does not report (e.g. pipeline mode) count as done once the run is over.
  const finished = !working && trace.some((s) => s.status !== "running");
  const doneAll = trace.filter((s) => s.status !== "running");
  const total = doneAll.length ? Math.max(...doneAll.map((s) => s.endedMs)) - Math.min(...doneAll.map((s) => s.startedMs)) : 0;
  const cost = doneAll.reduce((a, s) => a + (s.costUsd || 0), 0);
  const agents = new Set(doneAll.map((s) => (s.agent === "orchestrator" ? "orchestrator" : s.step.split(":")[1] ?? s.step))).size;
  const mine = selected && selected !== "orchestrator" ? doneAll.filter((s) => s.step.endsWith(`:${selected}`) || s.step.includes(selected)).slice(-4) : [];

  return (
    <div>
      <ol className="flex flex-col gap-[8px]">
        {rows.map((r) => {
          const lit = r.done || r.running;
          return (
            <li key={r.key} className="flex items-center gap-[10px] text-[14px] leading-snug" style={{ opacity: lit ? 1 : 0.42 }}>
              <span className={`flex h-[16px] w-[16px] shrink-0 items-center justify-center rounded-full text-[10px] ${r.running ? "ap-pulse" : ""}`} style={{ background: r.error ? "#c2410c" : r.done ? "#1d1f22" : r.running ? "#2257d6" : "var(--ac-line)", color: "#fff" }}>
                {r.done ? "✓" : ""}
              </span>
              <span className="min-w-0 flex-1 text-[var(--ac-ink)]">{r.label}{r.n > 1 ? <span className="text-[var(--ac-faint)]"> · {r.n}</span> : null}</span>
              {r.done && r.ms >= 50 &&<span className="tnum shrink-0 text-[12.5px] text-[var(--ac-faint)]">{secs(r.ms)}</span>}
            </li>
          );
        })}
      </ol>
      {finished && total > 0 && (
        <p className="tnum mt-[10px] text-[13px] text-[var(--ac-sub)]">Worked for {secs(total)} · {agents} {agents === 1 ? "agent" : "agents"} · {usd(cost)}</p>
      )}
      {mine.length > 0 && (
        <div className="mt-[12px]">
          <p className="text-[12.5px] font-medium text-[var(--ac-sub)]">Last calls</p>
          <ul className="mt-[4px] flex flex-col gap-[4px]">
            {mine.map((s, i) => <li key={i} className="flex justify-between gap-3 text-[13px] text-[var(--ac-ink)]"><span className="min-w-0 truncate">{s.summary}</span>{s.costUsd > 0 && <span className="tnum shrink-0 text-[var(--ac-faint)]">{usd(s.costUsd)}</span>}</li>)}
          </ul>
        </div>
      )}
      <style>{CSS}</style>
    </div>
  );
}

const CSS = `
.ap-card{padding:14px 10px 4px}
.ap-slide{display:flex;flex-direction:column;align-items:center;text-align:center;animation:ap-in .45s cubic-bezier(.2,.8,.2,1)}
.ap-scene{display:flex;align-items:center;justify-content:center;gap:14px;height:64px;margin-top:10px;transform:scale(.78)}
.ap-title{margin-top:10px;color:#1d1f22;font-size:14.5px;font-weight:600}
.ap-line{margin-top:3px;color:#5d6270;font-size:12.5px;line-height:1.4;max-width:280px}
.ap-accent{color:#2257d6}
.ap-orb-light .orb-canvas{filter:invert(1) hue-rotate(180deg) saturate(.85) brightness(1.03)}
.ap-orb-light .orb-fallback{background:radial-gradient(circle at 35% 30%,#ffffff 0%,#e8eef9 60%,#c9d7f2 100%)}
.ap-orb-light .orb-shell{border-radius:50%;box-shadow:0 2px 10px rgb(34 87 214/.12),inset 0 0 0 1px rgb(255 255 255/.8)}
.ap-doc{width:62px;height:78px;border-radius:6px;background:#ffffff;padding:9px 7px;display:flex;flex-direction:column;gap:6px;box-shadow:0 0 0 1px rgb(16 24 40/.08),0 6px 18px rgb(16 24 40/.1)}
.ap-docline{height:4px;border-radius:2px;background:#c9d7f2;animation:ap-read 1.8s ease-in-out infinite}
.ap-sort{display:flex;gap:8px}
.ap-bin{position:relative;width:62px;height:74px;border-radius:8px;border:1px dashed rgb(34 87 214/.45);display:flex;flex-direction:column-reverse;align-items:center;gap:5px;padding:16px 0 6px}
.ap-bin-out{border-color:rgb(16 24 40/.2)}
.ap-binlabel{position:absolute;top:3px;font-size:9px;color:#6b7080}
.ap-tile{width:40px;height:14px;border-radius:4px;background:#9db8f2;animation:ap-drop 2.6s cubic-bezier(.2,.8,.2,1) infinite}
.ap-tile-out{background:#d7dae1}
.ap-crit{display:flex;flex-direction:column;gap:9px}
.ap-crit li{display:flex;align-items:center;gap:8px;animation:ap-tick 1.8s ease-in-out infinite}
.ap-mark{width:18px;height:18px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:11px;font-weight:700;color:#1a1614}
.ap-mark-met{background:#c9d7f2}.ap-mark-violated{background:#e0654a}.ap-mark-unclear{background:#e8b84a}
.ap-critline{width:58px;height:4px;border-radius:2px;background:#d7dae1}
.ap-pulse{animation:ap-pulse 1.1s ease-in-out infinite}
@keyframes ap-in{from{opacity:0;transform:translateY(4px)}to{opacity:1;transform:none}}
@keyframes ap-read{0%,100%{background:#cfc9bf}40%{background:#9db8f2}}
@keyframes ap-drop{0%{opacity:0;transform:translateY(-22px)}25%,80%{opacity:1;transform:none}100%{opacity:0}}
@keyframes ap-tick{0%,100%{opacity:.55}50%{opacity:1}}
@keyframes ap-pulse{0%,100%{box-shadow:0 0 0 0 rgb(157 184 242/.55)}50%{box-shadow:0 0 0 5px rgb(157 184 242/0)}}
.ap-still *,.ap-still{animation:none!important}
@media (prefers-reduced-motion:reduce){.ap-slide,.ap-docline,.ap-tile,.ap-crit li,.ap-pulse{animation:none!important}}
`;
