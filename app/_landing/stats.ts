import { bundle } from "@/engine/trials";
import { fmtScore, shortName, usd, type ConfigStat, type LandingStats, type Metric } from "./format";

export type { ConfigStat, LandingStats } from "./format";

// Every number on the landing comes from the bundled eval report (public/eval/trec.json, via scripts/bundle-data.mjs).
// Nothing here is hard-coded: when a figure is missing from the report, the landing leaves it out.

const MAX_ROWS = 7;
// The demo configuration, in order of preference: the report's demo row, then rows the report marks as live.
const DEMO_IDS = ["super-nothink"];

/* eslint-disable @typescript-eslint/no-explicit-any */
export function landingStats(): LandingStats | null {
  const r = (bundle as any).evalReport;
  if (!r || !Array.isArray(r.configs) || !r.dataset) return null;
  const all = r.configs.filter((c: any) => c.summary?.accuracy && typeof c.summary.costPerPatientUsd === "number");
  if (all.length === 0) return null;
  const metric: Metric = all.every((c: any) => c.summary.macroF1) ? "macro-F1" : "accuracy";
  const demo = DEMO_IDS.map((id) => all.find((c: any) => c.id === id)).find(Boolean)
    ?? all.find((c: any) => /demo model|live product/i.test(String(c.label)))
    ?? all.find((c: any) => c.id === "nemotron-super");
  const measured: ConfigStat[] = all
    .map((c: any) => ({
      id: String(c.id),
      label: String(c.label),
      kind: String(c.kind),
      models: c.models ?? [],
      score: metric === "macro-F1" ? c.summary.macroF1 : c.summary.accuracy,
      costPerPatientUsd: c.summary.costPerPatientUsd,
      latencyP50Ms: c.summary.latencyP50Ms ?? 0,
      ours: c === demo,
    }))
    .sort((a: ConfigStat, b: ConfigStat) => b.score.value - a.score.value);

  const ours = measured.find((c) => c.ours);
  const base = measured.find((c) => c.kind === "no-model");
  // Show the strongest rows, but always keep the demo model and the no-model baseline in view.
  const shown = measured.filter((c) => c === ours || c === base || measured.indexOf(c) < MAX_ROWS - (ours ? 1 : 0) - (base ? 1 : 0));

  const headline: { big: string; text: string }[] = [];
  const f = (x: number) => fmtScore(x, metric);
  if (ours && ours.costPerPatientUsd > 0) {
    // The closed model that is statistically on par (its point estimate inside our 95% CI, or below it) and costs the most.
    const parClosed = measured
      .filter((c) => c.kind === "closed-model" && c.score.value <= ours.score.hi && c.costPerPatientUsd > ours.costPerPatientUsd * 2)
      .sort((a, b) => b.score.value - a.score.value)[0];
    if (parClosed) {
      const ratio = parClosed.costPerPatientUsd / ours.costPerPatientUsd;
      // Round to the nearest ten for readability (29.6x reads as 1/30), same rule as the /partners page.
      const n = ratio >= 20 ? Math.round(ratio / 10) * 10 : Math.floor(ratio);
      headline.push({ big: `1/${n}`, text: `of the cost, on par with ${shortName(parClosed.label)} (${metric} ${f(ours.score.value)} vs ${f(parClosed.score.value)})` });
    }
  }
  if (ours && base && ours.score.value > base.score.value) {
    headline.push({ big: `+${((ours.score.value - base.score.value) * 100).toFixed(0)} pts`, text: `${metric} over the no-model keyword baseline (${f(base.score.value)} to ${f(ours.score.value)})` });
  }
  if (ours && ours.costPerPatientUsd > 0) {
    headline.push({ big: usd(ours.costPerPatientUsd), text: `model cost to screen one patient with ${shortName(ours.label)}` });
  }

  return {
    stub: !!r.stub,
    test: String(r.dataset.test),
    pairs: Number(r.dataset.pairs),
    patients: Number(r.dataset.patients),
    bootstrap: r.dataset.bootstrap,
    metric,
    configs: shown,
    headline,
  };
}
