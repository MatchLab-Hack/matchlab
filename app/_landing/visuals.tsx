import type { CSSProperties, ReactNode } from "react";
import sample from "./sample.json";

// Product visuals for the landing. All content is real MatchLab output for TREC CT 2022 demo patient 12
// (sample.json, captured from POST /api/match on the production app). No real patient data.

type Status = "met" | "violated" | "unclear";
type Crit = { text: string; kind: "inclusion" | "exclusion"; status: Status; evidence?: string; question?: string };
type Trial = { nctId: string; title: string; score: number; verdict: "eligible" | "excluded" | "not_relevant"; criteria: Crit[] };

export const SAMPLE = sample as unknown as { patientId: string; note: string; costUsd: number; latencyMs: number; models: string[]; trials: Trial[] };
const TRIALS = SAMPLE.trials;
const TOP = TRIALS.find((t) => t.verdict === "eligible") ?? TRIALS[0];
const STATUS_LABEL: Record<Status, string> = { met: "Met", violated: "Violated", unclear: "Unclear" };
const VERDICT_LABEL = { eligible: "Likely eligible", excluded: "Excluded", not_relevant: "Not relevant" } as const;

const v = (o: Record<string, string | number>) => o as CSSProperties;
const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s);

/** Splits text into per-character spans for the staggered text reveal. */
export function RevealText({ text, base = 0 }: { text: string; base?: number }) {
  // Characters animate one by one; words stay unbroken and wrap at the real spaces between them.
  let c = 0;
  const words = text.split(" ");
  return (
    <span aria-label={text}>
      {words.map((w, wi) => (
        <span key={wi} aria-hidden>
          <span style={{ whiteSpace: "nowrap" }}>
            {[...w].map((ch) => { const i = c++; return <span key={i} className="ml-tr" style={v({ "--c": i, "--base": `${base}ms` })}>{ch}</span>; })}
          </span>
          {wi < words.length - 1 ? (c++, " ") : ""}
        </span>
      ))}
    </span>
  );
}

/** The note with every quoted evidence sentence marked. */
function MarkedNote({ note, quotes, limit }: { note: string; quotes: string[]; limit?: number }) {
  const parts: ReactNode[] = [];
  let rest = limit ? note.slice(0, limit) : note;
  const qs = [...new Set(quotes)].filter((q) => q && rest.includes(q));
  let k = 0;
  while (rest) {
    let best = -1, bq = "";
    for (const q of qs) { const i = rest.indexOf(q); if (i >= 0 && (best < 0 || i < best)) { best = i; bq = q; } }
    if (best < 0) { parts.push(rest); break; }
    parts.push(rest.slice(0, best));
    parts.push(<mark key={k++} className="ml-mark" style={{ color: "inherit" }}>{bq}</mark>);
    rest = rest.slice(best + bq.length);
  }
  return <>{parts}{limit && note.length > limit ? "…" : ""}</>;
}

function Icon({ d, size = 14 }: { d: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
}
const I_CHECK = "M4.5 10.5l3.5 3.5 7.5-8";
const I_X = "M5 5l10 10M15 5L5 15";
const I_Q = "M7.5 7.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7M10 15h.01";
const statusIcon = (s: Status) => (s === "met" ? I_CHECK : s === "violated" ? I_X : I_Q);

// An exclusion criterion reads from the patient's side: met = "Not excluded" (green), violated = "Excludes" (red).
const EXCL_LABEL: Record<Status, string> = { met: "Not excluded", violated: "Excludes", unclear: "Unclear" };

export function StatusChip({ s, kind = "inclusion" }: { s: Status; kind?: Crit["kind"] }) {
  return <span className="ml-chip" data-s={s}><Icon d={statusIcon(s)} size={11} />{(kind === "exclusion" ? EXCL_LABEL : STATUS_LABEL)[s]}</span>;
}

/** The models in the product path today, each with its role. */
const ROLES = [["Nemotron 3.5 Super VL", "reads + orchestrates"], ["Nemotron Super", "judges"], ["Qwen3-Embedding", "retrieves"]] as const;

/** Our mark: two overlapping rings (patient and trial). */
export function Mark({ size = 22, dotted = false }: { size?: number; dotted?: boolean }) {
  if (dotted) {
    const ring = (cx: number, o: number) => Array.from({ length: 14 }, (_, i) => {
      const a = (i / 14) * Math.PI * 2;
      return <circle key={`${cx}-${i}`} cx={cx + Math.cos(a) * 7} cy={17 + Math.sin(a) * 7} r={1.15} opacity={o} />;
    });
    return <svg width={size} height={size} viewBox="0 0 34 34" fill="currentColor" aria-hidden>{ring(13.5, 1)}{ring(20.5, 0.55)}</svg>;
  }
  return (
    <svg width={size} height={size} viewBox="0 0 34 34" fill="none" stroke="currentColor" strokeWidth="2.6" aria-hidden>
      <circle cx="13.5" cy="17" r="7" />
      <circle cx="20.5" cy="17" r="7" opacity=".55" />
    </svg>
  );
}

/* ---------------- Hero product stage ---------------- */

export function HeroStage() {
  const quotes = TOP.criteria.map((c) => c.evidence ?? "");
  const unclear = TOP.criteria.filter((c) => c.status === "unclear" && c.question);
  const met = TOP.criteria.filter((c) => c.status === "met").length;
  return (
    <div className="ml-ui" data-anim style={{ borderRadius: 12, overflow: "hidden", fontSize: 13 }}>
      <div className="ml-ui-head" style={{ padding: "12px 18px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
          <span style={{ color: "var(--ui-ink)" }}><Mark size={20} /></span>
          {["Screen", "Batch", "Eval", "Models"].map((t, i) => (
            <span key={t} style={{ padding: "4px 10px", borderRadius: 5, background: i === 0 ? "rgb(250 251 247 / .07)" : undefined, color: i === 0 ? "var(--ui-ink)" : undefined }}>{t}</span>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span className="ml-chip"><span className="ml-dot-live" />Screening done</span>
          <span className="ml-chip" style={{ color: "#a9c08a" }}>NVIDIA Nemotron</span>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "320px minmax(0, 1fr) 360px", minHeight: 640 }}>
        <aside style={{ borderRight: "1px solid var(--ui-line)", padding: "20px 20px 24px", display: "flex", flexDirection: "column", gap: 14 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
            <b style={{ fontWeight: 500, fontSize: 14 }}>Patient {SAMPLE.patientId}</b>
            <span className="ml-ui-mono">TREC CT 2022 demo</span>
          </div>
          <p className="ml-a" style={v({ "--i": 1, "--base": "1500ms", color: "var(--ui-muted)", lineHeight: "21px", fontSize: 13 })}>
            <MarkedNote note={SAMPLE.note} quotes={quotes} />
          </p>
          <div style={{ marginTop: "auto", display: "flex", flexDirection: "column", gap: 6 }}>
            <span className="ml-ui-mono">Personal data removed from the text before every model call</span>
            <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
              {ROLES.map(([m, role]) => <span key={m} className="ml-chip"><span style={{ color: "var(--ui-ink)" }}>{m}</span>{role}</span>)}
            </div>
          </div>
        </aside>
        <section style={{ minWidth: 0, padding: "20px 22px 24px", display: "flex", flexDirection: "column", gap: 18 }}>
          <div>
            <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 8 }}>
              <b style={{ fontWeight: 500, fontSize: 14 }}>Ranked trials</b>
              <span className="ml-ui-mono">{TRIALS.length} of the open candidates</span>
            </div>
            <div style={{ border: "1px solid var(--ui-line)", borderRadius: 6 }}>
              {TRIALS.map((t, i) => (
                <div key={t.nctId} className="ml-ui-row ml-a" style={v({ "--i": i, "--base": "1700ms", background: i === 0 ? "rgb(250 251 247 / .035)" : "transparent" })}>
                  <span className="ml-ui-mono" style={{ width: 14 }}>{i + 1}</span>
                  <span className="ml-ui-mono" style={{ width: 92 }}>{t.nctId}</span>
                  <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: i === 0 ? "var(--ui-ink)" : "var(--ui-muted)" }}>{t.title}</span>
                  <div className="ml-bar" style={{ width: 52, flex: "none" }}><i style={v({ "--w": Math.max(0.03, t.score), "--i": i, "--base": "1900ms" })} /></div>
                  <span className="ml-chip" data-s={t.verdict} style={{ width: 98, justifyContent: "center" }}>{VERDICT_LABEL[t.verdict]}</span>
                </div>
              ))}
            </div>
          </div>
          <div style={{ border: "1px solid var(--ui-line)", borderRadius: 6, flex: 1 }}>
            <div className="ml-ui-head">
              <span style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0 }}>
                <span className="ml-dot-live" />
                <b style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}><RevealText text={TOP.title} base={2100} /></b>
              </span>
              <span className="ml-ui-mono" style={{ whiteSpace: "nowrap", flex: "none" }}>{met} of {TOP.criteria.length} met · {unclear.length} to ask</span>
            </div>
            {TOP.criteria.map((c, i) => (
              <div key={i} className="ml-ui-row ml-a" style={v({ "--i": i, "--base": "2400ms", alignItems: "flex-start" })}>
                <span className="ml-ui-mono" style={{ width: 70, paddingTop: 2, textTransform: "uppercase", fontSize: 10 }}>{c.kind}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ color: "var(--ui-ink)" }}>{clip(c.text, 96)}</div>
                  {c.evidence && <div style={{ color: "var(--ui-muted)", marginTop: 3, fontStyle: "italic" }}>“{clip(c.evidence, 110)}”</div>}
                  {c.question && <div style={{ color: "#e2b660", marginTop: 3 }}>Ask: {clip(c.question, 110)}</div>}
                </div>
                <span className="ml-a-node" style={v({ "--i": i, "--base": "2600ms" })}><StatusChip s={c.status} kind={c.kind} /></span>
              </div>
            ))}
          </div>
        </section>
        {/* Quiet summary column: the floating follow-up card sits over its lower part, never over the ranked list. */}
        <aside style={{ borderLeft: "1px solid var(--ui-line)", padding: "20px 20px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
          <b style={{ fontWeight: 500, fontSize: 14 }}>This screening</b>
          {[
            ["Time", `${(SAMPLE.latencyMs / 1000).toFixed(1)} s`],
            ["Model cost", `$${SAMPLE.costUsd.toFixed(4)}`],
            ["Trials ranked", String(TRIALS.length)],
            ["Likely eligible", String(TRIALS.filter((t) => t.verdict === "eligible").length)],
          ].map(([k, val], i) => (
            <div key={k} className="ml-a" style={v({ "--i": i, "--base": "1800ms", display: "flex", justifyContent: "space-between", alignItems: "baseline", paddingBottom: 8, borderBottom: "1px solid var(--ui-line)" })}>
              <span style={{ color: "var(--ui-muted)" }}>{k}</span>
              <span style={{ color: "var(--ui-ink)", fontSize: 15, fontVariantNumeric: "tabular-nums" }}>{val}</span>
            </div>
          ))}
          <span className="ml-ui-mono" style={{ marginTop: "auto" }}>Decision support only. The physician decides.</span>
        </aside>
      </div>
    </div>
  );
}

export function HeroFloat() {
  const unclear = TOP.criteria.filter((c) => c.status === "unclear" && c.question);
  return (
    <div className="ml-ui" data-anim style={{ width: 400, borderRadius: 10, boxShadow: "0 0 0 1px rgb(250 251 247 / .08), 0 30px 80px -24px rgb(0 0 0 / .6)" }}>
      <div className="ml-ui-head"><b>Follow-up for the study nurse</b><span className="ml-ui-mono">{TOP.nctId}</span></div>
      <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 10 }}>
        <p style={{ color: "var(--ui-muted)" }}>The note does not settle these criteria. Ask before referral:</p>
        {unclear.map((c, i) => (
          <div key={i} className="ml-a" style={v({ "--i": i, "--base": "3000ms", padding: "10px 12px", borderRadius: 6, background: "var(--ui-raise)", display: "flex", gap: 10 })}>
            <span style={{ color: "#e2b660", paddingTop: 1 }}><Icon d={I_Q} size={14} /></span>
            <span style={{ color: "var(--ui-ink)" }}>{clip(c.question ?? "", 120)}</span>
          </div>
        ))}
        <div className="ml-a" style={v({ "--i": 3, "--base": "3000ms", marginTop: 4, padding: "10px 12px", borderRadius: 6, boxShadow: "inset 0 0 0 1px var(--ui-line)", color: "var(--ui-subtle)" })}>
          Ask MatchLab about this trial<span className="ml-caret" />
        </div>
      </div>
    </div>
  );
}

/* ---------------- How it works: step visuals ---------------- */

function Frame({ tone, children }: { tone?: string; children: ReactNode }) {
  return <div className="ml-frame" data-tone={tone}>{children}</div>;
}

export function StepRetrieval() {
  return (
    <Frame>
      <div className="ml-ui" data-anim>
        <div className="ml-ui-head"><b>Candidate trials</b><span className="ml-ui-mono">ClinicalTrials.gov cache</span></div>
        <div className="ml-ui-row ml-a" style={v({ "--i": 0 })}>
          <span className="ml-chip">Patient {SAMPLE.patientId}</span>
          <span style={{ flex: 1, color: "var(--ui-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{clip(SAMPLE.note, 90)}</span>
        </div>
        {TRIALS.map((t, i) => (
          <div key={t.nctId} className="ml-ui-row ml-a" style={v({ "--i": i + 1, "--base": "120ms" })}>
            <span className="ml-ui-mono" style={{ width: 12 }}>{i + 1}</span>
            <span className="ml-ui-mono" style={{ width: 90 }}>{t.nctId}</span>
            <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{t.title}</span>
          </div>
        ))}
        <div className="ml-ui-foot"><span className="ml-dot-live" />Ranked by Qwen3-Embedding-8B on Nebius Token Factory</div>
      </div>
    </Frame>
  );
}

/** Document intake: a synthetic clinic letter becomes the pseudonymized summary. */
export function StepIntake() {
  const sentences = SAMPLE.note.split(/(?<=\.)\s+/).slice(0, 4);
  return (
    <Frame tone="sage">
      <div data-anim style={{ display: "grid", gridTemplateColumns: "minmax(0, 0.9fr) minmax(0, 1.1fr)", gap: 14, alignItems: "center" }}>
        <div className="ml-a" style={v({ "--i": 0, background: "#f7f5ef", color: "#2b2622", borderRadius: 4, padding: "16px 16px 18px", boxShadow: "0 18px 40px -18px rgb(0 0 0 / .5)", transform: "rotate(-1.2deg)", fontSize: 11, lineHeight: "16px" })}>
          <div style={{ fontFamily: "var(--font-serif)", fontSize: 15, marginBottom: 8 }}>Clinic letter</div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 4 }}>Patient <span className="ml-redact" style={{ width: 70, height: 9 }} /></div>
          <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 10 }}>Born <span className="ml-redact" style={{ width: 48, height: 9 }} /> MRN <span className="ml-redact" style={{ width: 40, height: 9 }} /></div>
          {sentences.map((s, i) => <p key={i} style={{ margin: "0 0 4px", color: "#5c5650" }}>{s}</p>)}
          <div style={{ marginTop: 8, height: 1, background: "rgb(26 22 20 / .12)" }} />
          <div style={{ marginTop: 6, color: "#8a847c" }}>Synthetic demo document</div>
        </div>
        <div className="ml-ui">
          <div className="ml-ui-head"><b>Patient summary</b><span className="ml-ui-mono">Nemotron 3.5 Super VL</span></div>
          <div style={{ padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="ml-a" style={v({ "--i": 2, display: "flex", gap: 6, flexWrap: "wrap" })}>
              <span className="ml-chip" data-s="met"><Icon d={I_CHECK} size={11} />Read</span>
              <span className="ml-chip">Name removed</span>
              <span className="ml-chip">Date of birth removed</span>
              <span className="ml-chip">ID removed</span>
            </div>
            <p className="ml-a" style={v({ "--i": 3, color: "var(--ui-ink)", lineHeight: "19px" })}>{clip(SAMPLE.note, 210)}</p>
          </div>
          <div className="ml-ui-foot">English, pseudonymized, ready for screening</div>
        </div>
      </div>
    </Frame>
  );
}

export function StepCriteria() {
  return (
    <Frame tone="mauve">
      <div className="ml-ui" data-anim>
        <div className="ml-ui-head"><b>{clip(TOP.title, 46)}</b><span className="ml-ui-mono">Nemotron 3 Super 120B</span></div>
        {TOP.criteria.map((c, i) => (
          <div key={i} className="ml-ui-row ml-a" style={v({ "--i": i })}>
            <span className="ml-ui-mono" style={{ width: 66, textTransform: "uppercase", fontSize: 10 }}>{c.kind}</span>
            <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{c.text}</span>
            <span className="ml-a-node" style={v({ "--i": i, "--base": "350ms" })}><StatusChip s={c.status} kind={c.kind} /></span>
          </div>
        ))}
        <div className="ml-ui-foot">temperature 0 · json_schema output · one retry</div>
      </div>
    </Frame>
  );
}

export function StepEvidence() {
  const ev = TOP.criteria.find((c) => c.evidence && c.evidence.length > 40) ?? TOP.criteria.find((c) => c.evidence);
  const q = TOP.criteria.find((c) => c.question);
  return (
    <Frame tone="slate">
      <div className="ml-ui" data-anim>
        <div className="ml-ui-head"><b>Evidence</b><span className="ml-ui-mono">quoted from the note</span></div>
        <div style={{ padding: "14px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div className="ml-a" style={v({ "--i": 0, color: "var(--ui-muted)", lineHeight: "20px" })}>
            <span className="ml-ui-mono" style={{ display: "block", marginBottom: 6 }}>{ev?.kind.toUpperCase()} · {clip(ev?.text ?? "", 40)}</span>
            “<mark className="ml-mark" style={{ color: "var(--ui-ink)" }}>{ev?.evidence}</mark>”
          </div>
          <div className="ml-a" style={v({ "--i": 2, padding: "12px", borderRadius: 6, background: "var(--ui-raise)" })}>
            <span className="ml-ui-mono" style={{ display: "block", marginBottom: 6, color: "#e2b660" }}>UNCLEAR · FOLLOW-UP QUESTION</span>
            <span style={{ color: "var(--ui-ink)" }}><RevealText text={q?.question ?? ""} base={500} /></span><span className="ml-caret" />
          </div>
        </div>
        <div className="ml-ui-foot">Decision support only. The physician decides.</div>
      </div>
    </Frame>
  );
}
