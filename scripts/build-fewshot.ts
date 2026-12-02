// Builds data/fewshot.json from the TREC CT 2021 calibration split (never 2022).
// Needs NEBIUS_API_KEY (embeddings + one-sentence rationales from Nemotron Super). Run: npx tsx scripts/build-fewshot.ts
import fs from "fs";
import path from "path";
import { z } from "zod";
import { embed } from "../engine/embed";
import { caseText, FEWSHOT_DIMS, LABEL_TEXT, type Example } from "../engine/fewshot";
import { chatJSON } from "../engine/llm";
import { CRITERIA_MODEL } from "../engine/models";
import { pool } from "../engine/pool";
import { loadPairs, loadPatients, loadTrialLocal } from "../engine/trials";

const OUT = path.resolve(__dirname, "../data/fewshot.json");
async function main() {
  const patients = new Map(loadPatients("calib_patients.jsonl").map((p) => [p.id, p.text]));
  const pairs = loadPairs("calib_pairs.jsonl");
  const items = pairs.map((p) => ({ p, patient: patients.get(p.patientId)!, trial: loadTrialLocal(p.nctId)! })).filter((x) => x.patient && x.trial);
  const withRat = await pool(items, 6, async (x) => {
    let rationale = `Expert label: ${LABEL_TEXT[x.p.label]}.`;
    try {
      const r = await chatJSON([
        { role: "system", content: 'You explain an expert eligibility judgment in ONE short sentence (max 30 words) that cites the decisive patient facts and trial criterion. Reply ONLY with JSON {"why":"..."}.' },
        { role: "user", content: `PATIENT: ${x.patient}\n\nTRIAL: ${x.trial.title}\n${x.trial.eligibilityCriteria.slice(0, 2500)}\n\nExpert label: ${LABEL_TEXT[x.p.label]}` },
      ], z.object({ why: z.string() }), { model: CRITERIA_MODEL, thinking: false, maxTokens: 400 });
      rationale = r.output.why;
    } catch (e) { console.warn("rationale failed", x.p.nctId, String(e).slice(0, 80)); }
    return { ...x, rationale };
  });
  const texts = withRat.map((x) => caseText(x.patient, x.trial));
  const vectors: number[][] = [];
  for (let i = 0; i < texts.length; i += 32) vectors.push(...(await embed(texts.slice(i, i + 32), undefined, FEWSHOT_DIMS)).vectors);
  const out: Example[] = withRat.map((x, i) => ({
    id: `${x.p.patientId}-${x.p.nctId}`, text: texts[i], patient: x.patient.slice(0, 700), trial: `${x.trial.title} (${x.trial.conditions.join(", ")})`,
    label: x.p.label, rationale: x.rationale, embedding: vectors[i].map((v) => Math.round(v * 1e4) / 1e4),
  }));
  fs.writeFileSync(OUT, JSON.stringify(out));
  console.log(`wrote ${out.length} examples to data/fewshot.json (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB)`);
}
main();
