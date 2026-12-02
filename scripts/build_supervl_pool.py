"""Build data/supervl_pool.json: labelled TREC CT 2021 cases for retrieval few-shot.

Source: nemotron-training/data (2021 pairs, 2021 trial snapshot, topics). Only 2021 is read.
Leak rules: drops every 2021 patient in the calibration/dev split (data/calib_patients.jsonl, by id or by text)
and every trial in the TREC 2022 test set. Caps cases per patient and label so the pool stays balanced and small.

Usage: python scripts/build_supervl_pool.py <nemotron-training/data> [--per-label 12]
"""
import json
import random
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1])
per_label = int(sys.argv[sys.argv.index("--per-label") + 1]) if "--per-label" in sys.argv else 12
LABEL = {"not_relevant": 0, "excluded": 1, "eligible": 2}

def jsonl(p):
    return [json.loads(l) for l in open(p, encoding="utf-8") if l.strip()]

norm = lambda s: re.sub(r"\s+", " ", s).strip().lower()[:200]
calib = {str(r["id"]): r["text"] for r in jsonl(ROOT / "data/calib_patients.jsonl")}
calib_text = {norm(t) for t in calib.values()}
test_ncts = {r["nct_id"] for r in jsonl(ROOT / "data/test/trec2022_300.jsonl")}
topics = json.load(open(src / "topics.json", encoding="utf-8"))["2021"]
trials = {r["nct_id"]: r for r in jsonl(src / "trials.jsonl")}

def as_list(v):
    if isinstance(v, list):
        return v
    try:
        return json.loads(v)
    except Exception:
        return [v] if v else []

rows = [r for f in ("pairs_train.jsonl", "pairs_dev.jsonl") for r in jsonl(src / f) if r["year"] == "2021"]
keep_patients = {t for t in topics if t not in calib and norm(topics[t]) not in calib_text}
by = {}
for r in rows:
    if r["topic"] in keep_patients and r["nct_id"] in trials and r["nct_id"] not in test_ncts:
        by.setdefault((r["topic"], LABEL[r["gold"]]), []).append(r["nct_id"])

cases, used_trials = [], {}
for (topic, label), ncts in sorted(by.items()):
    ncts = sorted(set(ncts))
    random.Random(f"supervl-{topic}-{label}").shuffle(ncts)
    for n in ncts[:per_label]:
        t = trials[n]
        inc, exc = as_list(t["inclusion"]), as_list(t["exclusion"])
        crit = "Inclusion: " + " | ".join(str(x) for x in inc)[:500] + ("\nExclusion: " + " | ".join(str(x) for x in exc)[:400] if exc else "")
        used_trials[n] = {"title": t["title"], "conditions": ", ".join(as_list(t["conditions"])), "criteria": crit}
        cases.append({"patient": topic, "nct": n, "label": label})

assert not (set(c["patient"] for c in cases) & set(calib)), "calibration patient leaked into the pool"
assert not (set(used_trials) & test_ncts), "2022 test trial leaked into the pool"
out = {
    "source": "TREC CT 2021 (nemotron-training/data, 2021 trial snapshot); calibration patients and 2022 test trials removed",
    "perLabelPerPatient": per_label,
    "patients": {p: topics[p] for p in sorted({c["patient"] for c in cases}, key=int)},
    "trials": used_trials,
    "cases": cases,
}
(ROOT / "data/supervl_pool.json").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
cnt = [sum(c["label"] == l for c in cases) for l in range(3)]
print(f"pool: {len(cases)} cases, {len(out['patients'])} patients, {len(used_trials)} trials, labels 0/1/2 = {cnt}")
