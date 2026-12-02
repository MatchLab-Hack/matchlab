"""Turn filtered teacher outputs into Token Factory chat-format SFT files.

Keeps only teacher answers that are valid, internally consistent AND agree with the physicians.
The student is trained on the short STUDENT_SYSTEM prompt (not the long teacher prompt),
so inference stays cheap; the target is the compact JSON with short reasons.
"""
import argparse
import collections
import json
import random
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.core import STUDENT_SYSTEM, compact, user_message  # noqa: E402

MAX_TOKENS = 7600  # training context is 8192; leave headroom for the chat template


def approx_tokens(s):
    return len(s) // 3.6


def build(run_file, topics, trials, balance):
    rows = [json.loads(l) for l in open(run_file)]
    kept = [r for r in rows if r.get("valid") and r.get("match")]
    out, dropped_long = [], 0
    for r in kept:
        user = user_message(topics[r["year"]][r["topic"]], trials[r["nct_id"]])
        target = compact(r["output"])
        if approx_tokens(STUDENT_SYSTEM + user + target) > MAX_TOKENS:
            dropped_long += 1
            continue
        out.append((r["gold"], {"messages": [
            {"role": "system", "content": STUDENT_SYSTEM},
            {"role": "user", "content": user},
            {"role": "assistant", "content": target}]}))
    by = collections.defaultdict(list)
    for g, ex in out:
        by[g].append(ex)
    if balance:  # cap each label at 1.3x the smallest so no label dominates
        cap = int(min(len(v) for v in by.values()) * 1.3)
        for g in by:
            random.Random(1).shuffle(by[g])
            by[g] = by[g][:cap]
    final = [ex for v in by.values() for ex in v]
    random.Random(2).shuffle(final)
    stats = {"teacher_rows": len(rows), "kept_agree": len(kept), "too_long": dropped_long,
             "final": len(final), "by_label": {g: len(v) for g, v in by.items()}}
    return final, stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-run", default="data/runs/teacher_train.jsonl")
    ap.add_argument("--val-run", default="data/runs/teacher_dev.jsonl")
    a = ap.parse_args()
    topics = json.loads((ROOT / "data/topics.json").read_text())
    trials = {json.loads(l)["nct_id"]: json.loads(l) for l in open(ROOT / "data/trials.jsonl")}
    (ROOT / "data/sft").mkdir(exist_ok=True)
    for name, path, bal in (("train", a.train_run, True), ("val", a.val_run, False)):
        rows, stats = build(ROOT / path, topics, trials, bal)
        with open(ROOT / f"data/sft/{name}.jsonl", "w") as f:
            for ex in rows:
                f.write(json.dumps(ex, ensure_ascii=False) + "\n")
        toks = sorted(approx_tokens("".join(m["content"] for m in ex["messages"])) for ex in rows)
        print(name, stats, "| approx tokens: median", toks[len(toks) // 2] if toks else 0,
              "p95", toks[int(len(toks) * .95)] if toks else 0, "| total ~", int(sum(toks)))


if __name__ == "__main__":
    main()
