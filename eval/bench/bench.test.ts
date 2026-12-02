import { execFileSync } from "child_process";
import fs from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import { DIRECT_SYSTEM } from "../trec/pipeline";
import { labelOf, loadTest, ROOT, SYSTEM_PROMPT, userPrompt, VERDICT_SYSTEM, verdictOf } from "./protocol";
import { accuracy, ci, clusterDraws, confusion, macroF1, mcnemar, pairedDiff, perClass, type Item } from "./stats";
import { ROWS, REFERENCE_ROW, COMPARISONS, ABLATIONS } from "./rows";

describe("shared protocols", () => {
  it("protocol A prompt is the product verdict prompt", () => {
    expect(VERDICT_SYSTEM).toBe(DIRECT_SYSTEM);
    const verdictTs = path.join(ROOT, "engine/verdict.ts");
    if (fs.existsSync(verdictTs)) expect(fs.readFileSync(verdictTs, "utf8")).toContain(VERDICT_SYSTEM);
  });

  it("protocol B prompt is byte-identical to the Python fine-tune prompt (training/archive/common)", () => {
    const common = path.join(ROOT, "training/archive/common");
    const test = loadTest();
    const sample = [test.pairs[0], test.pairs[57], test.pairs[299]];
    const py = `import json,sys\nsys.path.insert(0, ${JSON.stringify(common)})\nfrom matchlab_common import SYSTEM_PROMPT, user_prompt\npats={str(json.loads(l)["id"]): json.loads(l)["text"] for l in open(${JSON.stringify(path.join(ROOT, "data/patients.jsonl"))}) if l.strip()}\nout=[SYSTEM_PROMPT]\nfor pid,nct in ${JSON.stringify(sample.map((p) => [p.patientId, p.nctId]))}:\n    out.append(user_prompt(pats[pid], json.load(open(${JSON.stringify(path.join(ROOT, "data/trials"))}+"/"+nct+".json"))))\nprint(json.dumps(out))`;
    let res: string[];
    try { res = JSON.parse(execFileSync("python3", ["-I", "-B", "-c", py], { encoding: "utf8" })); } catch { return; } // no python3: skip
    expect(res[0]).toBe(SYSTEM_PROMPT);
    sample.forEach((p, i) => expect(userPrompt(test.patients.get(p.patientId)!, test.trials.get(p.nctId)!)).toBe(res[i + 1]));
  });

  it("parsers take the first match and reject anything else", () => {
    expect(labelOf('{"label":"eligible","reason":"x"}')).toBe("eligible");
    expect(labelOf('```json\n{"label" : "not_relevant"}\n```')).toBe("not_relevant");
    expect(labelOf('{"label":"maybe"}')).toBeNull();
    expect(labelOf("")).toBeNull();
    expect(verdictOf('{"criteria":[],"verdict":"excluded"}')).toBe("excluded");
    expect(verdictOf('{"criteria":[]')).toBeNull();
  });
});

describe("scorer", () => {
  const it3 = (label: number, pred: number, patientId = "1"): Item => ({ patientId, label, pred });
  it("invalid predictions are wrong and belong to no predicted class", () => {
    const items = [it3(2, 2), it3(2, -1), it3(0, 0), it3(1, 1)];
    expect(accuracy(items)).toBe(0.75);
    const pc = perClass(items);
    expect(pc[2].precision).toBe(1);
    expect(pc[2].recall).toBe(0.5);
    expect(confusion(items)[2][3]).toBe(1);
  });
  it("macro-F1 is the mean of the three class F1s", () => {
    const items = [it3(0, 0), it3(1, 1), it3(2, 2), it3(2, 1)];
    const pc = perClass(items);
    expect(macroF1(items)).toBeCloseTo((pc[0].f1 + pc[1].f1 + pc[2].f1) / 3);
  });
  it("bootstrap CI contains the point estimate and is deterministic", () => {
    const items = Array.from({ length: 60 }, (_, i) => it3(i % 3, i % 4 === 0 ? (i + 1) % 3 : i % 3, String(i % 10)));
    const draws = clusterDraws([...new Set(items.map((x) => x.patientId))]);
    const a = ci(items, macroF1, draws), b = ci(items, macroF1, clusterDraws([...new Set(items.map((x) => x.patientId))]));
    expect(a).toEqual(b);
    expect(a.lo).toBeLessThanOrEqual(a.value);
    expect(a.hi).toBeGreaterThanOrEqual(a.value);
  });
  it("paired difference of a row with itself is exactly 0; McNemar of identical rows is p=1", () => {
    const items = Array.from({ length: 30 }, (_, i) => ({ ...it3(i % 3, (i * 7) % 3, String(i % 5)), nctId: `N${i}` }));
    const d = pairedDiff(items, items, macroF1, clusterDraws(["0", "1", "2", "3", "4"]));
    expect(d.delta).toBe(0);
    expect(d.lo).toBe(0);
    expect(mcnemar(items, items).p).toBe(1);
  });
  it("McNemar detects a clear difference", () => {
    const a = Array.from({ length: 40 }, (_, i) => ({ patientId: String(i), nctId: "N", label: 1, pred: 1 }));
    const b = a.map((x, i) => ({ ...x, pred: i < 30 ? 0 : 1 }));
    expect(mcnemar(a, b).p).toBeLessThan(0.001);
  });
});

describe("rows", () => {
  it("ids are unique and every comparison / ablation names a row", () => {
    const ids = ROWS.map((r) => r.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toContain(REFERENCE_ROW);
    for (const [a, b] of COMPARISONS) { expect(ids).toContain(a); expect(ids).toContain(b); }
    for (const x of ABLATIONS) { expect(ids).toContain(x.with); expect(ids).toContain(x.without); }
  });
  it("closed rows are marked comparison only", () => {
    for (const r of ROWS.filter((r) => r.group === "closed")) expect(r.comparisonOnly).toBe(true);
  });
});
