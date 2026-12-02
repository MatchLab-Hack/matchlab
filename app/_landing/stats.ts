import { bundle } from "@/engine/trials";
import { usd, type ConfigStat, type LandingStats } from "./format";

export type { ConfigStat, LandingStats } from "./format";

// Every number on the landing comes from the bundled eval report (public/eval/trec.json, via scripts/bundle-data.mjs).
// Nothing here is hard-coded: when a figure is missing from the report, the landing leaves it out.

/* eslint-disable @typescript-eslint/no-explicit-any */
export function landingStats(): LandingStats | null {
  const r = (bundle as any).evalReport;
  if (!r || !Array.isArray(r.configs) || !r.dataset) return null;
  const measured: ConfigStat[] = r.configs
    .filter((c: any) => c.summary?.accuracy && typeof c.summary.costPerPatientUsd === "number")
    .map((c: any) => ({
      id: String(c.id),
      label: String(c.label),
      kind: String(c.kind),
      models: c.models ?? [],
      accuracy: c.summary.accuracy,
      costPerPatientUsd: c.summary.costPerPatientUsd,
      latencyP50Ms: c.summary.latencyP50Ms ?? 0,
      ours: c.id === "cascade",
    }))
    .sort((a: ConfigStat, b: ConfigStat) => b.accuracy.value - a.accuracy.value);
  if (measured.length === 0) return null;

  const by = (id: string) => measured.find((c) => c.id === id);
  const casc = by("cascade");
  const headline: { big: string; text: string }[] = [];
  const ratio = (other?: ConfigStat) => (casc && other && casc.costPerPatientUsd > 0 ? other.costPerPatientUsd / casc.costPerPatientUsd : 0);
  const rOss = ratio(by("gpt-oss-120b"));
  if (rOss >= 1.05) headline.push({ big: `${rOss.toFixed(1)}x`, text: "cheaper per patient than gpt-oss-120b alone" });
  const rCl = ratio(by("claude"));
  if (rCl >= 1.05) headline.push({ big: `${rCl.toFixed(1)}x`, text: "cheaper per patient than Claude" });
  const rSup = ratio(by("nemotron-super"));
  if (rSup >= 1.05) headline.push({ big: `${rSup.toFixed(1)}x`, text: "cheaper per patient than Nemotron Super alone" });
  if (casc) headline.push({ big: usd(casc.costPerPatientUsd), text: "model cost to screen one patient with the Nemotron cascade" });

  return {
    stub: !!r.stub,
    test: String(r.dataset.test),
    pairs: Number(r.dataset.pairs),
    patients: Number(r.dataset.patients),
    bootstrap: r.dataset.bootstrap,
    configs: measured,
    headline,
  };
}
