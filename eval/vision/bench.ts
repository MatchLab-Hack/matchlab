/**
 * Vision benchmark for the Super VL document intake: Nemotron 3.5 Super VL reading rendered scans of the 50 TREC CT 2022 notes.
 *   python eval/vision/render.py && npx tsx eval/vision/bench.ts [--endpoint http://localhost:3000/api/document] [--limit N]
 * Reader: --endpoint posts {image, filename} to the product route (DocResult contract); without it, eval/vision/reader.ts,
 * a stand-in with the same model, input and output, until /api/document is on main.
 * 1. Fact extraction from fax-quality scans and 5 phone photos: age and sex vs the note (regex gold on the first sentence);
 *    diagnoses + key findings and lab values vs the same reader on a clean digital render; numeric recall vs the source text.
 * 2. End to end: the 300 TREC pairs classified with the same match prompt (eval/trec directStage) on Super VL, from the
 *    image-derived summary and from the original text; agreement, accuracy vs TREC labels, and a text-vs-text noise floor.
 * Results: eval/vision/results/{report.md,summary.json,cache.jsonl}; failed calls are not cached. Needs NEBIUS_API_KEY.
 */
import fs from "fs";
import path from "path";
import type { DocResult } from "../../app/components/DocumentIntake";
import { readDocument, VL_MODEL, VL_PRICE, vlCost } from "./reader";
import { loadSplit } from "../trec/data";
import { Cache, directStage } from "../trec/pipeline";
import { pool } from "../trec/deps";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(__dirname, "results");
const SCANS = path.join(__dirname, "scans");
for (const f of [".env.local", ".env"]) {
  const p = path.join(ROOT, f);
  if (!process.env.NEBIUS_API_KEY && fs.existsSync(p)) for (const l of fs.readFileSync(p, "utf8").split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ""); }
}
const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const limit = Number(arg("--limit")) || undefined;
const ENDPOINT = arg("--endpoint");
const READER = ENDPOINT ? `POST ${ENDPOINT}` : "eval/vision/reader.ts (stand-in, same contract as /api/document)";
if (!ENDPOINT && !process.env.NEBIUS_API_KEY) throw new Error("NEBIUS_API_KEY missing");

type Read = { doc: DocResult | null; error?: string };
const cache = new Cache(path.join(OUT, "cache.jsonl"));
const dataUrl = (f: string) => `data:image/${f.endsWith(".png") ? "png" : "jpeg"};base64,${fs.readFileSync(f).toString("base64")}`;
async function post(file: string): Promise<DocResult> {
  const r = await fetch(ENDPOINT!, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image: dataUrl(file), filename: path.basename(file) }) });
  const d = await r.json();
  if (!r.ok || d.stub) throw new Error(d.error ?? `HTTP ${r.status}${d.stub ? " (stub)" : ""}`);
  return d;
}
const read = async (file: string): Promise<Read> => {
  try { return { doc: await cache.get<DocResult>(`read:${ENDPOINT ?? "standin"}:${path.basename(file)}`, () => (ENDPOINT ? post(file) : readDocument(dataUrl(file)))) }; }
  catch (e) { return { doc: null, error: String(e).slice(0, 300) }; }
};

// ---------- scoring helpers ----------
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+(?:[./][0-9]+)*/g) ?? [];
const nums = (s: string): string[] => s.match(/\d+(?:[.,/]\d+)*/g) ?? [];
const first = (t: string) => t.split(/(?<=\.)\s/)[0];
function ageGold(t: string) { const m = first(t).match(/(\d+)[- ]year[- ]old/i); return m ? Number(m[1]) : null; }
function sexGold(t: string) { const m = first(t).match(/\b(man|male|boy|gentleman|woman|female|girl|lady)\b/i); return m ? (/^(man|male|boy|gentleman)$/i.test(m[1]) ? "male" : "female") : null; }
const sexOf = (s: unknown) => (typeof s === "string" ? (/^(m|male|man|boy)/i.test(s.trim()) ? "male" : /^(f|female|woman|girl)/i.test(s.trim()) ? "female" : null) : null);
const overlap = (a: string, b: string) => { const A = new Set(words(a)), B = new Set(words(b)); return A.size ? [...A].filter((w) => B.has(w)).length / A.size : 0; };
const recall = <T,>(gold: T[], hit: (g: T) => boolean) => (gold.length ? gold.filter(hit).length / gold.length : null);
const mean = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };
const findings = (d: DocResult) => [...(d.extracted.diagnoses ?? []), ...(d.extracted.key_findings ?? [])];
const docText = (d: DocResult) => `${d.summary}\n${JSON.stringify(d.extracted)}`;

async function main() {
  const split = loadSplit("trec2022", limit);
  const ids = [...new Set(split.pairs.map((p) => p.patientId))];
  const docs = [
    ...ids.map((id) => ({ id, kind: "fax" as const, file: path.join(SCANS, `${id}.jpg`) })),
    ...ids.filter((id) => fs.existsSync(path.join(SCANS, `${id}_photo.jpg`))).map((id) => ({ id, kind: "photo" as const, file: path.join(SCANS, `${id}_photo.jpg`) })),
  ];
  console.log(`reading ${docs.length} scans + ${ids.length} clean renders with ${READER}...`);
  const got = await pool(docs, 8, (d) => read(d.file));
  const clean = new Map(await pool(ids, 8, async (id) => [id, await read(path.join(SCANS, `${id}_clean.png`))] as const));

  const rows = docs.map((d, i) => {
    const src = split.patients.get(d.id)!;
    const x = got[i].doc, ref = clean.get(d.id)!.doc;
    const ag = ageGold(src), sg = sexGold(src);
    return {
      id: d.id, kind: d.kind, file: path.relative(ROOT, d.file).replace(/\\/g, "/"), error: got[i].error,
      costUsd: x?.costUsd ?? 0, latencyMs: x?.latencyMs ?? 0, confidence: x?.confidence ?? null, unreadable: x?.unreadable_parts?.length ?? 0,
      age: ag === null || !x ? null : Number(parseInt(String(x.extracted.age ?? "")) === ag),
      sex: sg === null || !x ? null : Number(sexOf(x.extracted.sex) === sg),
      diagnosis: x && ref ? recall(findings(ref), (g) => findings(x).some((y) => overlap(g, y) >= 0.5 || overlap(y, g) >= 0.5)) : null,
      labs: x && ref ? recall(ref.extracted.labs ?? [], (g) => (x.extracted.labs ?? []).some((y) => words(String(y.value)).join(" ") === words(String(g.value)).join(" "))) : null,
      numbers: x ? recall(nums(src), (n) => nums(docText(x)).includes(n)) : null,
      summary: x?.summary ?? "",
    };
  });

  // ---------- end to end on Super VL: same match prompt, image-derived summary vs original text ----------
  const sum = (kind: string) => new Map(rows.filter((r) => r.kind === kind && r.summary).map((r) => [r.id, r.summary]));
  const fax = sum("fax"), photo = sum("photo");
  const jobs = split.pairs.flatMap((p) => [
    { p, src: "text", note: split.patients.get(p.patientId)! },
    { p, src: "text2", note: split.patients.get(p.patientId)! }, // repeat run: match-model noise floor
    ...(fax.has(p.patientId) ? [{ p, src: "fax", note: fax.get(p.patientId)! }] : []),
    ...(photo.has(p.patientId) ? [{ p, src: "photo", note: photo.get(p.patientId)! }] : []),
  ]);
  console.log(`classifying ${jobs.length} pair inputs with ${VL_MODEL}...`);
  let done = 0;
  const preds = await pool(jobs, 16, async (j) => {
    try {
      return await cache.get(`direct:${ENDPOINT ?? "standin"}:${VL_MODEL}:${j.src}:${j.p.patientId}:${j.p.nctId}`, async () => {
        const s = await directStage(VL_MODEL, j.note, split.trials.get(j.p.nctId)!);
        return { label: s.out as number | null, costUsd: vlCost(s.inputTokens, s.outputTokens), latencyMs: s.latencyMs };
      });
    } catch (e) { return { label: null as number | null, costUsd: 0, latencyMs: 0, error: String(e).slice(0, 200) }; }
    finally { if (++done % 100 === 0) console.log(`  ${done}/${jobs.length}`); }
  });
  const by = new Map(jobs.map((j, i) => [`${j.src}:${j.p.patientId}:${j.p.nctId}`, preds[i].label]));
  const e2e = (src: string) => {
    const ps = split.pairs.filter((p) => by.has(`${src}:${p.patientId}:${p.nctId}`));
    const ok = ps.filter((p) => by.get(`text:${p.patientId}:${p.nctId}`) != null && by.get(`${src}:${p.patientId}:${p.nctId}`) != null);
    const t = (p: (typeof ps)[number]) => by.get(`text:${p.patientId}:${p.nctId}`), v = (p: (typeof ps)[number]) => by.get(`${src}:${p.patientId}:${p.nctId}`);
    return { pairs: ps.length, scored: ok.length, agreement: mean(ok.map((p) => Number(t(p) === v(p)))), accuracyText: mean(ok.map((p) => Number(t(p) === p.label))), accuracyImage: mean(ok.map((p) => Number(v(p) === p.label))) };
  };
  const agg = (kind: "fax" | "photo") => {
    const r = rows.filter((x) => x.kind === kind);
    return {
      documents: r.length, errors: r.filter((x) => x.error).length, age: mean(r.map((x) => x.age)), sex: mean(r.map((x) => x.sex)),
      diagnosis: mean(r.map((x) => x.diagnosis)), labs: mean(r.map((x) => x.labs)), numbers: mean(r.map((x) => x.numbers)),
      meanCostUsd: mean(r.map((x) => x.costUsd)), p50LatencyMs: q(r.map((x) => x.latencyMs), 50), p95LatencyMs: q(r.map((x) => x.latencyMs), 95),
      unreadableFlags: r.reduce((a, x) => a + x.unreadable, 0),
    };
  };
  const summary = {
    reader: READER, model: VL_MODEL, matchModel: VL_MODEL, price: { ...VL_PRICE, source: "https://tokenfactory.nebius.com/api/public/models_info, checked 2026-12-02", region: "us-north1" },
    extraction: { fax: agg("fax"), photo: agg("photo") }, endToEnd: { fax: e2e("fax"), photo: e2e("photo"), textRepeat: e2e("text2") },
    match: { calls: preds.length, failed: preds.filter((p) => p.label === null).length, meanLatencyMs: mean(preds.map((p) => p.latencyMs || null)), costUsd: preds.reduce((a, p) => a + p.costUsd, 0) },
    timestamp: new Date().toISOString(),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, "summary.json"), JSON.stringify({ summary, rows }, null, 1));
  const x = summary.extraction, e = summary.endToEnd, m = summary.match;
  const line = (k: "fax" | "photo") => `| ${k === "fax" ? "Fax scan (rotated, blurred, speckled, JPEG q35)" : "Phone photo (perspective, shadow, blur)"} | ${x[k].documents} | ${pct(x[k].age)} | ${pct(x[k].sex)} | ${pct(x[k].diagnosis)} | ${pct(x[k].labs)} | ${pct(x[k].numbers)} | $${(x[k].meanCostUsd ?? 0).toFixed(4)} | ${(x[k].p50LatencyMs / 1000).toFixed(1)} s / ${(x[k].p95LatencyMs / 1000).toFixed(1)} s | ${x[k].errors} |`;
  const row = (label: string, r: ReturnType<typeof e2e>, img = "from image") => `| ${label} | ${r.scored}/${r.pairs} | ${pct(r.agreement)} | ${pct(r.accuracyText)} | ${pct(r.accuracyImage)} ${img === "from image" ? "" : `(${img})`} |`;
  const md = [
    `# Vision benchmark: Nemotron 3.5 Super VL reads scanned patient records`, "",
    `${summary.timestamp}. Reader: ${READER}. Model for reading and for the verdict: \`${VL_MODEL}\` on Nebius Token Factory (us-north1), $${VL_PRICE.inputPer1M} in / $${VL_PRICE.outputPer1M} out per 1M tokens (catalogue price). No OCR step.`, "",
    `Inputs: the 50 TREC CT 2022 patient notes (clinician-written synthetic cases) rendered by \`eval/vision/render.py\` as hospital letters on a fictional letterhead: a fax-quality scan of each, 5 phone photos, and a clean digital render as reference.`, "",
    `## Facts read from the image`, "",
    `| Input | Docs | Age | Sex | Findings recall | Lab value recall | Numeric value recall | Cost / doc | Latency p50 / p95 | Errors |`, `|---|---|---|---|---|---|---|---|---|---|`,
    line("fax"), line("photo"), "",
    `Age and sex: exact match with the first sentence of the source note. Findings and lab value recall: share of the diagnoses + key findings and of the lab values the reader finds on the clean digital render that it also finds on the degraded image. Numeric value recall: share of all numbers in the source note (ages, vitals, lab values, doses) present in the reader output.`, "",
    `## End to end: verdicts from the image vs from the text (all on Super VL)`, "",
    `Same match prompt (\`eval/trec/pipeline.ts\` directStage) with \`${VL_MODEL}\`, TREC CT 2022 pairs, so the whole path image, facts, verdict runs on Nemotron 3.5 Super VL.`, "",
    `| Input | Pairs | Verdict agreement with text | Accuracy from text | Accuracy from this input |`, `|---|---|---|---|---|`,
    row("Fax scan", e.fax), row("Phone photo", e.photo), row("Noise floor: same text, second run", e.textRepeat), "",
    `Agreement below 100% includes the match model's own run-to-run variance at temperature 0; the noise-floor row runs the identical text twice.`, "",
    `Matching: ${m.calls} calls, ${m.failed} failed, mean ${((m.meanLatencyMs ?? 0) / 1000).toFixed(1)} s, $${m.costUsd.toFixed(3)} in total. Reader flagged ${x.fax.unreadableFlags + x.photo.unreadableFlags} unreadable parts.`, "",
  ].join("\n");
  fs.writeFileSync(path.join(OUT, "report.md"), md);
  console.log(md);
}

main().catch((e) => { console.error(e); process.exit(1); });
