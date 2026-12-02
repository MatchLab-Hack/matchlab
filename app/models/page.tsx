import { MODELS } from "@/engine/models";

const STEPS = [
  ["Patient note", "PII scrubber removes names, dates of birth, IDs, phone, email, addresses before any model call"],
  ["Stage 0 - retrieval", "Qwen3-Embedding-8B ranks cached ClinicalTrials.gov trials against the note"],
  ["Stage 1 - pre-filter", "Nemotron 3.5 Lightning: likely / unlikely per trial (cheap, parallel)"],
  ["Stage 2 - criterion check", "Nemotron 3 Super 120B: met / violated / unclear per criterion, verbatim evidence, nurse questions"],
  ["Ranked list", "Eligible / excluded / not relevant, red flags, cost and latency of this screening"],
];

export default function ModelsPage() {
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Models and architecture</h1>
      <p className="text-stone-600">Open models run on Nebius Token Factory (EU). The closed model is disclosed and used as an eval baseline only. Prices marked * are placeholders (TODO until verified against the catalog).</p>
      <ol className="grid gap-3 md:grid-cols-5">
        {STEPS.map(([h, d], i) => (
          <li key={h} className="relative rounded-xl border border-stone-200 bg-white p-3">
            <div className="text-sm text-stone-400">{i + 1}</div>
            <div className="font-semibold">{h}</div>
            <div className="text-sm text-stone-600">{d}</div>
          </li>
        ))}
      </ol>
      <p className="text-sm text-stone-600">Reliability: temperature 0 and fixed seed, json_schema structured output (json_object fallback), 2 attempts per model then fallback model, response cache, per-call timeouts. Fallbacks (labelled in the result): Lightning to Nemotron 3 Nano 30B A3B, Super to Nemotron 3 Ultra 550B then gpt-oss-120b. gpt-oss-120b and Claude are eval comparisons only, not in the demo path.</p>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead><tr className="border-b border-stone-300"><th className="p-2">Model</th><th className="p-2">Provider</th><th className="p-2">Weights</th><th className="p-2">Roles</th><th className="p-2">In $/1M</th><th className="p-2">Out $/1M</th></tr></thead>
          <tbody>
            {MODELS.map((m) => (
              <tr key={m.id} className="border-b border-stone-200">
                <td className="p-2"><div className="font-medium">{m.label}</div><code className="text-sm text-stone-500">{m.id}</code>{m.notes && <div className="text-sm text-stone-500">{m.notes}</div>}</td>
                <td className="p-2">{m.provider}</td>
                <td className="p-2">{m.open ? "open" : "closed"}</td>
                <td className="p-2">{m.role.join(", ")}</td>
                <td className="p-2">{m.inputPer1M}{m.priceIsPlaceholder && "*"}</td>
                <td className="p-2">{m.outputPer1M}{m.priceIsPlaceholder && "*"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
