/**
 * Super VL reading benchmark on the synthetic document pack (data/demo-docs/doc-*.json + page images).
 *   npx tsx data/demo-docs/bench/bench.ts [--endpoint http://localhost:3000/api/document]
 * Reader: --endpoint posts {image, filename} to the product route; without it, reader.ts (stand-in with the same
 * model, input and DocResult output). Scoring follows data/demo-docs/README.md: case-insensitive, a diagnosis or medication
 * counts when the expected string is contained in an extracted one (or the reverse); labs match on name and value.
 * Writes bench/results.json and prints the markdown table used in README.md. Needs NEBIUS_API_KEY (env or .env.local).
 */
import fs from "fs";
import path from "path";
import type { DocResult } from "../../../app/components/DocumentIntake";
import { readDocument, VL_MODEL, VL_PRICE } from "./reader";

const DIR = path.resolve(__dirname, "..");
const ROOT = path.resolve(DIR, "../..");
for (const f of [".env.local", ".env"]) {
  const p = path.join(ROOT, f);
  if (!process.env.NEBIUS_API_KEY && fs.existsSync(p)) for (const l of fs.readFileSync(p, "utf8").split(/\r?\n/)) { const m = l.match(/^\s*([A-Z_]+)\s*=\s*(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^["']|["']$/g, ""); }
}
const ENDPOINT = process.argv.includes("--endpoint") ? process.argv[process.argv.indexOf("--endpoint") + 1] : undefined;

type Expected = { age?: number | null; sex?: string | null; diagnoses?: string[]; labs?: { name: string; value?: string; unit?: string }[]; medications?: string[] };
type Gt = { id: string; kind: string; language: string; capture: string; expected: Expected };

const norm = (s: unknown) => String(s ?? "").toLowerCase().replace(/,/g, ".").replace(/\s+/g, " ").trim();
const has = (want: string, got: string[]) => got.some((g) => norm(g).includes(norm(want)) || (norm(g).length > 2 && norm(want).includes(norm(g))));
// Lenient diagnosis match: >= half of the expected words appear in one extracted item, after a few spelling folds.
const FOLD: [RegExp, string][] = [[/carcinoma/g, "cancer"], [/anaemia/g, "anemia"], [/coeliac/g, "celiac"], [/'s/g, ""]];
const toks = (s: string) => { let t = norm(s); for (const [a, b] of FOLD) t = t.replace(a, b); return t.match(/[a-z0-9]+/g) ?? []; };
const near = (want: string, got: string[]) => got.some((g) => { const w = toks(want), G = new Set(toks(g)); return w.length > 0 && w.filter((x) => G.has(x)).length / w.length >= 0.5; });
const num = (s: unknown) => norm(s).match(/[<>]?\d+(?:\.\d+)?/)?.[0];
const sexOf = (s: unknown) => (/^(f|female|woman|weiblich)/.test(norm(s)) ? "female" : /^(m|male|man|männlich)/.test(norm(s)) ? "male" : null);

async function read(file: string): Promise<DocResult> {
  const mime = file.endsWith(".png") ? "image/png" : "image/jpeg";
  const image = `data:${mime};base64,${fs.readFileSync(file).toString("base64")}`;
  if (!ENDPOINT) return readDocument(image);
  const r = await fetch(ENDPOINT, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ image, filename: path.basename(file) }) });
  const d = await r.json();
  if (!r.ok || d.stub) throw new Error(d.error ?? `HTTP ${r.status}`);
  return d;
}

function score(e: Expected, x: DocResult["extracted"]) {
  const hits: Record<string, [number, number]> = {}; // field -> [found, expected]
  const add = (k: string, ok: boolean) => { const h = (hits[k] ??= [0, 0]); h[0] += Number(ok); h[1] += 1; };
  if (e.age != null) add("age", parseInt(String(x.age ?? "")) === e.age);
  if (e.sex) add("sex", sexOf(x.sex) === e.sex);
  for (const d of e.diagnoses ?? []) { const got = [...(x.diagnoses ?? []), ...(x.key_findings ?? [])]; add("diagnoses", has(d, got)); add("diagnoses_words", near(d, got)); }
  for (const m of e.medications ?? []) add("medications", has(m, x.medications ?? []));
  for (const l of e.labs ?? []) add("labs", (x.labs ?? []).some((g) => has(l.name, [g.name]) && (!l.value || num(g.value) === num(l.value))));
  return hits;
}

async function main() {
  const gts: Gt[] = fs.readdirSync(DIR).filter((f) => /^doc-\d+\.json$/.test(f)).sort().map((f) => JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8")));
  const rows: { id: string; kind: string; language: string; capture: string; hits: Record<string, [number, number]>; costUsd: number; latencyMs: number; unreadable: number; error?: string; extracted?: DocResult["extracted"]; summary?: string }[] = [];
  for (let i = 0; i < gts.length; i += 5) {
    rows.push(...await Promise.all(gts.slice(i, i + 5).map(async (g) => {
      const page = fs.readdirSync(DIR).find((f) => f.startsWith(`${g.id}.p1.`))!;
      try {
        const r = await read(path.join(DIR, page));
        return { id: g.id, kind: g.kind, language: g.language, capture: g.capture, hits: score(g.expected, r.extracted), costUsd: r.costUsd, latencyMs: r.latencyMs, unreadable: r.unreadable_parts?.length ?? 0, extracted: r.extracted, summary: r.summary };
      } catch (e) { return { id: g.id, kind: g.kind, language: g.language, capture: g.capture, hits: {} as Record<string, [number, number]>, costUsd: 0, latencyMs: 0, unreadable: 0, error: String(e).slice(0, 200) }; }
    })));
  }
  const fields = ["age", "sex", "diagnoses", "diagnoses_words", "labs", "medications"];
  const acc = (rs: typeof rows, f: string) => { const t = rs.reduce((a, r) => [a[0] + (r.hits[f]?.[0] ?? 0), a[1] + (r.hits[f]?.[1] ?? 0)], [0, 0]); return t[1] ? `${((100 * t[0]) / t[1]).toFixed(0)}% (${t[0]}/${t[1]})` : "n/a"; };
  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
  const sorted = rows.map((r) => r.latencyMs).sort((a, b) => a - b);
  const groups: [string, typeof rows][] = [
    ["All 20", rows],
    ["German doctor's letters (10)", rows.filter((r) => r.language === "de")],
    ["Lab reports (5)", rows.filter((r) => r.kind === "lab_report")],
    ["Medication plans (5)", rows.filter((r) => r.kind === "medication_plan")],
    ["Clean render (7)", rows.filter((r) => r.capture === "rendered")],
    ["Fax-quality scan (7)", rows.filter((r) => r.capture === "scan")],
    ["Phone photo (6)", rows.filter((r) => r.capture === "photo")],
  ];
  const md = [
    `Reader: ${ENDPOINT ? `POST ${ENDPOINT}` : "bench/reader.ts (stand-in with the /api/document contract)"}, model \`${VL_MODEL}\`, ${new Date().toISOString().slice(0, 16)}Z. Errors: ${rows.filter((r) => "error" in r && r.error).length}/20.`, "",
    `| Documents | Age | Sex | Diagnoses (strict) | Diagnoses (word overlap) | Labs | Medications |`, `|---|${fields.map(() => "---").join("|")}|`,
    ...groups.map(([name, rs]) => `| ${name} | ${fields.map((f) => acc(rs, f)).join(" | ")} |`), "",
    `Cost per document: $${avg(rows.map((r) => r.costUsd)).toFixed(4)} (catalogue price $${VL_PRICE.inputPer1M} in / $${VL_PRICE.outputPer1M} out per 1M tokens). Latency per document: p50 ${(sorted[Math.floor(sorted.length / 2)] / 1000).toFixed(1)} s, max ${(sorted[sorted.length - 1] / 1000).toFixed(1)} s. Unreadable parts flagged: ${rows.reduce((a, r) => a + r.unreadable, 0)}.`,
  ].join("\n");
  fs.writeFileSync(path.join(__dirname, "results.json"), JSON.stringify({ reader: ENDPOINT ?? "stand-in", model: VL_MODEL, price: VL_PRICE, rows }, null, 1));
  console.log(md);
}

main().catch((e) => { console.error(e); process.exit(1); });
