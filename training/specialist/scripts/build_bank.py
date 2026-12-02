"""Layer 1: build the example bank from the DeepSeek teacher run (only answers that agree with the physicians).

  python scripts/build_bank.py --run data/runs/teacher_train.jsonl
"""
import argparse
import collections
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.learned import build_bank_rows  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="data/runs/teacher_train.jsonl")
    ap.add_argument("--out", default="data/bank.jsonl")
    a = ap.parse_args()
    topics = json.loads((ROOT / "data/topics.json").read_text())
    trials = {}
    for line in open(ROOT / "data/trials.jsonl"):
        t = json.loads(line)
        trials[t["nct_id"]] = t
    teacher = [json.loads(l) for l in open(ROOT / a.run)]
    rows = build_bank_rows(teacher, topics, trials)
    with open(ROOT / a.out, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print(f"bank: {len(rows)} verified examples from {len(teacher)} teacher answers |",
          dict(collections.Counter(r["gold"] for r in rows)), "|", len({r["topic"] for r in rows}), "patients")


if __name__ == "__main__":
    main()
