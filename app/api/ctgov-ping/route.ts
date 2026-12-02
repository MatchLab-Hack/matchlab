import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// Fixed URL only: connectivity check for ClinicalTrials.gov API v2 from the host.
const URL_FIXED = "https://clinicaltrials.gov/api/v2/studies?query.cond=diabetes&filter.overallStatus=RECRUITING&pageSize=20";

export async function GET() {
  const statuses: (number | string)[] = [];
  const latenciesMs: number[] = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    try {
      const r = await fetch(URL_FIXED, { cache: "no-store", signal: AbortSignal.timeout(15_000), headers: { accept: "application/json" } });
      await r.arrayBuffer();
      statuses.push(r.status);
    } catch (e) {
      statuses.push(e instanceof Error ? e.message : "error");
    }
    latenciesMs.push(Math.round(performance.now() - t0));
  }
  const s = [...latenciesMs].sort((a, b) => a - b);
  return NextResponse.json({ statuses, latenciesMs, medianMs: s[1] });
}
