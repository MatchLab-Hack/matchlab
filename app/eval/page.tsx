import { bundle } from "@/engine/trials";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
// Report is bundled at build time (scripts/bundle-data.mjs) so it also works on Cloudflare Workers.
function load(): any | null {
  return (bundle.evalReport as any) ?? null;
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ci = (c: { value: number; lo: number; hi: number }) => (
  <>
    <span className="font-medium">{pct(c.value)}</span> <span className="text-stone-500">[{pct(c.lo)}, {pct(c.hi)}]</span>
  </>
);
const usd = (x: number) => (x === 0 ? "$0" : x < 0.01 ? `$${x.toFixed(5)}` : `$${x.toFixed(3)}`);
const ms = (x: number) => (x < 10 ? `${x.toFixed(2)} ms` : x < 1000 ? `${x.toFixed(0)} ms` : `${(x / 1000).toFixed(1)} s`);

export default function EvalPage() {
  const r = load();
  if (!r) return <div className="flex flex-col gap-3"><h1 className="text-3xl font-bold">Eval results</h1><p className="text-stone-500">No eval run yet. Run <code>npx tsx eval/trec/run.ts</code>.</p></div>;
  const cal = r.calibration;
  const cfgs: any[] = r.configs;
  const by = (id: string) => cfgs.find((c) => c.id === id)?.summary;
  const casc = by("cascade"), oss = by("gpt-oss-120b"), claude = by("claude"), sup = by("nemotron-super");
  const ratio = (a?: number, b?: number) => (a && b ? (b / a).toFixed(1) : null);
  const pub = r.published;
  return (
    <div className="flex flex-col gap-6">
      <h1 className="text-3xl font-bold">Eval results</h1>
      <p className="text-stone-600">
        {r.dataset.test}: {r.dataset.pairs} patient-trial pairs, {r.dataset.patients} patients, 3 classes (eligible / excluded / not relevant), chance 33%. Brackets are 95% confidence intervals ({r.dataset.bootstrap}).
        {r.stub && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-sm text-amber-800">stub mode: numbers are NOT real, set NEBIUS_API_KEY and re-run</span>}
      </p>

      {casc && (
        <ul className="list-disc pl-5 text-stone-700">
          {oss && <li>Cascade vs gpt-oss-120b alone: {ratio(casc.costPerPatientUsd, oss.costPerPatientUsd)}x cost ratio, {ratio(casc.latencyP50Ms, oss.latencyP50Ms) ? `${ratio(casc.latencyP50Ms, oss.latencyP50Ms)}x latency ratio (p50), ` : ""}accuracy {pct(casc.accuracy.value)} vs {pct(oss.accuracy.value)}.</li>}
          {sup && <li>Cascade vs Nemotron Super alone: {ratio(casc.costPerPatientUsd, sup.costPerPatientUsd)}x cost ratio, accuracy {pct(casc.accuracy.value)} vs {pct(sup.accuracy.value)}.</li>}
          {claude && <li>Cascade vs {cfgs.find((c) => c.id === "claude").models[0]}: {ratio(casc.costPerPatientUsd, claude.costPerPatientUsd)}x cost ratio, {ratio(casc.latencyP50Ms, claude.latencyP50Ms) ? `${ratio(casc.latencyP50Ms, claude.latencyP50Ms)}x latency ratio (p50), ` : ""}accuracy {pct(casc.accuracy.value)} vs {pct(claude.accuracy.value)}.</li>}
          <li className="text-stone-500">Ratios above 1 mean the cascade is cheaper or faster. Cost per patient = sum over that patient&apos;s {Math.round(r.dataset.pairs / r.dataset.patients)} candidate trials.</li>
        </ul>
      )}

      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-sm">
          <thead>
            <tr className="border-b border-stone-300">
              {["Config", "Accuracy", "Macro-F1", "Eligible P / R", "$ / patient", "Latency p50 / p95 per pair", "Errors"].map((h) => <th key={h} className="p-2">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {cfgs.map((c) => {
              const s = c.summary;
              const strong = c.id === "cascade";
              return (
                <tr key={c.id} className={`border-b border-stone-200 align-top ${strong ? "bg-emerald-50" : ""}`}>
                  <td className="p-2">
                    <div className="font-medium">{c.label}</div>
                    <div className="text-xs text-stone-500">{c.note}</div>
                    {c.kind === "closed-model" && <span className="text-xs text-stone-500">closed model</span>}
                    {c.kind === "open-model" || c.kind === "open-cascade" ? <span className="text-xs text-emerald-700">open weights</span> : null}
                  </td>
                  {s ? (
                    <>
                      <td className="p-2">{ci(s.accuracy)}</td>
                      <td className="p-2">{ci(s.macroF1)}</td>
                      <td className="p-2">{pct(s.eligiblePrecision)} / {pct(s.eligibleRecall)}</td>
                      <td className="p-2">{usd(s.costPerPatientUsd)}</td>
                      <td className="p-2">{ms(s.latencyP50Ms)} / {ms(s.latencyP95Ms)}</td>
                      <td className="p-2">{s.errors}</td>
                    </>
                  ) : (
                    <td className="p-2 text-stone-500" colSpan={6}>{c.kind === "published" ? "see published reference below (different metrics)" : c.kind === "pending" ? "pending" : "skipped"}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <section className="rounded-lg border border-stone-200 p-4">
        <h2 className="text-xl font-semibold">Adapted without training</h2>
        <p className="mt-2 text-stone-700">
          Calibrated on {cal.split} ({cal.calibPairs} pairs, {cal.calibPatients} patients) in <b>{cal.wallClockMinutes} minutes</b> wall clock{cal.stub && " (stub mode, not a real timing)"}, then tested on {cal.testedOn}. No training, no weights changed: only the embedding gate, pre-filter on/off, criterion prompt variant and decision thresholds were searched ({cal.searchSpace}).
        </p>
        <p className="mt-2 text-stone-700">
          On 2021 the macro-F1 went from {cal.cascade.defaultMacroF1.toFixed(3)} (defaults) to {cal.cascade.macroF1.toFixed(3)} (frozen settings). On unseen 2022: {by("cascade-default") && <>{pct(by("cascade-default").accuracy.value)} accuracy before, </>}{casc && <>{pct(casc.accuracy.value)} after.</>}
        </p>
        <p className="mt-2 text-sm text-stone-500">Frozen settings: <code>{JSON.stringify(cal.cascade.params)}</code></p>
      </section>

      <section className="rounded-lg border border-stone-200 p-4">
        <h2 className="text-xl font-semibold">Control and reproducibility</h2>
        <p className="mt-2 text-stone-700">temperature {r.settings.temperature}, fixed seed, json_schema outputs validated with a schema, cached by config + pair + prompt hash. {r.settings.latencyNote}</p>
      </section>

      <section className="rounded-lg border border-amber-200 bg-amber-50 p-4">
        <h2 className="text-xl font-semibold">TrialGPT published reference (not comparable like for like)</h2>
        <p className="mt-2 text-stone-700">{pub.source.paper}. {pub.model}. Averaged over SIGIR 2016, TREC CT 2021 and TREC CT 2022, ranking the top 500 retrieved trials: NDCG@10 {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["NDCG@10"]}, P@10 {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["P@10"]}, AUROC (excluding) {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["AUROC_excluding"]}. Criterion-level accuracy 87.3% on SIGIR 2016. We did not re-run TrialGPT.</p>
        <p className="mt-2 text-sm text-stone-600">{pub.caveat}</p>
        <a className="mt-1 inline-block text-sm underline" href={pub.source.url}>Paper</a>
      </section>

      <section>
        <h2 className="text-xl font-semibold">Raw data</h2>
        <ul className="mt-2 list-disc pl-5">
          <li><a className="underline" href="/eval/trec-summary.csv">Summary table (CSV)</a></li>
          <li><a className="underline" href="/eval/trec-pairs.csv">Per-pair results (CSV)</a></li>
          <li><a className="underline" href="/eval/trec-pairs.jsonl">Per-pair results (JSONL)</a></li>
          <li><a className="underline" href="/eval/trec.json">Full report with calibration (JSON)</a></li>
        </ul>
        <p className="mt-2 text-sm text-stone-500">Generated {r.generatedAt}. Re-run: <code>npx tsx eval/trec/run.ts --recalibrate</code></p>
      </section>
    </div>
  );
}
