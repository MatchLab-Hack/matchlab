/**
 * Vision intake benchmark: NVIDIA Nemotron 3.5 Super VL reading rendered scans of the 50 TREC CT 2022 notes.
 *   python eval/vision/render.py && npx tsx eval/vision/bench.ts [--limit N]
 * 1. Field extraction from the fax-quality scans (and 5 phone photos) vs the source text:
 *    age and sex vs regex gold from the note; diagnoses and lab values vs the same extraction run on the clean text;
 *    numeric-value and word recall of the transcribed note.
 * 2. End to end: the 300 TREC pairs classified with the same match prompt (eval/trec directStage) from the
 *    image-derived note and from the original text; verdict agreement and accuracy vs TREC labels.
 *    Match model: --match-model <id>, default Super VL, so image -> facts -> verdict is all Nemotron 3.5 Super VL.
 * Results: eval/vision/results/{report,summary}[-match-<model>].{md,json} and cache.jsonl (failed calls are not cached).
 * Needs NEBIUS_API_KEY (env or .env.local).
 */
import fs from "fs";
import path from "path";
import { extractIntake, VL_MODEL, VL_PRICE, type Intake } from "../../app/api/intake/extract";
import { loadSplit } from "../trec/data";
import { Cache, directStage } from "../trec/pipeline";
import { pool } from "../trec/deps";

const ROOT = path.resolve(__dirname, "../..");
const OUT = path.join(__dirname, "results");
for (const f of [".env.local", ".env"]) {
  const p = path.join(ROOT, f);
  if (!process.env.NEBIUS_API_KEY && fs.existsSync(p)) for (const l of fs.readFileSync(p, "utf8").split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ""); }
}
if (!process.env.NEBIUS_API_KEY) throw new Error("NEBIUS_API_KEY missing");
const arg = (k: string) => (process.argv.includes(k) ? process.argv[process.argv.indexOf(k) + 1] : undefined);
const limit = Number(arg("--limit")) || undefined;
const MATCH_MODEL = arg("--match-model") ?? VL_MODEL;
const SUFFIX = MATCH_MODEL === VL_MODEL ? "" : `-match-${MATCH_MODEL.split("/").pop()}`;
const vlCost = (inT: number, outT: number) => (inT * VL_PRICE.inputPer1M + outT * VL_PRICE.outputPer1M) / 1_000_000;

type Ex = { intake: Intake | null; costUsd: number; latencyMs: number; usage?: { inputTokens: number; outputTokens: number }; error?: string };
const cache = new Cache(path.join(OUT, "cache.jsonl"));
// v2 keys: extraction re-run with token usage stored (v1 entries were priced with a placeholder and kept no usage).
const run = async (key: string, pages: string[] | string): Promise<Ex> => {
  try { return await cache.get<Ex>(`v2:${key}`, async () => { const r = await extractIntake(pages); return { intake: r.intake, usage: r.usage, costUsd: vlCost(r.usage.inputTokens, r.usage.outputTokens), latencyMs: r.latencyMs }; }); }
  catch (e) { return { intake: null, costUsd: 0, latencyMs: 0, error: String(e).slice(0, 300) }; }
};
const dataUrl = (f: string) => `data:image/jpeg;base64,${fs.readFileSync(f).toString("base64")}`;

// ---------- gold from the source text ----------
const words = (s: string): string[] => s.toLowerCase().match(/[a-z0-9]+(?:[./][0-9]+)*/g) ?? [];
const nums = (s: string): string[] => s.match(/\d+(?:[.,/]\d+)*/g) ?? [];
function ageGold(t: string) { const m = t.match(/(\d+)[- ]year[- ]old/i); return m ? Number(m[1]) : null; }
function sexGold(t: string) {
  const m = t.match(/\b(man|male|boy|gentleman|woman|female|girl|lady)\b/i);
  return m ? (/^(man|male|boy|gentleman)$/i.test(m[1]) ? "male" : "female") : null;
}
const overlap = (a: string, b: string) => { const A = new Set(words(a)), B = new Set(words(b)); return A.size ? [...A].filter((w) => B.has(w)).length / A.size : 0; };
function recall<T>(gold: T[], hit: (g: T) => boolean) { return gold.length ? gold.filter(hit).length / gold.length : null; }
function bagRecall(src: string[], got: string[]) {
  const bag = new Map<string, number>(); got.forEach((w) => bag.set(w, (bag.get(w) ?? 0) + 1));
  let hit = 0; for (const w of src) { const n = bag.get(w) ?? 0; if (n) { hit++; bag.set(w, n - 1); } }
  return src.length ? hit / src.length : null;
}
const mean = (xs: (number | null | undefined)[]) => { const v = xs.filter((x): x is number => typeof x === "number"); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);
const q = (xs: number[], p: number) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0; };

async function main() {
  const split = loadSplit("trec2022", limit);
  const ids = [...new Set(split.pairs.map((p) => p.patientId))];
  const scans = path.join(__dirname, "scans");
  const docs = [
    ...ids.map((id) => ({ id, kind: "fax" as const, file: path.join(scans, `${id}.jpg`) })),
    ...ids.filter((id) => fs.existsSync(path.join(scans, `${id}_photo.jpg`))).map((id) => ({ id, kind: "photo" as const, file: path.join(scans, `${id}_photo.jpg`) })),
  ];
  console.log(`extracting ${docs.length} documents + ${ids.length} text references with Super VL...`);
  const img = await pool(docs, 8, (d) => run(`img:${d.kind}:${d.id}`, [dataUrl(d.file)]));
  const ref = new Map(await pool(ids, 8, async (id) => [id, await run(`text:${id}`, split.patients.get(id)!)] as const));

  const rows = docs.map((d, i) => {
    const src = split.patients.get(d.id)!;
    const ex = img[i].intake, rx = ref.get(d.id)!.intake;
    const note = ex?.note ?? "";
    const ag = ageGold(src), sg = sexGold(src);
    return {
      ...d, file: path.relative(ROOT, d.file).replace(/\\/g, "/"), error: img[i].error, costUsd: img[i].costUsd, latencyMs: img[i].latencyMs,
      age: ag === null ? null : Number(ex?.summary.age === ag),
      sex: sg === null ? null : Number(ex?.summary.sex === sg),
      diagnosis: rx && ex ? recall(rx.summary.diagnoses, (g) => ex.summary.diagnoses.some((x) => overlap(g, x) >= 0.5 || overlap(x, g) >= 0.5)) : null,
      labs: rx && ex ? recall(rx.summary.labs, (g) => ex.summary.labs.some((x) => words(x.value).join(" ") === words(g.value).join(" "))) : null,
      numbers: recall(nums(src), (n) => nums(note).includes(n)),
      words: bagRecall(words(src), words(note)),
      unreadable: ex?.unreadable.length ?? 0,
      lowConfidence: ex?.source_spans.filter((s) => s.confidence === "low").length ?? 0,
      note,
    };
  });

  // ---------- end to end: same match prompt on image-derived vs original note ----------
  const notes = new Map(rows.filter((r) => r.kind === "fax").map((r) => [r.id, r.note]));
  const photoNotes = new Map(rows.filter((r) => r.kind === "photo").map((r) => [r.id, r.note]));
  const jobs = split.pairs.flatMap((p) => [
    { p, src: "text" as const, note: split.patients.get(p.patientId)! },
    { p, src: "text2" as const, note: split.patients.get(p.patientId)! }, // repeat run: match-model noise floor
    { p, src: "fax" as const, note: notes.get(p.patientId) ?? "" },
    ...(photoNotes.has(p.patientId) ? [{ p, src: "photo" as const, note: photoNotes.get(p.patientId)! }] : []),
  ]);
  console.log(`classifying ${jobs.length} pair inputs with ${MATCH_MODEL}...`);
  let done = 0;
  const preds = await pool(jobs, 12, async (j) => {
    try {
      // failures throw out of cache.get, so a rerun retries them
      return await cache.get(`direct:v2:${MATCH_MODEL}:${j.src}:${j.p.patientId}:${j.p.nctId}`, async () => {
        if (!j.note) throw new Error("empty note");
        const s = await directStage(MATCH_MODEL, j.note, split.trials.get(j.p.nctId)!);
        return { label: s.out as number | null, costUsd: MATCH_MODEL === VL_MODEL ? vlCost(s.inputTokens, s.outputTokens) : s.costUsd, latencyMs: s.latencyMs };
      });
    } catch (e) { return { label: null as number | null, costUsd: 0, latencyMs: 0, error: String(e).slice(0, 200) }; }
    finally { if (++done % 50 === 0) console.log(`  ${done}/${jobs.length}`); }
  });
  const byKey = new Map(jobs.map((j, i) => [`${j.src}:${j.p.patientId}:${j.p.nctId}`, preds[i]]));
  const e2e = (src: "fax" | "photo" | "text2") => {
    const ps = split.pairs.filter((p) => byKey.has(`${src}:${p.patientId}:${p.nctId}`));
    const t = ps.map((p) => byKey.get(`text:${p.patientId}:${p.nctId}`)!.label), v = ps.map((p) => byKey.get(`${src}:${p.patientId}:${p.nctId}`)!.label);
    const ok = ps.map((_, i) => t[i] !== null && v[i] !== null);
    return {
      pairs: ps.length, scored: ok.filter(Boolean).length,
      agreement: mean(ps.map((_, i) => (ok[i] ? Number(t[i] === v[i]) : null))),
      accuracyText: mean(ps.map((p, i) => (ok[i] ? Number(t[i] === p.label) : null))),
      accuracyImage: mean(ps.map((p, i) => (ok[i] ? Number(v[i] === p.label) : null))),
    };
  };

  const agg = (kind: "fax" | "photo") => {
    const r = rows.filter((x) => x.kind === kind);
    return {
      documents: r.length, errors: r.filter((x) => x.error).length,
      age: mean(r.map((x) => x.age)), sex: mean(r.map((x) => x.sex)), diagnosis: mean(r.map((x) => x.diagnosis)), labs: mean(r.map((x) => x.labs)),
      numbers: mean(r.map((x) => x.numbers)), words: mean(r.map((x) => x.words)),
      meanCostUsd: mean(r.map((x) => x.costUsd)), p50LatencyMs: q(r.map((x) => x.latencyMs), 50), p95LatencyMs: q(r.map((x) => x.latencyMs), 95),
      unreadableFlags: r.reduce((a, x) => a + x.unreadable, 0), lowConfidenceFacts: r.reduce((a, x) => a + x.lowConfidence, 0),
    };
  };
  const summary = {
    model: VL_MODEL, matchModel: MATCH_MODEL, price: { ...VL_PRICE, source: "https://tokenfactory.nebius.com/api/public/models_info, checked 2026-12-02" },
    extraction: { fax: agg("fax"), photo: agg("photo") }, endToEnd: { fax: e2e("fax"), photo: e2e("photo"), textRepeat: e2e("text2") },
    matchCostUsd: preds.reduce((a, p) => a + p.costUsd, 0), matchErrors: preds.filter((p) => p.label === null).length, matchMeanLatencyMs: mean(preds.map((p) => p.latencyMs || null)), timestamp: new Date().toISOString(),
  };
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `summary${SUFFIX}.json`), JSON.stringify({ summary, rows }, null, 1));
  const x = summary.extraction, e = summary.endToEnd;
  const line = (k: "fax" | "photo") => `| ${k === "fax" ? "Fax scan (rotated, blurred, speckled, JPEG q35)" : "Phone photo (perspective, shadow, blur)"} | ${x[k].documents} | ${pct(x[k].age)} | ${pct(x[k].sex)} | ${pct(x[k].diagnosis)} | ${pct(x[k].labs)} | ${pct(x[k].numbers)} | ${pct(x[k].words)} | $${(x[k].meanCostUsd ?? 0).toFixed(4)} | ${(x[k].p50LatencyMs / 1000).toFixed(1)} s / ${(x[k].p95LatencyMs / 1000).toFixed(1)} s | ${x[k].errors} |`;
  const md = [
    `# Vision intake benchmark: Nemotron 3.5 Super VL reads scanned patient records`, "",
    `${summary.timestamp}. Inputs: the 50 TREC CT 2022 patient notes (clinician-written synthetic cases) rendered by \`eval/vision/render.py\` as hospital letters (fictional letterhead), plus 5 phone-photo variants. No OCR step: the page image goes straight to \`nvidia/Nemotron-3.5-Super-VL\` on Nebius Token Factory.`, "",
    `## Field extraction from the image`, "",
    `| Input | Docs | Age | Sex | Diagnosis recall | Lab value recall | Numeric value recall | Word recall | Cost / doc | Latency p50 / p95 | Errors |`, `|---|---|---|---|---|---|---|---|---|---|---|`,
    line("fax"), line("photo"), "",
    `Age and sex: exact match against the source note (regex gold). Diagnosis and lab recall: share of the diagnoses / lab values that the same model extracts from the clean source text that it also extracts from the image. Numeric value recall: share of all numbers in the source note found in the transcribed note. Word recall: bag-of-words recall of the transcription. Cost at the Token Factory catalogue price for Super VL ($${VL_PRICE.inputPer1M} in / $${VL_PRICE.outputPer1M} out per 1M tokens, region us-north1).`, "",
    `## End to end: verdicts from the image vs from the text`, "",
    `Same match prompt (\`eval/trec/pipeline.ts\` directStage, \`${MATCH_MODEL}\`), TREC CT 2022 pairs.${MATCH_MODEL === VL_MODEL ? " The whole path, image to facts to verdict, runs on Nemotron 3.5 Super VL." : ""}`, "",
    `| Input | Pairs | Verdict agreement image vs text | Accuracy from text | Accuracy from image |`, `|---|---|---|---|---|`,
    `| Fax scan | ${e.fax.scored}/${e.fax.pairs} | ${pct(e.fax.agreement)} | ${pct(e.fax.accuracyText)} | ${pct(e.fax.accuracyImage)} |`,
    `| Phone photo | ${e.photo.scored}/${e.photo.pairs} | ${pct(e.photo.agreement)} | ${pct(e.photo.accuracyText)} | ${pct(e.photo.accuracyImage)} |`,
    `| Noise floor: text, second run | ${e.textRepeat.scored}/${e.textRepeat.pairs} | ${pct(e.textRepeat.agreement)} | ${pct(e.textRepeat.accuracyText)} | ${pct(e.textRepeat.accuracyImage)} (second text run) |`, "",
    `Matching: ${preds.length} calls, ${summary.matchErrors} failed, mean ${((summary.matchMeanLatencyMs ?? 0) / 1000).toFixed(1)} s, $${summary.matchCostUsd.toFixed(3)} in total.${MATCH_MODEL === VL_MODEL ? "" : " Price from engine/models.ts."} Agreement below 100% also contains run-to-run variance of the match model at temperature 0: the noise-floor row runs the same text twice.`, "",
    `Flags raised by the model: ${x.fax.unreadableFlags + x.photo.unreadableFlags} "unreadable" items, ${x.fax.lowConfidenceFacts + x.photo.lowConfidenceFacts} low-confidence facts.`, "",
  ].join("\n");
  fs.writeFileSync(path.join(OUT, `report${SUFFIX}.md`), md);
  console.log(md);
}

main().catch((e) => { console.error(e); process.exit(1); });
