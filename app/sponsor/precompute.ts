// Precompute the sponsor view: runs the unchanged matchPatient engine over all 50 demo patients and saves the trimmed results.
// Run: npx tsx --env-file=.env.local app/sponsor/precompute.ts   (resumes: patients already in snapshot.json are skipped)
import fs from "node:fs";
import path from "node:path";
import { matchPatient } from "@/engine";
import { samplePatients } from "@/engine/cases";
import { reduceResult, type Snapshot } from "./lib";

const OUT = path.join(process.cwd(), "app/sponsor/snapshot.json");
const CONCURRENCY = 5;

async function main() {
  const snap: Snapshot = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, "utf8")) : { createdAt: "", models: [], patients: [], pairs: [] };
  const done = new Set(snap.patients.map((p) => p.id));
  const todo = samplePatients().filter((p) => !done.has(p.id));
  console.log(`${done.size} cached, ${todo.length} to screen`);
  const save = () => {
    snap.createdAt = new Date().toISOString();
    snap.patients.sort((a, b) => Number(a.id) - Number(b.id));
    fs.writeFileSync(OUT, JSON.stringify(snap));
  };
  let next = 0;
  const worker = async () => {
    while (next < todo.length) {
      const p = todo[next++];
      try {
        const res = await matchPatient(p.text);
        const r = reduceResult(p.id, p.text, res);
        snap.patients.push(r.patient);
        snap.pairs.push(...r.pairs);
        snap.models = [...new Set([...snap.models, ...res.models])];
        snap.verdictMode = res.meta?.verdictMode; // which engine mode produced the snapshot (must match /screen)
        save();
        console.log(`#${p.id} ${res.trials.length} trials $${res.costUsd.toFixed(4)} ${(res.latencyMs / 1000).toFixed(1)}s${res.meta?.stub ? " STUB" : ""}`);
      } catch (e) {
        console.error(`#${p.id} failed: ${e instanceof Error ? e.message : e}`);
      }
    }
  };
  await Promise.all(Array.from({ length: CONCURRENCY }, worker));
  console.log(`done: ${snap.patients.length} patients, ${snap.pairs.length} pairs`);
}

main();
