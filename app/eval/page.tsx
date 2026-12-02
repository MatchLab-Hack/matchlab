import { bundle } from "@/engine/trials";
import { Card, ModelBadge, usd } from "@/app/components/ui";

export const dynamic = "force-dynamic";

/* eslint-disable @typescript-eslint/no-explicit-any */
// Report is bundled at build time (scripts/bundle-data.mjs) so it also works on Cloudflare Workers.
// Super VL pipeline rows come from public/eval/supervl.json and are merged on top (same pairs, same metrics code).
function load(): any | null {
  const r = (bundle.evalReport as any) ?? null;
  const s = (bundle.supervlReport as any) ?? null;
  if (!s) return r;
  const base = r ?? { dataset: { test: "TREC CT 2022", pairs: 300, patients: 50, bootstrap: "1000 patient-cluster resamples, seeded" }, configs: [] };
  return { ...base, supervl: s, stub: false, configs: [...s.rows, ...base.configs.filter((c: any) => !s.rows.some((x: any) => x.id === c.id))] };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
const ms = (x: number) => (x < 10 ? `${x.toFixed(2)} ms` : x < 1000 ? `${x.toFixed(0)} ms` : `${(x / 1000).toFixed(1)} s`);

function AccBar({ c, max }: { c: { value: number; lo: number; hi: number }; max: number }) {
  const w = (v: number) => `${(v / max) * 100}%`;
  return (
    <div className="flex items-center gap-4">
      <div className="relative h-7 w-[16rem] shrink-0">
        <div className="absolute inset-y-2 left-0 right-0 rounded-full bg-ink/[0.05]" />
        <div className="absolute inset-y-2 left-0 rounded-full bg-accent" style={{ width: w(c.value) }} />
        <div className="absolute inset-y-0 border-l-[1.5px] border-dashed border-muted/60" style={{ left: w(1 / 3) }} title="Chance level 33%" />
        <div className="absolute top-1/2 h-px -translate-y-1/2 bg-ink" style={{ left: w(c.lo), width: `calc(${w(c.hi)} - ${w(c.lo)})` }} />
        <div className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-ink" style={{ left: w(c.lo) }} />
        <div className="absolute top-1/2 h-3 w-px -translate-y-1/2 bg-ink" style={{ left: w(c.hi) }} />
      </div>
      <div className="tnum whitespace-nowrap leading-tight">
        <div className="text-[1.15rem] font-semibold text-ink">{pct(c.value)}</div>
        <div className="text-[0.85rem] text-muted">{pct(c.lo)} to {pct(c.hi)}</div>
      </div>
    </div>
  );
}

function Kind({ k }: { k: string }) {
  const m: Record<string, [string, string]> = {
    "no-model": ["No model", "bg-ink/[0.05] text-muted"],
    "open-model": ["Open weights", "bg-met-soft text-met"],
    "open-cascade": ["Open weights", "bg-met-soft text-met"],
    "closed-model": ["Closed model", "bg-ink/[0.05] text-muted"],
  };
  const x = m[k];
  return x ? <span className={`rounded-full px-2.5 py-0.5 text-[0.8rem] font-medium ${x[1]}`}>{x[0]}</span> : null;
}

export default function EvalPage() {
  const r = load();
  if (!r) return <div className="flex flex-col gap-3"><h1 className="text-[2.4rem] font-semibold">Eval results</h1><p className="text-muted">No eval run yet. Run <code>npx tsx eval/trec/run.ts</code>.</p></div>;
  const cal = r.calibration;
  const cfgs: any[] = r.configs;
  const by = (id: string) => cfgs.find((c) => c.id === id)?.summary;
  const casc = by("supervl-pipeline") ?? by("cascade"), oss = by("gpt-oss-120b"), claude = by("claude"), sup = by("nemotron-super"), base = by("bm25");
  const svl = r.supervl, zs = by("supervl-zero-shot");
  const ratio = (a?: number, b?: number) => (a && b ? b / a : null);
  const pub = r.published;
  const measured = cfgs.filter((c) => c.summary);
  const pending = cfgs.filter((c) => !c.summary);
  const maxAcc = Math.min(1, Math.max(0.6, ...measured.map((c) => c.summary.accuracy.hi + 0.05)));
  const maxCost = Math.max(...measured.map((c) => c.summary.costPerPatientUsd), 1e-9);
  const ranked = [...measured].sort((a, b) => b.summary.accuracy.value - a.summary.accuracy.value);

  const hl: { big: string; text: string }[] = [];
  const rOss = ratio(casc?.costPerPatientUsd, oss?.costPerPatientUsd);
  if (casc && oss && rOss && rOss >= 1.05) hl.push({ big: `${rOss.toFixed(1)}x`, text: "cheaper per patient than gpt-oss-120b alone" });
  const rCl = ratio(casc?.costPerPatientUsd, claude?.costPerPatientUsd);
  if (casc && claude && rCl && rCl >= 1.05) hl.push({ big: `${rCl.toFixed(1)}x`, text: "cheaper per patient than Claude" });
  const rSup = ratio(casc?.costPerPatientUsd, sup?.costPerPatientUsd);
  if (casc && sup && rSup && rSup >= 1.05) hl.push({ big: `${rSup.toFixed(1)}x`, text: "cheaper per patient than Nemotron Super alone" });
  if (casc && base && casc.accuracy.value > base.accuracy.value) hl.push({ big: `+${((casc.accuracy.value - base.accuracy.value) * 100).toFixed(1)} pts`, text: "accuracy over the no-model keyword baseline" });
  if (svl && casc && zs && casc.accuracy.value > zs.accuracy.value) hl.unshift({ big: `+${((casc.accuracy.value - zs.accuracy.value) * 100).toFixed(1)} pts`, text: "Super VL pipeline over zero-shot Super VL, same model, no weights changed" });
  if (casc) hl.push({ big: pct(casc.accuracy.value), text: `${svl ? "Super VL pipeline" : "cascade"} accuracy on 3 classes, chance is 33%` });

  return (
    <div className="fade-up flex flex-col gap-8 pt-4">
      <div>
        <h1 className="text-[2.4rem] font-semibold leading-tight">Model advantage, measured.</h1>
        <p className="mt-3 max-w-[62rem] text-[1.15rem] leading-relaxed text-muted">
          {r.dataset.test}: {r.dataset.pairs} patient-trial pairs from {r.dataset.patients} patients, three classes (eligible, excluded, not relevant). Bars show accuracy with 95% confidence intervals ({r.dataset.bootstrap}).
        </p>
        {(r.stub || measured.some((c) => c.summary.stub)) && <p role="alert" className="mt-4 inline-block rounded-full bg-unc-soft px-4 py-1.5 text-[0.9rem] font-medium text-unc">Rows marked stub are NOT real numbers. Set NEBIUS_API_KEY and re-run the eval.</p>}
        {svl && <p className="mt-3 max-w-[62rem] leading-relaxed text-body"><span className="font-semibold text-ink">Super VL pipeline:</span> prompts, retrieved examples, votes and per-class bias were chosen on TREC CT 2021 only, frozen at {String(svl.frozenConfig.frozenAt).slice(0, 16).replace("T", " ")} UTC, then run once on these 2022 pairs. 2021 dev accuracy {pct(svl.frozenConfig.dev2021.selected.accuracy)}. Single-model rows use one shared zero-shot prompt; only the Super VL row has decomposition, few-shot and voting.</p>}
      </div>

      {hl.length > 0 && (
        <Card className={`grid divide-x divide-line py-6 ${hl.length >= 4 ? "grid-cols-4" : "w-fit auto-cols-[minmax(17rem,24rem)] grid-flow-col"}`}>
          {hl.slice(0, 4).map((h) => (
            <div key={h.text} className="px-8">
              <p className="tnum text-[2.4rem] font-semibold leading-none tracking-[-0.02em] text-accent">{h.big}</p>
              <p className="mt-2.5 leading-snug text-body">{h.text}</p>
            </div>
          ))}
        </Card>
      )}

      <Card className="overflow-hidden">
        <div className="flex items-baseline justify-between px-7 pb-2 pt-6">
          <h2 className="text-[1.2rem] font-semibold">Leaderboard</h2>
          <span className="flex items-center gap-2 text-[0.85rem] text-muted"><span className="inline-block h-3.5 border-l-[1.5px] border-dashed border-muted/60" /> chance level (33%) · whiskers: 95% CI</span>
        </div>
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-line text-[0.85rem] font-medium whitespace-nowrap text-muted [&>th]:font-medium">
              <th className="px-7 py-3">Configuration</th>
              <th className="px-3 py-3">Accuracy</th>
              <th className="px-3 py-3">Macro-F1</th>
              <th className="px-3 py-3">Eligible P / R</th>
              <th className="px-3 py-3">$ per patient</th>
              <th className="px-3 py-3">Latency p50 / p95</th>
              <th className="px-7 py-3 text-right">Errors</th>
            </tr>
          </thead>
          <tbody>
            {ranked.map((c, i) => {
              const s = c.summary;
              const strong = c.id === (svl ? "supervl-pipeline" : "cascade");
              return (
                <tr key={c.id} className={`border-b border-line align-middle transition-colors duration-150 ${strong ? "bg-accent-soft/70" : "hover:bg-canvas/70"}`}>
                  <td className="max-w-[26rem] px-7 py-4">
                    <div className="flex items-center gap-3">
                      <span className="tnum w-6 shrink-0 font-semibold text-muted">{i + 1}</span>
                      <div>
                        <div className="text-[1.05rem] font-semibold leading-snug text-ink">{c.label}</div>
                        <div className="mt-1 flex items-center gap-2"><Kind k={c.kind} />{strong && <ModelBadge id={svl ? "nvidia/Nemotron-3.5-Super-VL" : "nvidia/nemotron-3-super-120b-a12b"} withRole={false} />}{s.stub && <span className="rounded-full bg-unc-soft px-2.5 py-0.5 text-[0.8rem] font-medium text-unc">stub</span>}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-4"><AccBar c={s.accuracy} max={maxAcc} /></td>
                  <td className="tnum whitespace-nowrap px-3 py-4"><div className="font-semibold text-ink">{pct(s.macroF1.value)}</div><div className="text-[0.85rem] text-muted">{pct(s.macroF1.lo)} to {pct(s.macroF1.hi)}</div></td>
                  <td className="tnum whitespace-nowrap px-3 py-4 text-ink">{pct(s.eligiblePrecision)} / {pct(s.eligibleRecall)}</td>
                  <td className="px-3 py-4">
                    <div className="tnum font-semibold text-ink">{usd(s.costPerPatientUsd)}</div>
                    <div className="mt-1.5 h-1.5 w-28 overflow-hidden rounded-full bg-ink/[0.06]"><div className="h-full rounded-full bg-muted/70" style={{ width: `${Math.max(2, (s.costPerPatientUsd / maxCost) * 100)}%` }} /></div>
                  </td>
                  <td className="tnum whitespace-nowrap px-3 py-4 text-ink">{ms(s.latencyP50Ms)} / {ms(s.latencyP95Ms)}</td>
                  <td className="tnum px-7 py-4 text-right text-ink">{s.errors}</td>
                </tr>
              );
            })}
            {pending.map((c) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="px-7 py-3.5" colSpan={2}>
                  <div className="flex items-center gap-3 text-muted"><span className="w-6" /><span className="font-medium text-ink">{c.label}</span></div>
                </td>
                <td className="px-3 py-3.5 text-muted" colSpan={5}>
                  <span className="mr-1 rounded-full bg-ink/[0.05] px-2.5 py-0.5 text-[0.8rem] font-medium text-muted">{c.kind === "published" ? "Published reference" : c.kind === "pending" ? "Training run pending" : "Not run"}</span>{" "}
                  {c.kind === "published" ? "see below, different task and metrics" : c.note}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      <div className="grid grid-cols-2 gap-6">
        <Card className="p-7">
          <h2 className="text-[1.2rem] font-semibold">Adapted without training</h2>
          <p className="mt-3 leading-relaxed text-body">
            Calibrated on {cal.split} ({cal.calibPairs} pairs, {cal.calibPatients} patients) in <b className="text-ink">{cal.wallClockMinutes} minutes</b>{cal.stub && " (stub mode, not a real timing)"}, then tested on {cal.testedOn}. No weights changed: only the embedding gate, pre-filter, criterion prompt and decision thresholds were searched ({cal.searchSpace}).
          </p>
          <p className="mt-3 leading-relaxed text-body">
            Macro-F1 on 2021 went from {cal.cascade.defaultMacroF1.toFixed(3)} to {cal.cascade.macroF1.toFixed(3)}. On unseen 2022: {by("cascade-default") && <>{pct(by("cascade-default").accuracy.value)} accuracy before, </>}{by("cascade") && <>{pct(by("cascade").accuracy.value)} after.</>}
          </p>
          <p className="mt-3 break-all text-[0.95rem] text-muted">Frozen settings: <code>{JSON.stringify(cal.cascade.params)}</code></p>
        </Card>
        <Card className="p-7">
          <h2 className="text-[1.2rem] font-semibold">Control and reproducibility</h2>
          <p className="mt-3 leading-relaxed text-body">Temperature {r.settings.temperature}, fixed seed, json_schema outputs validated with a schema, cached by configuration, pair and prompt hash. {r.settings.latencyNote}</p>
          <h3 className="mt-6 text-[1rem] font-semibold">Raw data</h3>
          <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 font-medium text-accent">
            <li><a className="hover:underline" href="/eval/trec-summary.csv">Summary table (CSV)</a></li>
            <li><a className="hover:underline" href="/eval/trec-pairs.csv">Per-pair results (CSV)</a></li>
            <li><a className="hover:underline" href="/eval/trec-pairs.jsonl">Per-pair results (JSONL)</a></li>
            <li><a className="hover:underline" href="/eval/trec.json">Full report (JSON)</a></li>
          </ul>
          <p className="mt-4 text-[0.85rem] text-muted">Generated {r.generatedAt}</p>
        </Card>
      </div>

      {pub && (
        <Card className="p-7">
          <h2 className="flex items-center gap-3 text-[1.2rem] font-semibold">TrialGPT published reference <span className="rounded-full bg-unc-soft px-2.5 py-0.5 text-[0.8rem] font-medium tracking-normal text-unc">Not comparable like for like</span></h2>
          <p className="mt-3 max-w-[110ch] leading-relaxed text-body">{pub.source.paper}. {pub.model}. Averaged over SIGIR 2016, TREC CT 2021 and TREC CT 2022, ranking the top 500 retrieved trials: NDCG@10 {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["NDCG@10"]}, P@10 {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["P@10"]}, AUROC (excluding) {pub.ranking["TrialGPT-Ranking (GPT-4), feature combination"]["AUROC_excluding"]}. Criterion-level accuracy 87.3% on SIGIR 2016. We did not re-run TrialGPT.</p>
          <p className="mt-2 max-w-[110ch] text-[0.95rem] leading-relaxed text-muted">{pub.caveat} <a className="font-medium text-accent hover:underline" href={pub.source.url}>Paper</a></p>
        </Card>
      )}
    </div>
  );
}
