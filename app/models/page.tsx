import { MODELS } from "@/engine/models";
import { Card, ModelBadge } from "@/app/components/ui";

const STEPS = [
  ["Patient note", "PII scrubber removes names, dates of birth, IDs, phone, email and addresses before any model call", null],
  ["1. Retrieval", "Qwen3-Embedding-8B ranks cached ClinicalTrials.gov trials against the note", "Qwen/Qwen3-Embedding-8B"],
  ["2. Pre-filter", "Nemotron Lightning: likely or unlikely per trial, cheap and parallel", "nvidia/Nemotron-3_5-Lightning"],
  ["3. Criterion check", "Nemotron Super 120B: met, violated or unclear per criterion, verbatim evidence, follow-up questions", "nvidia/nemotron-3-super-120b-a12b"],
  ["Ranked list", "Eligible, excluded, not relevant, red flags, cost and latency of this screening", null],
] as const;

export default function ModelsPage() {
  return (
    <div className="flex flex-col gap-8">
      <div>
        <h1 className="text-[2.6rem] font-bold leading-tight">Models and architecture.</h1>
        <p className="mt-2 max-w-[62rem] text-[1.25rem] text-muted">Open models run on Nebius Token Factory in the EU. The closed model is disclosed and used as an eval baseline only. Prices marked * are placeholders until verified against the catalog.</p>
      </div>
      <ol className="grid grid-cols-5 gap-4">
        {STEPS.map(([h, d, id], i) => (
          <li key={h} className="relative">
            <Card className="h-full p-5">
              <div className="font-bold text-ink text-[1.15rem]">{h}</div>
              <p className="mt-2 text-body">{d}</p>
              {id && <div className="mt-3"><ModelBadge id={id} withRole={false} /></div>}
            </Card>
            {i < STEPS.length - 1 && <span aria-hidden className="absolute -right-3.5 top-1/2 z-10 -translate-y-1/2 text-xl text-muted">&rarr;</span>}
          </li>
        ))}
      </ol>
      <Card className="p-6 text-[1.05rem]">
        <b className="text-ink">Reliability.</b> Temperature 0 and fixed seed, json_schema structured output (json_object fallback), 2 attempts per model then fallback model, response cache, per-call timeouts. Fallbacks are labelled in the result: Lightning to Nemotron 3 Nano 30B A3B, Super to Nemotron 3 Ultra 550B then gpt-oss-120b. gpt-oss-120b and Claude are eval comparisons only, not in the demo path.
      </Card>
      <Card className="overflow-hidden">
        <table className="w-full border-collapse text-left">
          <thead><tr className="border-b border-line bg-canvas text-[0.9rem] uppercase tracking-wider text-muted"><th className="px-6 py-3">Model</th><th className="px-3 py-3">Provider</th><th className="px-3 py-3">Weights</th><th className="px-3 py-3">Roles</th><th className="px-3 py-3 text-right">In $/1M</th><th className="px-6 py-3 text-right">Out $/1M</th></tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.id} className="border-b border-line last:border-0">
                <td className="px-6 py-3.5"><div className="font-semibold text-ink">{m.label}</div><code className="text-[0.9rem] text-muted">{m.id}</code></td>
                <td className="px-3 py-3.5">{m.provider}</td>
                <td className="px-3 py-3.5"><span className={`rounded-full px-2.5 py-0.5 text-[0.9rem] font-semibold ${m.open ? "bg-met-soft text-met" : "bg-slate-200 text-slate-800"}`}>{m.open ? "Open" : "Closed"}</span></td>
                <td className="px-3 py-3.5">{m.role.join(", ")}</td>
                <td className="tnum px-3 py-3.5 text-right">{m.inputPer1M}{m.priceIsPlaceholder && "*"}</td>
                <td className="tnum px-6 py-3.5 text-right">{m.outputPer1M}{m.priceIsPlaceholder && "*"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
    </div>
  );
}
