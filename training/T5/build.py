#!/usr/bin/env python3
"""T5: merge the full-data TREC CT 2021 build and the SIGIR 2016 build, re-check every leak rule on the merged set.

Run the builders first (see T5/README.md), then:  python T5/build.py
Writes T5/train.jsonl, T5/val.jsonl (label-only target, same prompt as T1) and T5/build_meta.json.
T5b:  python T5/build.py --run T5b --sources trec21 sigir trec23   (trec23 = research/scripts/build_2023.py output,
      asserted at <= 30% of the train rows)
"""
import argparse, json, os, random, re, sys
from collections import Counter

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(os.path.dirname(HERE), "common"))
from matchlab_common import msgs_tokens, read_jsonl, write_jsonl  # noqa
from build_data import DATA  # noqa
from build_t2 import shingles  # noqa

SEED = 20261202
MAX_SHARE = {"trec23": 0.30}  # questionnaire-style notes, unlike the 2022 prose test notes


def note(row):
    return re.match(r"Patient note:\n(.*?)\n\nClinical trial:", row["messages"][1]["content"], re.S).group(1)


def load(d, split):
    if os.path.exists(f"{d}/prompts_{split}.jsonl"):  # build_2023.py layout
        return read_jsonl(f"{d}/t1_{split}.jsonl"), read_jsonl(f"{d}/prompts_{split}.jsonl")
    return read_jsonl(f"{d}/{split}.jsonl"), read_jsonl(f"{d}/{split}_pairs.jsonl")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="T5")
    ap.add_argument("--sources", nargs="+", default=["trec21", "sigir"])
    a = ap.parse_args()
    D = os.path.join(os.path.dirname(HERE), a.run)
    n22 = {r["nct_id"] for r in read_jsonl(f"{DATA}/pairs.jsonl")}
    notes22 = [p["text"].strip() for p in read_jsonl(f"{DATA}/patients.jsonl")]
    sh22 = [shingles(t) for t in notes22]
    calib = {str(p["id"]) for p in read_jsonl(f"{DATA}/calib_patients.jsonl")}
    assert len(notes22) == 50 and len(n22) == 300

    out, meta = {"train": [], "val": []}, {"seed": SEED, "sources": {}}
    for src in a.sources:
        mp = f"{D}/{src}/build_meta.json"
        meta["sources"][src] = json.load(open(mp)) if os.path.exists(mp) else {}
        pats = {}
        for split in ("train", "val"):
            rows, pairs = load(f"{D}/{src}", split)
            meta["sources"][src][f"{split}_rows"] = len(rows)
            assert len(rows) == len(pairs)
            pats[split] = {p["patient_id"] for p in pairs}
            for r, p in zip(rows, pairs):
                assert p["nct_id"] not in n22, f"2022 test trial {p['nct_id']}"
                assert src != "trec21" or p["patient_id"] not in calib
                assert r["messages"][-1]["role"] == "assistant"
            out[split] += rows
        assert not (pats["train"] & pats["val"]), f"{src}: patient in train and val"
    for src, cap in MAX_SHARE.items():
        if src in a.sources:
            share = meta["sources"][src]["train_rows"] / len(out["train"])
            assert share <= cap, f"{src} is {share:.0%} of train"
            meta["sources"][src]["train_share"] = round(share, 3)

    # no TREC 2022 patient text: exact and near-duplicate (5-gram Jaccard) check on every distinct note
    jmax = 0.0
    for t in {note(r) for split in out.values() for r in split}:
        assert t.strip() not in notes22
        s = shingles(t)
        jmax = max(jmax, max(len(s & x) / len(s | x) for x in sh22))
    assert jmax < 0.5, jmax

    random.Random(SEED).shuffle(out["train"])
    for split, rows in out.items():
        write_jsonl(f"{D}/{split}.jsonl", rows)
        labels = Counter(json.loads(r["messages"][-1]["content"])["verdict"] for r in rows)
        meta[split] = {"n": len(rows), "labels": dict(labels), "tokens": sum(msgs_tokens(r["messages"]) for r in rows)}
    meta["max_jaccard_vs_2022_notes"] = round(jmax, 3)
    json.dump(meta, open(f"{D}/build_meta.json", "w"), indent=1)
    print(json.dumps({k: v for k, v in meta.items() if k != "sources"}, indent=1))


if __name__ == "__main__":
    main()
