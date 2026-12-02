import type { CSSProperties, ReactNode } from "react";
import Link from "next/link";
import bench from "../../public/eval/bench.json";
import { bundle } from "@/engine/trials";
import ModelsSection from "@/app/models/ModelsSection";
import "./partners.css";

export const metadata = { title: "How MatchLab works" };

// Every number on this page is read from the benchmark report (public/eval/bench.json, the /eval page's source)
// or the bundled trial snapshot. Nothing is typed in by hand; a missing figure is left out.

/* eslint-disable @typescript-eslint/no-explicit-any */
const b = bench as any;
const row = (id: string) => (b.rows as any[]).find((r) => r.id === id);
const f1 = (x?: number) => (typeof x === "number" ? x.toFixed(3).replace(/^0/, "") : undefined);
const usd = (x?: number) => (typeof x === "number" ? `$${x < 0.01 ? x.toFixed(4) : x.toFixed(2)}` : undefined);

const demo = row(b.referenceRow ?? "super-120b-nothink");
const opus = row("claude-opus-5-5");
const vsOpus = (b.comparisons as any[] | undefined)?.find((c) => c.a === demo?.id && c.b === opus?.id);
const ratio = demo && opus ? opus.metrics.costPerPatientUsd / demo.metrics.costPerPatientUsd : 0;
// Round to a readable fraction (29.6 reads as 1/30); below 10x keep one digit.
const costFraction = ratio >= 10 ? `1/${Math.round(ratio / 10) * 10}` : ratio > 1 ? `1/${ratio.toFixed(1)}` : undefined;
// The three strongest closed baselines (the full list is on /eval).
const closedRows = (b.rows as any[]).filter((r) => /^(claude|gpt-6)/.test(r.id) && r.metrics?.macroF1).sort((x, y) => y.metrics.macroF1.value - x.metrics.macroF1.value).slice(0, 3);
const rob = b.robustness ?? {};
const trialCount = Object.keys(bundle.trials ?? {}).length;
const ds = b.dataset ?? {};

const style = (o: Record<string, string | number>) => o as CSSProperties;

function Mono({ src, label, brand, w = 34, ratio: r = "1" }: { src: string; label: string; brand: string; w?: number; ratio?: string }) {
  return <span className="pb-logo-mono" role="img" aria-label={label} style={style({ "--logo": `url(${src})`, "--brand": brand, width: w, aspectRatio: r })} />;
}

function Stat({ k, v }: { k: string; v?: string }) {
  if (!v) return null;
  return <span className="pb-stat"><b>{v}</b><span>{k}</span></span>;
}

function Item({ logos, name, kicker, children, stats }: { logos: ReactNode; name: string; kicker: string; children: ReactNode; stats?: ReactNode }) {
  return (
    <li className="pb-item fade-up">
      <div className="pb-logos">{logos}</div>
      <div className="pb-body">
        <span className="pb-kicker">{kicker}</span>
        <h2>{name}</h2>
        <div className="pb-text">{children}</div>
        {stats && <div className="pb-stats">{stats}</div>}
      </div>
    </li>
  );
}

export default function PartnersPage() {
  return (
    <div className="pb mx-auto max-w-[1080px] pt-10">
      <header className="fade-up">
        <span className="pb-kicker">How it works</span>
        <h1>Open models, open data, measured.</h1>
        <p className="pb-lead">What MatchLab runs on; none of these tools sponsors or endorses MatchLab.</p>
      </header>

      <ul className="pb-list">
        <Item kicker="Models" name="NVIDIA Nemotron" logos={<Mono src="/logos/nvidia.svg" label="NVIDIA" brand="#1D1F22" />}
          stats={<>
            <Stat k={`macro-F1, demo verdict model${demo?.metrics?.macroF1 ? ` (95% CI ${f1(demo.metrics.macroF1.lo)} to ${f1(demo.metrics.macroF1.hi)})` : ""}`} v={f1(demo?.metrics?.macroF1?.value)} />
            <Stat k={opus ? `${opus.label}, ${costFraction ?? ""} of the cost${vsOpus && !vsOpus.significant ? ", no significant difference" : ""}` : ""} v={opus ? f1(opus.metrics.macroF1.value) : undefined} />
            <Stat k="median time for Super VL to read one document" v={rob.readLatencyP50Ms ? `${(rob.readLatencyP50Ms / 1000).toFixed(1)} s` : undefined} />
          </>}>
          <p><strong>Nemotron 3 Super 120B</strong> (thinking off) gives every verdict, and <strong>Nemotron 3.5 Super VL</strong> reads documents, orchestrates and runs the agent chat (<Link href="/eval">see the results</Link>).</p>
        </Item>

        <Item kicker="Inference" name="Nebius Token Factory" logos={<img className="pb-logo" src="/logos/nebius.svg" alt="Nebius" width={131} height={36} style={{ height: 26 }} />}
          stats={<>
            <Stat k="model cost per patient, demo verdict model" v={usd(demo?.metrics?.costPerPatientUsd)} />
            <Stat k="median verdict latency per trial" v={demo?.metrics?.latencyP50Ms ? `${demo.metrics.latencyP50Ms} ms` : undefined} />
          </>}>
          <p>Token Factory serves every open model in the product, including <strong>Qwen3-Embedding-8B</strong> for trial retrieval, at temperature 0 with a strict JSON schema.</p>
        </Item>

        <Item kicker="Open data" name="ClinicalTrials.gov and TREC Clinical Trials" logos={<><img className="pb-logo" src="/logos/clinicaltrials-gov.svg" alt="ClinicalTrials.gov" width={251} height={38} style={{ height: 24 }} /><span className="pb-logo-word">TREC</span></>}
          stats={<>
            <Stat k="trials in the cached ClinicalTrials.gov snapshot" v={trialCount ? String(trialCount) : undefined} />
            <Stat k={`judged patient-trial pairs, ${ds.patients ?? ""} unseen patients`} v={ds.pairs ? String(ds.pairs) : undefined} />
          </>}>
          <p>Criteria come from a cached <strong>ClinicalTrials.gov</strong> snapshot, and <strong>TREC Clinical Trials 2022</strong> gives expert-judged, synthetic test patients.</p>
        </Item>

        <Item kicker="Benchmark only" name="Anthropic and OpenAI" logos={<><Mono src="/logos/anthropic.svg" label="Anthropic" brand="#191919" w={30} /><Mono src="/logos/openai-wordmark.svg" label="OpenAI" brand="#000000" w={92} ratio="1212 / 542" /></>}
          stats={<>{closedRows.map((r) => <Stat key={r.id} k={r.label} v={f1(r.metrics.macroF1.value)} />)}</>}>
          <p>Closed models are benchmark baselines under the same protocol, never in the product path; the optional voice layer uses OpenAI Realtime.</p>
        </Item>

        <Item kicker="Hosting" name="Cloudflare" logos={<Mono src="/logos/cloudflare.svg" label="Cloudflare" brand="#F38020" />}>
          <p>The live app runs on Cloudflare Workers and Pages.</p>
        </Item>
      </ul>

      <section id="models" className="pb-models fade-up">
        <span className="pb-kicker">Architecture</span>
        <h2>Models and architecture</h2>
        <p className="pb-lead">Open models run on Nebius Token Factory in the EU; closed models are eval baselines only.</p>
        <ModelsSection />
      </section>

      <p className="pb-foot">More: <Link href="/batch">batch screening</Link> / <Link href="/sponsor">sponsor view</Link> / <Link href="/screen">classic view</Link></p>

      <p className="pb-foot">Logos are the owners&apos; trademarks, shown unmodified to name what we use. Sources and terms: <a href="/logos/SOURCES.md">public/logos/SOURCES.md</a>.</p>
    </div>
  );
}
