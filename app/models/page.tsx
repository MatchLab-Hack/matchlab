import { CRITERIA_MODEL, MODELS } from "@/engine/models";
import { Card, ModelBadge } from "@/app/components/ui";

const STEPS = [
  ["Patient note", "Personal data is removed from patient text before every model call. Document photos are read by Nemotron 3.5 Super VL first; the extracted summary is scrubbed before matching", null],
  ["1. Retrieval", "Qwen3-Embedding-8B ranks cached ClinicalTrials.gov trials against the note", "Qwen/Qwen3-Embedding-8B"],
  ["2. Criterion check", "Nemotron Super (configurable): met, violated or unclear per criterion, verbatim evidence, follow-up questions", CRITERIA_MODEL],
  ["3. Ranked list", "Eligible, excluded, not relevant, red flags, cost and latency of this screening", null],
] as const;

function Arrow() {
  return (
    <span aria-hidden className="absolute -right-[13px] top-7 z-10 flex h-[26px] w-[26px] items-center justify-center rounded-full bg-surface text-muted shadow-card">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 6l6 6-6 6" /></svg>
    </span>
  );
}

export default function ModelsPage() {
  return (
    <div className="fade-up flex flex-col gap-8 pt-4">
      <div>
        <h1 className="text-[2.4rem] font-semibold leading-tight">Models and architecture.</h1>
        <p className="mt-3 max-w-[62rem] text-[1.15rem] leading-relaxed text-muted">Open models run on Nebius Token Factory in the EU. The closed model is disclosed and used as an eval baseline only. Prices marked * are placeholders until verified against the catalog.</p>
      </div>
      <Card>
        <ol className="grid grid-cols-4 divide-x divide-line">
          {STEPS.map(([h, d, id], i) => (
            <li key={h} className="relative flex flex-col px-6 py-6">
              <div className="text-[1.05rem] font-semibold text-ink">{h}</div>
              <p className="mt-2 flex-1 leading-relaxed text-body">{d}</p>
              {id && <div className="mt-4"><ModelBadge id={id} withRole={false} /></div>}
              {i < STEPS.length - 1 && <Arrow />}
            </li>
          ))}
        </ol>
      </Card>
      <div className="max-w-[80rem] leading-relaxed text-body">
        <span className="font-semibold text-ink">Why no pre-filter.</span> The full 300-pair eval showed no cascade beating Nemotron Super alone on cost or speed, so the demo goes from retrieval straight to the criterion check. The Lightning pre-filter and few-shot stay as options and eval rows.<br /><span className="font-semibold text-ink">Reliability.</span> Temperature 0 and fixed seed, json_schema structured output (json_object fallback), 2 attempts per model then fallback model, response cache, per-call timeouts. Fallbacks are labelled in the result: Lightning to Nemotron 3 Nano 30B A3B, Super to Nemotron 3 Ultra 550B then gpt-oss-120b. gpt-oss-120b and Claude are eval comparisons only, not in the demo path.
      </div>
      <Card className="overflow-hidden">
        <table className="w-full border-collapse text-left">
          <thead><tr className="border-b border-line text-[0.85rem] text-muted [&>th]:font-medium"><th className="px-7 pb-3 pt-5">Model</th><th className="px-3 pb-3 pt-5">Provider</th><th className="px-3 pb-3 pt-5">Weights</th><th className="px-3 pb-3 pt-5">Roles</th><th className="px-3 pb-3 pt-5 text-right">In $/1M</th><th className="px-7 pb-3 pt-5 text-right">Out $/1M</th></tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.id} className="border-b border-line transition-colors duration-150 last:border-0 hover:bg-canvas/70">
                <td className="px-7 py-3.5"><div className="font-semibold text-ink">{m.label}</div><code className="text-[0.85rem] text-muted">{m.id}</code></td>
                <td className="px-3 py-3.5">{m.provider}</td>
                <td className="px-3 py-3.5"><span className={`rounded-full px-2.5 py-0.5 text-[0.8rem] font-medium ${m.open ? "bg-met-soft text-met" : "bg-ink/[0.05] text-muted"}`}>{m.open ? "Open" : "Closed"}</span></td>
                <td className="px-3 py-3.5">{m.role.join(", ")}</td>
                <td className="tnum px-3 py-3.5 text-right">{m.inputPer1M}{m.priceIsPlaceholder && "*"}</td>
                <td className="tnum px-7 py-3.5 text-right">{m.outputPer1M}{m.priceIsPlaceholder && "*"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
