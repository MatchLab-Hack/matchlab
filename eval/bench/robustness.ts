/**
 * Robustness test (e): do verdicts survive the document intake?
 *   1. render: npx tsx eval/bench/robustness.ts render <outDir>      -> <outDir>/p<id>.html (20 TREC 2022 test patients as clinic letters)
 *      then screenshot each page to <outDir>/p<id>.png (eval/README.md shows the headless chrome-devtools-axi loop)
 *   2. run:    npx tsx eval/bench/robustness.ts run <outDir>          -> public/eval/robustness.json + public/eval/raw/robust-*.jsonl
 * The image goes through engine/document.ts readDocument (Nemotron 3.5 Super VL, the product's intake), the resulting
 * summary through the demo verdict model with protocol A, and each verdict is compared with the verdict from the typed note.
 * The letters are synthetic renderings of synthetic TREC topics: invented clinic, invented names, no real patient data.
 */
import fs from "fs";
import path from "path";
import { loadTest, PROTOCOLS, ROOT } from "./protocol";
import { callModel, costOf, BudgetGuard } from "./providers";
import { classify, promptSha, RAW_DIR, type Answer } from "./run";
import { accuracy, macroF1, percentile } from "./stats";

const MODEL = "nvidia/nemotron-3-super-120b-a12b"; // demo verdict model, thinking off (row super-120b-nothink)
const N = 20;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function patientsForTest(): string[] {
  const ids = [...new Set(loadTest().pairs.map((p) => p.patientId))].sort((a, b) => Number(a) - Number(b));
  return ids.filter((_, i) => i % 5 < 2).slice(0, N); // 2 of every 5 patients, spread over the whole set
}

function letter(id: string, note: string, i: number) {
  const scan = i % 2 === 1; // every second letter looks like a scan: slight tilt, grey paper, soft blur
  const dates = ["14 March 2026", "2 April 2026", "27 May 2026", "9 June 2026"];
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  html,body{margin:0;background:${scan ? "#d9d6cf" : "#fff"}}
  .page{width:1100px;min-height:1500px;margin:${scan ? "40px 50px" : "0"};padding:90px 100px;box-sizing:border-box;background:#fff;
    font:21px/1.55 "Times New Roman",Georgia,serif;color:#1d1d1d;${scan ? "transform:rotate(0.7deg);filter:blur(0.45px) contrast(0.92);box-shadow:0 2px 10px rgba(0,0,0,.25);" : ""}}
  .hd{display:flex;justify-content:space-between;border-bottom:2px solid #333;padding-bottom:18px;margin-bottom:34px}
  .hd b{font-size:26px} .meta{font-size:18px;color:#444;text-align:right}
  h2{font-size:22px;margin:0 0 18px} .sig{margin-top:60px}
  </style></head><body><div class="page">
  <div class="hd"><div><b>Northbridge Community Clinic</b><br>Department of Internal Medicine<br>12 Harbour Lane, Example City</div>
  <div class="meta">Date: ${dates[i % dates.length]}<br>Ref: TREC-2022-${esc(id)}<br>Synthetic test document</div></div>
  <h2>Clinical summary</h2>
  <p>Dear colleague,</p>
  <p>${esc(note).replace(/\n+/g, "</p><p>")}</p>
  <p>Kind regards,</p><div class="sig">Dr. A. Example<br>Consultant, Internal Medicine</div>
  </div></body></html>`;
}

async function run(dir: string) {
  // engine/document.ts (document intake) lives on the intake branch until merged; resolved at run time only.
  const { readDocument } = await import(path.join(ROOT, "engine/document"));
  const test = loadTest();
  const ids = patientsForTest();
  const textAns = new Map<string, Answer>(fs.readFileSync(path.join(RAW_DIR, "super-120b-nothink.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)).map((a: Answer) => [`${a.patientId}|${a.nctId}`, a]));
  const proto = PROTOCOLS.verdict;
  const guard = new BudgetGuard();
  const outFile = path.join(RAW_DIR, "robust-image-super-120b-nothink.jsonl");
  const docs: { patientId: string; summary: string; readCostUsd: number; readLatencyMs: number; model: string; confidence: number; unreadable: string[] }[] = [];
  const rows: (Answer & { textPred: number })[] = [];
  await Promise.all(ids.map(async (id) => {
    const png = path.join(dir, `p${id}.png`);
    if (!fs.existsSync(png)) throw new Error(`missing ${png}: render and screenshot first`);
    const doc = await readDocument([`data:image/png;base64,${fs.readFileSync(png).toString("base64")}`]);
    guard.add("nebius", doc.costUsd);
    docs.push({ patientId: id, summary: doc.summary, readCostUsd: doc.costUsd, readLatencyMs: doc.latencyMs, model: doc.model, confidence: doc.confidence, unreadable: doc.unreadable_parts });
    const pairs = test.pairs.filter((p) => p.patientId === id);
    await Promise.all(pairs.map(async (p) => {
      const r = await callModel(MODEL, proto.system, proto.user(doc.summary, test.trials.get(p.nctId)!), { maxTokens: 16000, thinking: false });
      const costUsd = costOf(MODEL, r.inputTokens, r.outputTokens);
      guard.add("nebius", costUsd);
      const t = textAns.get(`${p.patientId}|${p.nctId}`);
      rows.push({ patientId: p.patientId, nctId: p.nctId, label: p.label, ...classify(proto, r.content, r.finish, r.error), finish: r.finish, latencyMs: r.latencyMs, costUsd, inputTokens: r.inputTokens, outputTokens: r.outputTokens, content: r.content, promptSha: promptSha("verdict"), source: `image -> engine/document.ts readDocument (${doc.model}) -> protocol A`, textPred: t?.pred ?? -1 });
    }));
  }));
  guard.save();
  rows.sort((a, b) => Number(a.patientId) - Number(b.patientId) || a.nctId.localeCompare(b.nctId));
  fs.writeFileSync(outFile, rows.map((r) => JSON.stringify(r)).join("\n") + "\n");
  const img = rows.map((r) => ({ patientId: r.patientId, label: r.label, pred: r.pred }));
  const txt = rows.map((r) => ({ patientId: r.patientId, label: r.label, pred: r.textPred }));
  const report = {
    description: `${ids.length} TREC 2022 test patients rendered as one-page clinic letters (half of them with a scan look: tilt, grey paper, blur), screenshotted with headless Chrome, read by Nemotron 3.5 Super VL through the product's document intake (engine/document.ts), and the extracted summary judged by the demo verdict model (protocol A) on each patient's 6 trials. Compared with the verdicts from the typed notes.`,
    patients: ids,
    pairs: rows.length,
    verdictAgreement: rows.filter((r) => r.pred === r.textPred).length / rows.length,
    accuracyImage: accuracy(img), accuracyText: accuracy(txt),
    macroF1Image: macroF1(img), macroF1Text: macroF1(txt),
    readCostPerDocUsd: docs.reduce((s, d) => s + d.readCostUsd, 0) / docs.length,
    readLatencyP50Ms: Math.round(percentile(docs.map((d) => d.readLatencyMs), 50)),
    readModels: [...new Set(docs.map((d) => d.model))],
    meanConfidence: docs.reduce((s, d) => s + d.confidence, 0) / docs.length,
    note: "Same 120 pairs on both paths; differences come only from what the intake extracted. Per-pair answers: /eval/raw/robust-image-super-120b-nothink.jsonl.",
    documents: docs.sort((a, b) => Number(a.patientId) - Number(b.patientId)),
    generatedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(ROOT, "public/eval/robustness.json"), JSON.stringify(report, null, 1) + "\n");
  console.log(`agreement ${(report.verdictAgreement * 100).toFixed(1)}% F1 image ${report.macroF1Image.toFixed(3)} text ${report.macroF1Text.toFixed(3)} read $${report.readCostPerDocUsd.toFixed(4)}/doc p50 ${report.readLatencyP50Ms}ms models ${report.readModels}`);
}

const [cmd, dir] = process.argv.slice(2);
if (cmd === "render") {
  fs.mkdirSync(dir, { recursive: true });
  const test = loadTest();
  patientsForTest().forEach((id, i) => fs.writeFileSync(path.join(dir, `p${id}.html`), letter(id, test.patients.get(id)!, i)));
  console.log(patientsForTest().join(" "));
} else if (cmd === "run") run(dir).catch((e) => { console.error(e); process.exit(1); });
else if (cmd) { console.error("usage: robustness.ts render <dir> | run <dir>"); process.exit(1); }
