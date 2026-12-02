"use client";
import "./tokens.css";
import "./landing.css";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { mono, sans, serif } from "@/app/fonts";
import { fmtScore, shortName, usd, type ConfigStat, type LandingStats } from "./format";
import HeroBackdrop from "@/app/components/hero-stage/HeroBackdrop";
import { GITHUB_URL, GitHubIcon } from "@/app/components/GitHubLink";
import { HERO_VIDEO, HeroVideo } from "./HeroVideo";
import TrySample from "./TrySample";
import { HeroFloat, HeroStage, Mark, StepCriteria, StepEvidence, StepIntake, StepRetrieval } from "./visuals";

const v = (o: Record<string, string | number>) => o as CSSProperties;
// The agent is the app: every "Try MatchLab" goes there. The classic screen stays at /screen.
const DEMO = "/agent";
const CTA = "Try MatchLab";

function Arrow() {
  return <svg width="14" height="14" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 10h12M11 5l5 5-5 5" /></svg>;
}

/* ---------- Dot-reveal headline ---------- */

function hash(n: number) {
  let x = (n * 2654435761) >>> 0;
  return () => ((x = (x ^ (x << 13)) >>> 0, x = (x ^ (x >>> 17)) >>> 0, x = (x ^ (x << 5)) >>> 0), (x % 1000) / 1000);
}
function Dots({ seed }: { seed: number }) {
  const r = hash(seed + 7);
  const n = 5 + Math.floor(r() * 5);
  return (
    <svg className="ml-dch-dots" viewBox="0 0 10 12" aria-hidden>
      {Array.from({ length: n }, (_, i) => <circle key={i} cx={1 + r() * 8} cy={2 + r() * 9} r={0.45 + r() * 1.35} />)}
    </svg>
  );
}
function DotHeadline({ text, start }: { text: string; start: boolean }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !start) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { el.dataset.done = ""; return; }
    const chars = [...el.querySelectorAll<HTMLElement>(".ml-dch")];
    const timers: number[] = [];
    timers.push(window.setTimeout(() => { el.dataset.state = "dots"; }, 420));
    chars.forEach((c, i) => timers.push(window.setTimeout(() => { c.dataset.shown = ""; }, 700 + i * 32)));
    timers.push(window.setTimeout(() => { el.dataset.done = ""; }, 700 + chars.length * 32 + 200));
    return () => timers.forEach(clearTimeout);
  }, [start]);
  const words = text.split(" ");
  let n = 0;
  return (
    <h1 ref={ref} className="ml-h1 ml-dots" aria-label={text}>
      <span aria-hidden>
        {words.map((w, wi) => (
          <span key={wi}>
            <span className="ml-dots-line">
              {[...w].map((ch) => { const i = n++; return <span key={i} className="ml-dch"><Dots seed={i * 31 + ch.charCodeAt(0)} /><span className="ml-dch-l">{ch}</span></span>; })}
            </span>
            {wi < words.length - 1 ? " " : ""}
          </span>
        ))}
      </span>
    </h1>
  );
}

/* ---------- Measured advantage ---------- */

function Advantage({ stats }: { stats: LandingStats }) {
  const cfgs = stats.configs.slice(0, 7);
  const oursIdx = Math.max(0, cfgs.findIndex((c) => c.ours));
  const [active, setActive] = useState(oursIdx);
  const [paused, setPaused] = useState(false);
  const c = cfgs[active];
  const lo = Math.max(0, Math.min(1 / 3, ...cfgs.map((x) => x.score.lo)) - 0.05);
  const hi = Math.min(1, Math.max(...cfgs.map((x) => x.score.hi)) + 0.05);
  const x = (val: number) => `${((val - lo) / (hi - lo)) * 100}%`;
  const s = (val: number) => fmtScore(val, stats.metric);
  const kind = (k: string) => (k === "no-model" ? "No model" : k.startsWith("open") ? "Open weights" : k === "closed-model" ? "Closed" : k === "teacher" ? "Open, large" : k);
  const name = (k: ConfigStat) => (k.ours ? `MatchLab demo: ${shortName(k.label)}` : shortName(k.label));
  return (
    <section id="advantage" className="ml-section ml-adv" data-theme-section="light">
      <div className="ml-container">
        <div className="ml-adv-top">
          <h2 className="ml-h2" data-reveal>Measured on {stats.pairs} patient-trial pairs, not claimed.</h2>
          <div data-reveal style={v({ "--d": "80ms" })}>
            <p className="ml-lead">
              Every configuration runs on the same {stats.test} test set: {stats.pairs} pairs from {stats.patients} patients, three classes, never trained on.
              {stats.bootstrap ? ` Confidence intervals from ${stats.bootstrap}.` : ""}
            </p>
            <p style={{ marginTop: 24 }}><Link className="ml-link" href="/eval">See the full eval and raw data <Arrow /></Link></p>
            {stats.stub && <p className="ml-stub">Preview run: the eval page shows when the full Token Factory run lands.</p>}
          </div>
        </div>
        <div className="ml-adv-grid" data-reveal style={v({ "--d": "120ms" })}>
          <div className="ml-tabs" role="tablist" aria-label="Configurations" data-paused={paused ? "" : undefined} onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)} style={v({ "--tab-ms": "5000ms" })}>
            {cfgs.map((k, i) => (
              <button key={k.id} role="tab" aria-selected={i === active} className="ml-tab" onClick={() => setActive(i)}>
                <span className="ml-tab-top"><b title={k.label}>{name(k)}</b><span>{kind(k.kind)}</span><em>{s(k.score.value)}</em></span>
                <span className="ml-tab-prog"><i onAnimationEnd={() => setActive((a) => (a + 1) % cfgs.length)} /></span>
              </button>
            ))}
          </div>
          <div className="ml-detail" role="tabpanel" aria-label={c.label}>
            <div className="ml-detail-head"><Mark size={16} /><b>{shortName(c.label)}</b><span>{c.models.length ? c.models.map((m) => m.split("/").pop()).join(" → ") : "no model call"}</span></div>
            <div className="ml-detail-body">
              <div className="ml-kpis">
                <div className="ml-kpi"><small>{stats.metric === "macro-F1" ? "Macro-F1, 3 classes" : "Accuracy, 3 classes"}</small><strong>{s(c.score.value)}</strong><span>95% CI {s(c.score.lo)} to {s(c.score.hi)}</span></div>
                <div className="ml-kpi"><small>Model cost per patient</small><strong>{usd(c.costPerPatientUsd)}</strong><span>{c.costPerPatientUsd === 0 ? "keyword baseline" : "Token Factory list prices"}</span></div>
                <div className="ml-kpi"><small>Latency p50 per pair</small><strong>{c.latencyP50Ms ? (c.latencyP50Ms < 1000 ? `${c.latencyP50Ms.toFixed(0)} ms` : `${(c.latencyP50Ms / 1000).toFixed(1)} s`) : "-"}</strong><span>{c.latencyP50Ms ? "API time, retries included" : "not measured in this run"}</span></div>
              </div>
              <div className="ml-ci" aria-hidden>
                <div className="ml-ci-chance" style={{ left: x(1 / 3) }}><span>chance ≈ {s(1 / 3)}</span></div>
                {cfgs.map((k: ConfigStat, i) => (
                  <div key={k.id} className="ml-ci-row" data-dim={i === active ? undefined : ""} data-ours={k.ours ? "" : undefined} style={{ top: 26 + i * (170 / Math.max(1, cfgs.length - 1 || 1)) }}>
                    <span className="ml-ci-wh" style={{ left: x(k.score.lo), width: `calc(${x(k.score.hi)} - ${x(k.score.lo)})` }} />
                    <span className="ml-ci-pt" style={{ left: x(k.score.value) }} />
                  </div>
                ))}
              </div>
            </div>
            <div className="ml-detail-foot"><span>Whiskers: 95% confidence interval</span><span>·</span><span>{stats.test}, {stats.pairs} pairs</span></div>
          </div>
        </div>
        {stats.headline.length > 0 && (
          <div className="ml-metric">
            {stats.headline.slice(0, 3).map((h, i) => (
              <div key={h.text} className="ml-metric-tile" data-reveal style={v({ "--d": `${i * 80}ms` })}><strong>{h.big}</strong><p>{h.text}</p></div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

/* ---------- Page ---------- */

export default function Landing({ stats }: { stats: LandingStats | null }) {
  const root = useRef<HTMLDivElement>(null);
  const [intro, setIntro] = useState<"pending" | "run">("pending");
  const [scrolled, setScrolled] = useState(false);
  const fontVars = useMemo(() => `${serif.variable} ${sans.variable} ${mono.variable}`, []);
  // The hero mock's summary shows the demo model's numbers from the eval report.
  const ours = stats?.configs.find((c) => c.ours);
  const demoNumbers = ours && stats ? { score: `${fmtScore(ours.score.value, stats.metric)}`, metric: stats.metric, cost: usd(ours.costPerPatientUsd) } : undefined;

  // Intro cue, scroll reveals, theme flip and hover dot fields.
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    el.dataset.js = "";
    // Hold the splash briefly so the first painted frame is the full dark gradient, then run the sequence.
    const raf = window.setTimeout(() => setIntro("run"), 320);

    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { (e.target as HTMLElement).dataset.in = ""; io.unobserve(e.target); }
    }, { rootMargin: "0px 0px -12% 0px", threshold: 0.12 });
    el.querySelectorAll("[data-reveal], [data-anim]").forEach((n) => io.observe(n));

    const sections = [...el.querySelectorAll<HTMLElement>("[data-theme-section]")];
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        const mid = window.innerHeight * 0.5;
        let theme = "light";
        for (const s of sections) { const r = s.getBoundingClientRect(); if (r.top <= mid && r.bottom > mid) theme = s.dataset.themeSection ?? "light"; }
        if (el.dataset.theme !== theme) el.dataset.theme = theme;
        setScrolled(window.scrollY > 40);
      });
    };
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });

    const frames = [...el.querySelectorAll<HTMLElement>(".ml-frame")];
    const move = (ev: PointerEvent) => {
      const f = ev.currentTarget as HTMLElement;
      const r = f.getBoundingClientRect();
      f.style.setProperty("--mx", `${ev.clientX - r.left}px`);
      f.style.setProperty("--my", `${ev.clientY - r.top}px`);
    };
    const enter = (ev: PointerEvent) => { (ev.currentTarget as HTMLElement).dataset.dots = ""; };
    const leave = (ev: PointerEvent) => { delete (ev.currentTarget as HTMLElement).dataset.dots; };
    frames.forEach((f) => { f.addEventListener("pointermove", move); f.addEventListener("pointerenter", enter); f.addEventListener("pointerleave", leave); });

    return () => {
      clearTimeout(raf);
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      frames.forEach((f) => { f.removeEventListener("pointermove", move); f.removeEventListener("pointerenter", enter); f.removeEventListener("pointerleave", leave); });
    };
  }, []);

  return (
    <div ref={root} className={`ml-landing ${fontVars}`} data-intro={intro}>
      <div className="ml-splash" aria-hidden />

      <header className="ml-header">
        <div className="ml-wide ml-header-inner">
          <div className="ml-pill">
            <Link href="/" className="ml-brand" aria-label="MatchLab home">
              <Mark size={22} />
              <span style={{ display: "inline-block", overflow: "hidden", whiteSpace: "nowrap", maxWidth: scrolled ? 0 : 120, opacity: scrolled ? 0 : 1, transition: "max-width .45s var(--ease-reveal), opacity .3s ease" }}>MatchLab</span>
            </Link>
          </div>
          <nav className="ml-pill" aria-label="Landing">
            <a className="ml-nav-link ml-nav-hide" href="#how">How it works</a>
            <a className="ml-nav-link ml-nav-hide" href="#advantage">Evidence</a>
            <a className="ml-nav-link ml-nav-hide" href="#privacy">Privacy</a>
            <span className="ml-nav-sep ml-nav-hide" />
            <Link className="ml-nav-link" href="/eval">Results</Link>
            <Link className="ml-nav-link ml-nav-hide" href="/how-it-works">How it&apos;s built</Link>
            <a className="ml-nav-link ml-nav-hide" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" aria-label="Code on GitHub" title="MatchLab on GitHub" style={{ gap: 6 }}><GitHubIcon />Code</a>
            <Link className="ml-btn ml-nav-cta" href={DEMO}>{CTA}</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="ml-hero" data-theme-section="light">
          <div className="ml-swirl" aria-hidden><i /><i /><i /></div>
          <HeroBackdrop />
          <div className="ml-container ml-hero-copy">
            <DotHeadline text="The right trial for every patient." start={intro === "run"} />
            <p className="ml-lead ml-intro" style={v({ "--intro-delay": "0.55s" })}>
              MatchLab reads a patient&apos;s letter or summary, checks every inclusion and exclusion criterion, quotes the evidence and asks what is missing. On open NVIDIA Nemotron models, in seconds.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", columnGap: 12 }}>
              <Link className="ml-btn ml-intro" href={DEMO} style={v({ "--intro-delay": "0.8s" })}>{CTA}</Link>
              <a className="ml-btn ml-btn-ghost ml-intro" href={GITHUB_URL} target="_blank" rel="noopener noreferrer" style={v({ "--intro-delay": "0.9s" })}><GitHubIcon />View on GitHub</a>
            </div>
          </div>
          <div className="ml-wide">
            {HERO_VIDEO ? (
              /* Product loop in the same dark frame; fixed aspect ratio, so nothing shifts while it loads. */
              <div className="ml-stage-wrap" style={{ maxWidth: 1266, marginInline: "auto" }}>
                <div className="ml-stage"><HeroVideo {...HERO_VIDEO} /></div>
              </div>
            ) : (
              <div className="ml-stage-wrap" style={{ maxWidth: 1312, marginInline: "auto" }}>
                <div className="ml-stage" style={{ marginRight: 46 }}>
                  <HeroStage demo={demoNumbers} />
                  <div className="ml-stage-scrim" />
                </div>
                <div className="ml-stage" style={{ position: "absolute", right: 0, top: 268, zIndex: 6 }}>
                  <HeroFloat />
                </div>
              </div>
            )}
          </div>
          <div className="ml-trust ml-wide" data-reveal>
            <span className="ml-trust-label">Built on open models and open data</span>
            {/* Official logo files, unmodified; sources and terms in public/logos/SOURCES.md. Nominative use only. */}
            <ul className="ml-trust-row">
              <li><span className="ml-logo-slot"><span className="ml-logo-mono" role="img" aria-label="NVIDIA" style={v({ "--logo": "url(/logos/nvidia.svg)", "--brand": "#1D1F22" })} /></span><small>Nemotron</small></li>
              <li><span className="ml-logo-slot"><img className="ml-logo" src="/logos/nebius.svg" alt="Nebius" width={131} height={36} style={{ height: 24 }} /></span><small>Token Factory</small></li>
              <li><span className="ml-logo-slot"><span className="ml-logo-mono" role="img" aria-label="Qwen" style={v({ "--logo": "url(/logos/qwen.svg)", "--brand": "#6950EF" })} /></span><small>Qwen3 Embedding</small></li>
              <li><span className="ml-logo-slot"><img className="ml-logo" src="/logos/clinicaltrials-gov.svg" alt="ClinicalTrials.gov" width={251} height={38} style={{ height: 26 }} /></span><small>ClinicalTrials.gov API</small></li>
              <li><span className="ml-logo-slot"><span className="ml-logo-word">TREC</span></span><small>TREC CT 2022</small></li>
            </ul>
          </div>
          {/* Only partners the product or the benchmark really uses, each with its role. Same logo rules as the bar above. */}
          <div className="ml-container ml-stack">
            <h2 className="ml-stack-title" data-reveal>What MatchLab runs on</h2>
            <ul className="ml-stack-list">
              {[
                { name: "NVIDIA Nemotron", logos: [<span key="n" className="ml-logo-mono" role="img" aria-label="NVIDIA" style={v({ "--logo": "url(/logos/nvidia.svg)", "--brand": "#1D1F22" })} />], role: "Nemotron 3 Super gives every verdict. Nemotron 3.5 Super VL reads documents, orchestrates the pipeline and runs the agent chat." },
                { name: "Nebius Token Factory", logos: [<img key="b" className="ml-logo" src="/logos/nebius.svg" alt="Nebius" width={131} height={36} style={{ height: 24 }} />], role: "Serves every open model in the product, Nemotron and Qwen3 Embedding. Our specialist training job ran here too." },
                { name: "Cloudflare", logos: [<span key="c" className="ml-logo-mono" role="img" aria-label="Cloudflare" style={v({ "--logo": "url(/logos/cloudflare.svg)", "--brand": "#F38020" })} />], role: "Hosts the live app on Workers and Pages." },
                { name: "Anthropic and OpenAI", logos: [<span key="a" className="ml-logo-mono" role="img" aria-label="Anthropic" style={v({ "--logo": "url(/logos/anthropic.svg)", "--brand": "#191919", width: 26 })} />, <span key="o" className="ml-logo-mono" role="img" aria-label="OpenAI" style={v({ "--logo": "url(/logos/openai-wordmark.svg)", "--brand": "#000000", width: 86, aspectRatio: "1212 / 542" })} />], role: "Comparison baselines in our benchmark: closed models, never in the product path." },
              ].map((p, i) => (
                <li key={p.name} data-reveal style={v({ "--d": `${i * 60}ms` })}>
                  <span className="ml-stack-logos">{p.logos}</span>
                  <span className="ml-stack-text"><b>{p.name}</b><span>{p.role}</span></span>
                </li>
              ))}
            </ul>
            <p className="ml-stack-more" data-reveal><Link className="ml-link" href="/how-it-works">How MatchLab is built, with the numbers <Arrow /></Link></p>
          </div>
        </section>

        <TrySample />

        <section id="how" className="ml-section" data-theme-section="dark">
          <div className="ml-container">
            <h2 className="ml-h2 ml-how-title" data-reveal>MatchLab pre-screens patients against trial criteria, so study nurses can spend their time with patients.</h2>
            <div className="ml-steps">
              {[
                { n: "01", tag: "Intake", title: "Reads the patient's documents", body: <>Upload a photo of a doctor&apos;s letter, lab report or medication list, or paste a summary. <strong>Nemotron 3.5 Super VL</strong> reads it and writes a pseudonymized English summary.</>, vis: <StepIntake /> },
                { n: "02", tag: "Retrieval", title: "Finds the candidate trials", body: <>MatchLab embeds the summary with <strong>Qwen3-Embedding-8B</strong> and ranks open trials from a cached ClinicalTrials.gov snapshot.</>, vis: <StepRetrieval /> },
                { n: "03", tag: "Criterion check", title: "Checks every criterion", body: <><strong>NVIDIA Nemotron</strong> judges each inclusion and exclusion criterion as met, violated or unclear, at temperature 0 with a strict JSON schema.</>, vis: <StepCriteria /> },
                { n: "04", tag: "Evidence + follow-up", title: "Shows the evidence and what to ask", body: <>Every verdict quotes the exact sentence from the note. When the note is silent, MatchLab writes the <strong>follow-up question</strong> instead of guessing, and Ask MatchLab answers only from the criteria and the evidence.</>, vis: <StepEvidence /> },
              ].map((s) => (
                <div key={s.n} className="ml-step">
                  <div className="ml-step-text" data-reveal>
                    <h3 className="ml-h3">{s.title}</h3>
                    <p className="ml-lead">{s.body}</p>
                  </div>
                  <div className="ml-step-visual" data-reveal style={v({ "--d": "80ms" })}>
                    <div className="ml-eyebrow"><span>{s.n}</span><span>{s.tag}</span></div>
                    {s.vis}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ display: "flex", justifyContent: "center", marginTop: 96 }} data-reveal>
              <Link className="ml-btn" href={DEMO}>{CTA}</Link>
            </div>
          </div>
        </section>

        {stats && <Advantage stats={stats} />}

        <section id="privacy" className="ml-section" data-theme-section="light">
          <div className="ml-container">
            <h2 className="ml-h2" data-reveal style={{ maxWidth: 560 }}>Built for European trial sites.</h2>
            <div className="ml-cards">
              <div data-reveal>
                <div className="ml-card-visual" data-tone="copper">
                  <div>
                    <div className="ml-glass"><small>Patient text, before the model call</small>Patient <span className="ml-redact" style={{ width: 64 }} />, born <span className="ml-redact" style={{ width: 52 }} />, MRN <span className="ml-redact" style={{ width: 44 }} /></div>
                    <div className="ml-glass"><small>What the model sees</small>A 47-year-old man with chronic cough and progressive dyspnea…</div>
                  </div>
                  <div className="ml-glass" style={{ display: "flex", gap: 6, flexWrap: "wrap" }}><span className="ml-tag">names</span><span className="ml-tag">dates of birth</span><span className="ml-tag">IDs</span><span className="ml-tag">contact data</span></div>
                </div>
                <div className="ml-card-text"><h3>Scrubs identifiers first.</h3><p>Personal data is removed from patient text before every model call. Document photos are read by Nemotron 3.5 Super VL first; the extracted summary is scrubbed before matching. No database: demo patients are synthetic or public TREC cases.</p></div>
              </div>
              <div data-reveal style={v({ "--d": "80ms" })}>
                <div className="ml-card-visual" data-tone="greige">
                  <div className="ml-glass"><small>Criterion check</small>nvidia/nemotron-3-super-120b-a12b <span className="ml-tag" style={{ marginLeft: 6 }}>open weights</span></div>
                  <div className="ml-connector" />
                  <div className="ml-glass" style={{ alignSelf: "center" }}>Nebius Token Factory · open models</div>
                  <div className="ml-connector" />
                  <div className="ml-glass"><small>Next step</small>On-prem or EU dedicated endpoint per hospital</div>
                </div>
                <div className="ml-card-text"><h3>Open weights, EU-hostable.</h3><p>Open NVIDIA Nemotron models run on Nebius Token Factory today and can move on-prem or to a dedicated EU endpoint.</p></div>
              </div>
              <div data-reveal style={v({ "--d": "160ms" })}>
                <div className="ml-card-visual" data-tone="graphite">
                  <div className="ml-glass"><small>Note is silent</small>Unclear, so MatchLab asks instead of guessing.</div>
                  <div className="ml-connector" />
                  <div className="ml-glass"><small>Study team</small>Nurse asks the follow-up question, the physician decides. <span className="ml-tag">decision support</span></div>
                </div>
                <div className="ml-card-text"><h3>Decides nothing on its own.</h3><p>MatchLab marks criteria as unclear rather than guess. It supports the study team, the physician makes every call.</p></div>
              </div>
            </div>
          </div>
        </section>

        <section className="ml-cta" data-theme-section="dark">
          <div className="ml-cta-bg" aria-hidden />
          <div className="ml-container">
            <h2 className="ml-h2" data-reveal>Put MatchLab to work on your next trial.</h2>
            <p className="ml-lead" data-reveal style={v({ "--d": "80ms" })}>Upload a doctor&apos;s letter or paste a summary and get ranked trials, criterion-level evidence and the questions to ask, in seconds. Or screen all 50 demo patients at once.</p>
            <div className="ml-cta-actions" data-reveal style={v({ "--d": "160ms" })}>
              <Link className="ml-btn" href={DEMO}>{CTA}</Link>
              <Link className="ml-btn ml-btn-ghost" href="/batch">Screen all 50 patients</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="ml-footer" data-theme-section="dark">
        <div className="ml-foot-grid">
          <div className="ml-foot-col"><h4>Product</h4><ul><li><Link href={DEMO}>Agent</Link></li><li><Link href="/screen" style={{ fontSize: "0.85em", opacity: 0.75 }}>Classic view</Link></li><li><Link href="/batch">Batch</Link></li><li><Link href="/eval">Results</Link></li><li><Link href="/how-it-works">How it&apos;s built</Link></li></ul></div>
          <div className="ml-foot-col"><h4>Built with</h4><ul><li><span>NVIDIA Nemotron</span></li><li><span>Nebius Token Factory</span></li><li><span>ClinicalTrials.gov</span></li><li><span>TREC CT 2022</span></li><li><Link href="/how-it-works">How MatchLab is built</Link></li></ul></div>
          <div className="ml-foot-col"><h4>Team</h4><ul><li><span>Team MatchLab</span></li><li><span>Accel AI Innovate</span></li><li><span>Berlin, Dec 2026</span></li></ul></div>
          <div className="ml-foot-col">
            <div className="ml-foot-status"><span><span className="ml-dot-live" />Demo patients only</span><span>Built in Berlin</span></div>
            <a className="ml-foot-qr" href="https://matchlab-app.pages.dev/agent">
              {/* eslint-disable-next-line @next/next/no-img-element -- static SVG, generated locally (qrcode 1.5.4) */}
              <img src="/qr-agent.svg" width={88} height={88} alt="QR code: matchlab-app.pages.dev/agent" />
              <span><b>Try it yourself</b>Scan to open the agent on your phone</span>
            </a>
            <p className="ml-foot-legal" style={{ marginTop: 24 }}>Clinical trial matching on open models. Decision support only. The physician decides. Not medical advice. No database: demo patients are synthetic or public TREC cases.</p>
            <span className="ml-foot-mark"><Mark size={96} dotted /></span>
          </div>
        </div>
      </footer>
    </div>
  );
}
