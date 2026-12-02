"""Score one or more run files against the physicians' labels.

  python scripts/evaluate.py data/runs/kimi_matchlab300.jsonl data/runs/kimi_test.jsonl ...
Prints accuracy, macro-F1, NDCG@10 per patient (graded: eligible=2, excluded=1),
valid-JSON rate, mean latency and cost per pair / per screened patient (500 trials).

One table per test set, headline first:
  1. matchlab300: the shared 300-pair TREC 2022 set (50 unseen patients) every model on the
     MatchLab /eval leaderboard is scored on (run_model.py --testset matchlab300).
  2. test: this repo's 450-pair set (15 unseen 2022 patients, 150 per label).
Other splits (dev, train) follow in their own table.
"""
import collections
import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.core import LABELS, score  # noqa: E402
from scripts.run_model import PRICES  # noqa: E402

GAIN = {"eligible": 2, "excluded": 1, "not_relevant": 0}


def ndcg10(rows):
    per = collections.defaultdict(list)
    for r in rows:
        per[r["topic"]].append(r)
    vals = []
    for rs in per.values():
        ranked = sorted(rs, key=lambda r: -score(r.get("output")))[:10]
        dcg = sum((2 ** GAIN[r["gold"]] - 1) / math.log2(i + 2) for i, r in enumerate(ranked))
        ideal = sorted(rs, key=lambda r: -GAIN[r["gold"]])[:10]
        idcg = sum((2 ** GAIN[r["gold"]] - 1) / math.log2(i + 2) for i, r in enumerate(ideal))
        vals.append(dcg / idcg if idcg else 0)
    return sum(vals) / len(vals)


def macro_f1(rows):
    f1s = []
    for lab in LABELS:
        tp = sum(r["pred"] == lab and r["gold"] == lab for r in rows)
        fp = sum(r["pred"] == lab and r["gold"] != lab for r in rows)
        fn = sum(r["pred"] != lab and r["gold"] == lab for r in rows)
        p = tp / (tp + fp) if tp + fp else 0
        rc = tp / (tp + fn) if tp + fn else 0
        f1s.append(2 * p * rc / (p + rc) if p + rc else 0)
    return sum(f1s) / 3


def cost(rows, model):
    pin, pc, pout = PRICES.get(model, (0, 0, 0))
    tot = 0
    for r in rows:
        u = r.get("usage") or {}
        cached = ((u.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0
        tot += ((u.get("prompt_tokens", 0) - cached) * pin + cached * pc + u.get("completion_tokens", 0) * pout) / 1e6
    return tot / max(1, len(rows))


TABLES = {
    "matchlab300": ("HEADLINE - matchlab300: shared 300-pair TREC 2022 set, 50 unseen patients (comparable to /eval)", 300),
    "test": ("Second table - test: 450-pair TREC 2022 set, 15 unseen patients", 450),
}


def table(title, runs, expected):
    print(f"\n{title}")
    print(f"{'run':38s} {'n':>4s} {'acc':>6s} {'F1':>6s} {'NDCG10':>7s} {'valid':>6s} {'lat s':>6s} {'$/pair':>8s} {'$/patient':>9s}")
    meta = ROOT / "data/runs/models.json"
    mm = json.loads(meta.read_text()) if meta.exists() else {}
    for path, rows in runs:
        m = mm.get(Path(path).stem.rsplit("_", 1)[0], "")
        acc = sum(r["pred"] == r["gold"] for r in rows) / len(rows)
        lat = [r["latency"] for r in rows if r.get("latency")]
        c = cost(rows, m)
        print(f"{Path(path).stem:38s} {len(rows):4d} {acc:6.1%} {macro_f1(rows):6.3f} {ndcg10(rows):7.3f} "
              f"{sum(r['valid'] for r in rows) / len(rows):6.1%} {sum(lat) / max(1, len(lat)):6.1f} "
              f"{c:8.5f} {c * 500:9.3f}")
    partial = [Path(p).stem for p, rows in runs if expected and len(rows) != expected]
    if partial:
        print(f"  WARNING: partial run(s), not comparable to the full {expected}-pair set: {', '.join(partial)}")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    by_split = collections.defaultdict(list)
    for path in sys.argv[1:]:
        rows = [json.loads(l) for l in open(path)]
        if not rows:
            print(f"skipping empty run file {path}")
            continue
        by_split[rows[0].get("split", "?")].append((path, rows))
    for split, (title, expected) in TABLES.items():
        if split in by_split:
            table(title, by_split.pop(split), expected)
        else:
            print(f"\n{title}\n  (no run files for this set given)")
    for split, runs in by_split.items():
        table(f"Other - {split}", runs, 0)


if __name__ == "__main__":
    main()
