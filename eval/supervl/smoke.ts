/* Live smoke of the app path: npx tsx eval/supervl/smoke.ts (loads ../.env, 2 trials). */
import fs from "fs";
import path from "path";
const env = path.resolve(__dirname, "../../../.env");
if (fs.existsSync(env)) for (const l of fs.readFileSync(env, "utf8").split(/\r?\n/)) { const m = l.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim(); }
import("../../engine").then(async ({ matchPatient }) => {
  const r = await matchPatient("A 58-year-old woman with type 2 diabetes on metformin, HbA1c 8.4%, BMI 33, no history of pancreatitis or kidney disease.", { maxTrials: 2 });
  console.log(JSON.stringify({ models: r.models, costUsd: r.costUsd, latencyMs: r.latencyMs, criteriaModel: r.meta?.criteriaModel, fallbacks: r.meta?.fallbacksUsed, fewShot: r.meta?.fewShot, stub: r.meta?.stub, trials: r.trials.map((t) => ({ nct: t.nctId, verdict: t.verdict, score: t.score.toFixed(2), criteria: t.criteria.length, evidence: t.criteria.filter((c) => c.evidence).length })) }, null, 1));
});
