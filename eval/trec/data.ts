import fs from "fs";
import path from "path";
import { parseStudy, type Trial } from "./deps";

const ROOT = path.resolve(__dirname, "../..");
export interface Pair { patientId: string; nctId: string; label: 0 | 1 | 2 }
export interface Split { name: string; patients: Map<string, string>; pairs: Pair[]; trials: Map<string, Trial> }

const jsonl = (f: string) => fs.readFileSync(f, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));

/** name: trec2022 (test) or trec2021 (calibration only). limitPatients keeps the first N patients (smoke runs). */
export function loadSplit(name: "trec2022" | "trec2021", limitPatients?: number): Split {
  const dir = path.join(ROOT, "eval/datasets", name);
  const patients = new Map<string, string>();
  for (const r of jsonl(path.join(dir, "patients.jsonl"))) patients.set(String(r.id), String(r.text));
  let pairs: Pair[] = jsonl(path.join(dir, "pairs.jsonl")).map((r) => ({ patientId: String(r.patient_id), nctId: String(r.nct_id), label: Number(r.label) as 0 | 1 | 2 }));
  if (limitPatients) {
    const keep = new Set([...new Set(pairs.map((p) => p.patientId))].slice(0, limitPatients));
    pairs = pairs.filter((p) => keep.has(p.patientId));
  }
  const trials = new Map<string, Trial>();
  for (const p of pairs) {
    if (trials.has(p.nctId)) continue;
    for (const d of [path.join(dir, "trials"), path.join(ROOT, "eval/datasets/trec2021/trials"), path.join(ROOT, "data/trials")]) {
      const f = path.join(d, `${p.nctId}.json`);
      if (fs.existsSync(f)) { trials.set(p.nctId, parseStudy(JSON.parse(fs.readFileSync(f, "utf8")))); break; }
    }
    if (!trials.has(p.nctId)) throw new Error(`trial ${p.nctId} missing for ${name}`);
  }
  return { name, patients, pairs, trials };
}
