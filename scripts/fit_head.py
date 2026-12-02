"""Layer 3: fit the decision head on Super VL's own verdicts vs the physicians' labels, then apply it.

  python scripts/fit_head.py --train-run data/runs/vl_taught_train.jsonl --apply data/runs/vl_taught_test.jsonl
Writes data/head.json (portable weights) and data/runs/<tag>+head_<split>.jsonl for scripts/evaluate.py.
"""
import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.learned import DecisionHead, features  # noqa: E402


def load(p):
    return [json.loads(l) for l in open(ROOT / p)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-run", required=True, help="Super VL run on 2021 training patients")
    ap.add_argument("--apply", nargs="+", required=True, help="run files to relabel (dev/test)")
    a = ap.parse_args()
    tr = [r for r in load(a.train_run) if "output" in r]
    head = DecisionHead().fit([features(r.get("output")) for r in tr], [r["gold"] for r in tr])
    acc_before = sum(r["pred"] == r["gold"] for r in tr) / len(tr)
    acc_after = sum(p == r["gold"] for p, r in zip(head.predict([features(r.get("output")) for r in tr]), tr)) / len(tr)
    (ROOT / "data/head.json").write_text(json.dumps(head.to_json(), indent=1))
    print(f"head fit on {len(tr)} pairs | train acc: Super VL rule {acc_before:.1%} -> head {acc_after:.1%} | data/head.json")

    meta_p = ROOT / "data/runs/models.json"
    meta = json.loads(meta_p.read_text()) if meta_p.exists() else {}
    for p in a.apply:
        rows = load(p)
        preds = head.predict([features(r.get("output")) for r in rows])
        stem = Path(p).stem
        tag, split = stem.rsplit("_", 1)
        out = ROOT / f"data/runs/{tag}+head_{split}.jsonl"
        with open(out, "w") as f:
            for r, pr in zip(rows, preds):
                o = dict(r.get("output") or {})
                o["label"] = pr
                f.write(json.dumps({**r, "pred": pr, "output": o, "match": pr == r["gold"]}) + "\n")
        meta[f"{tag}+head"] = meta.get(tag, "")
        acc = sum(pr == r["gold"] for pr, r in zip(preds, rows)) / len(rows)
        print(f"applied to {stem}: acc {sum(r['pred'] == r['gold'] for r in rows) / len(rows):.1%} -> {acc:.1%} | {out.relative_to(ROOT)}")
    meta_p.write_text(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
