// Bundles data/ (trial cache, patients, pairs, candidates) and the eval report into one JSON module
// so server code needs no runtime fs access (required on Cloudflare Workers). Output is git-ignored.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const data = path.join(root, "data");
const read = (p) => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } };

const trials = {};
const tdir = path.join(data, "trials");
if (fs.existsSync(tdir)) for (const f of fs.readdirSync(tdir).sort()) if (f.endsWith(".json")) trials[f.slice(0, -5)] = JSON.parse(fs.readFileSync(path.join(tdir, f), "utf8"));
const jsonl = (p) => (read(p) ?? "").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
const evalRaw = read(path.join(root, "public/eval/trec.json")) ?? read(path.join(root, "public/eval/latest.json"));

const out = {
  trials,
  patients: jsonl(path.join(data, "patients.jsonl")),
  pairs: jsonl(path.join(data, "pairs.jsonl")),
  candidates: jsonl(path.join(data, "candidates.jsonl")),
  fewshot: (() => { try { return JSON.parse(fs.readFileSync(path.join(data, "fewshot.json"), "utf8")); } catch { return []; } })(),
  calib_patients: jsonl(path.join(data, "calib_patients.jsonl")),
  calib_pairs: jsonl(path.join(data, "calib_pairs.jsonl")),
  supervlPool: (() => { try { return JSON.parse(fs.readFileSync(path.join(data, "supervl_pool.json"), "utf8")); } catch { return null; } })(),
  evalReport: evalRaw ? JSON.parse(evalRaw) : null,
  // Super VL pipeline rows (eval/supervl/run.ts --phase test); per-pair samples stay in the downloadable file only.
  supervlReport: (() => { const r = read(path.join(root, "public/eval/supervl.json")); if (!r) return null; const { samples, ...rest } = JSON.parse(r); return rest; })(),
};
fs.mkdirSync(path.join(root, "lib/generated"), { recursive: true });
fs.writeFileSync(path.join(root, "lib/generated/data.json"), JSON.stringify(out));
console.log(`bundle-data: ${Object.keys(trials).length} trials, ${out.patients.length} patients, ${out.pairs.length} pairs`);
