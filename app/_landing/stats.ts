import { bundle } from "@/engine/trials";
import { usd, type ConfigStat, type LandingStats } from "./format";

export type { ConfigStat, LandingStats } from "./format";

// Every number on the landing comes from the bundled eval report (public/eval/trec.json, via scripts/bundle-data.mjs).
// Nothing here is hard-coded: when a figure is missing from the report, the landing leaves it out.

const MAX_ROWS = 7;

/* eslint-disable @typescript-eslint/no-explicit-any */
export function landingStats(): LandingStats | null {
  const r = (bundle as any).evalReport;
  if (!r || !Array.isArray(r.configs) || !r.dataset) return null;
  const all = r.configs.filter((c: any) => c.summary?.accuracy && typeof c.summary.costPerPatientUsd === "number");
  // The live product row: the report marks it in its label; fall back to Nemotron Super alone.
  const liveId: string | undefined = (all.find((c: any) => /live product/i.test(String(c.label))) ?? all.find((c: any) => c.id === "nemotron-super"))?.id;
  const measured: ConfigStat[] = all
    .map((c: any) => ({
      id: String(c.id),
      label: String(c.label),
      kind: String(c.kind),
      models: c.models ?? [],
      accuracy: c.summary.accuracy,
      costPerPatientUsd: c.summary.costPerPatientUsd,
      latencyP50Ms: c.summary.latencyP50Ms ?? 0,
      ours: c.id === liveId,
    }))
    .sort((a: ConfigStat, b: ConfigStat) => b.accuracy.value - a.accuracy.value);
  if (measured.length === 0) return null;

  const ours = measured.find((c) => c.ours);
  const base = measured.find((c) => c.kind === "no-model");
  // Show the most accurate rows, but always keep the live model and the no-model baseline in view.
  const shown = measured.filter((c) => c === ours || c === base || measured.indexOf(c) < MAX_ROWS - (ours ? 1 : 0) - (base ? 1 : 0));

  const headline: { big: string; text: string }[] = [];
  if (ours && base && ours.accuracy.value > base.accuracy.value) {
    headline.push({ big: `+${((ours.accuracy.value - base.accuracy.value) * 100).toFixed(0)} pts`, text: `accuracy over the no-model keyword baseline (${pct(base.accuracy.value)} to ${pct(ours.accuracy.value)})` });
  }
  if (ours && ours.costPerPatientUsd > 0) {
    // The most expensive measured row that is not more than 3 points more accurate: what we save at similar quality.
    const pricier = measured
      .filter((c) => c !== ours && c.costPerPatientUsd >= ours.costPerPatientUsd * 1.5 && c.accuracy.value - ours.accuracy.value <= 0.03)
      .sort((a, b) => b.costPerPatientUsd - a.costPerPatientUsd)[0];
    if (pricier) headline.push({ big: `${(pricier.costPerPatientUsd / ours.costPerPatientUsd).toFixed(1)}x`, text: `cheaper per patient than ${pricier.label.replace(/^Teacher [^:]+:\s*/, "")}, within ${Math.max(0, (pricier.accuracy.value - ours.accuracy.value) * 100).toFixed(1)} pts accuracy` });
    headline.push({ big: usd(ours.costPerPatientUsd), text: `model cost to screen one patient with ${ours.label.replace(/\s*\(.*\)$/, "")}` });
  }

  return {
    stub: !!r.stub,
    test: String(r.dataset.test),
    pairs: Number(r.dataset.pairs),
    patients: Number(r.dataset.patients),
    bootstrap: r.dataset.bootstrap,
    configs: shown,
    headline,
  };
}

const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
