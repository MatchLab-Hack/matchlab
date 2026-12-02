#!/usr/bin/env python3
"""TREC CT 2023 -> MatchLab training rows (same schema as build_data.py: T1 label-only + T3 prompt set).
Leak rules: reads ONLY the araag2 2023_processed config (never 2022_*); drops the 300 eval NCTs in data/pairs.jsonl.
Usage (from matchlab/):  python build_2023.py ARAAG2_2023.parquet OUT_DIR [--per-label 12] [--fetch CACHE_DIR]
  --fetch: re-fetch sampled trials from CT.gov via training/common/build_data.fetch so conditions/age/sex match the eval prompt format.
"""
import argparse, json, os, random, sys
from collections import Counter
import pandas as pd
sys.path.insert(0, "training/common")
from matchlab_common import SYSTEM_PROMPT, LABEL2VERDICT, user_prompt, answer_json, msgs_tokens, write_jsonl

MAP = {"definitely relevant": 2, "possibly relevant": 1, "not relevant": 0}  # checked vs NIST qrels2023: 29,787/29,787 rows agree

ap = argparse.ArgumentParser()
ap.add_argument("parquet"); ap.add_argument("out")
ap.add_argument("--per-label", type=int, default=12)
ap.add_argument("--val-topics", type=int, default=4)
ap.add_argument("--fetch", default=None)
a = ap.parse_args()

df = pd.read_parquet(a.parquet)
assert df["Label"].isin(MAP).all() and df["query_id"].nunique() == 37  # guards against loading a 2022_* config by mistake
ev = {json.loads(l)["nct_id"] for l in open("data/pairs.jsonl")}
df = df[~df["doc_id"].isin(ev) & df["Eligibility"].fillna("").str.strip().ne("")].copy()
df["label"] = df["Label"].map(MAP)

rows = []
for (q, lab), g in df.groupby(["query_id", "label"]):
    g = g.sample(min(a.per_label, len(g)), random_state=random.Random(f"2023-{q}-{lab}").randrange(1 << 30))
    for r in g.itertuples():
        facts = [l for l in r.Patient.splitlines() if l.split(":", 1)[-1].strip()]  # drop blank questionnaire fields
        note = f"Patient questionnaire ({r.disease}). Age and sex not stated.\n" + "\n".join(facts)
        trial = {"title": r.Title, "brief_summary": r.Summary, "eligibility_criteria": r.Eligibility}
        if a.fetch:
            from build_data import fetch
            trial = fetch(r.doc_id, a.fetch) or trial
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user_prompt(note, trial)}]
        if msgs_tokens(msgs) <= 7000:
            rows.append({"patient_id": f"t23-{q}", "nct_id": r.doc_id, "label": int(lab), "messages": msgs})

topics = sorted({r["patient_id"] for r in rows})
val = set(random.Random(2023).sample(topics, a.val_topics))
assert all(r["nct_id"] not in ev for r in rows)
os.makedirs(a.out, exist_ok=True)
for name, part in (("train", [r for r in rows if r["patient_id"] not in val]), ("val", [r for r in rows if r["patient_id"] in val])):
    write_jsonl(f"{a.out}/t1_{name}.jsonl", [{"messages": r["messages"] + [{"role": "assistant", "content": answer_json([], LABEL2VERDICT[r["label"]])}]} for r in part])
    write_jsonl(f"{a.out}/prompts_{name}.jsonl", part)
    print(name, len(part), dict(Counter(LABEL2VERDICT[r["label"]] for r in part)), "tokens", sum(msgs_tokens(r["messages"]) for r in part))
