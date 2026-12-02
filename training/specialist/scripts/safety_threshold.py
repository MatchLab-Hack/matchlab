"""Safety setting for the specialist: how sure must it be before it says "eligible"?

The dangerous error is the physicians saying `excluded` and the model saying `eligible` (a patient sent to a trial
they cannot join). Rows scored with `run_model.py --logprobs` carry `probs` (the model's distribution over the three
labels at the label token). Two policies, both tuned on DEV ONLY and then applied unchanged to the test set:

  bias    : multiply P(eligible) by w (< 1) and take the argmax again. Picks the smallest w whose dev accuracy stays
            within --max-drop points of the untouched model, i.e. the fewest dangerous errors at (almost) no cost.
  review  : when the model says eligible with P(eligible) < t, send the pair to a nurse instead of answering.
            Reported as coverage (share answered automatically) and dangerous errors among the automatic answers.

  python scripts/safety_threshold.py --dev data/runs/qwen32_w2_lp_dev.jsonl --test data/runs/qwen32_w2_lp_matchlab300.jsonl
"""
import argparse
import json
from pathlib import Path

LABELS = ("eligible", "excluded", "not_relevant")


def load(path):
    return [json.loads(line) for line in open(path) if line.strip()]


def predict(row, w=1.0):
    probs = row.get("probs")
    if not probs:
        return row.get("pred")  # no logprobs (invalid output): unchanged
    scored = {L: probs.get(L, 0.0) * (w if L == "eligible" else 1.0) for L in LABELS}
    return max(scored, key=scored.get)


def metrics(rows, w=1.0):
    n = len(rows)
    preds = [predict(r, w) for r in rows]
    acc = sum(p == r["gold"] for p, r in zip(preds, rows)) / max(1, n)
    excl = [p for p, r in zip(preds, rows) if r["gold"] == "excluded"]
    elig = [p for p, r in zip(preds, rows) if r["gold"] == "eligible"]
    return {"acc": acc, "dangerous": sum(p == "eligible" for p in excl), "n_excluded": len(excl),
            "eligible_found": sum(p == "eligible" for p in elig), "n_eligible": len(elig)}


def review(rows, t):
    """Model says eligible with P(eligible) < t -> nurse review. Returns coverage, accuracy and dangerous among auto."""
    auto = [r for r in rows if not (r.get("pred") == "eligible" and (r.get("probs") or {}).get("eligible", 1.0) < t)]
    acc = sum(r.get("pred") == r["gold"] for r in auto) / max(1, len(auto))
    dangerous = sum(r.get("pred") == "eligible" and r["gold"] == "excluded" for r in auto)
    return {"coverage": len(auto) / max(1, len(rows)), "acc_auto": acc, "dangerous_auto": dangerous}


def tune_bias(dev, max_drop):
    """Fewest dangerous errors on dev within the accuracy budget; ties -> higher accuracy, then the mildest w."""
    base = metrics(dev)["acc"]
    ok = []
    for i in range(100, 0, -1):  # w from 1.00 down to 0.01
        w = i / 100
        m = metrics(dev, w)
        if m["acc"] >= base - max_drop - 1e-9:
            ok.append((m["dangerous"], -m["acc"], -w))
    return -min(ok)[2]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dev", required=True)
    ap.add_argument("--test", required=True)
    ap.add_argument("--max-drop", type=float, default=0.01, help="dev accuracy we may give up (0.01 = 1 point)")
    ap.add_argument("--json", default="", help="write the summary here")
    a = ap.parse_args()
    dev, test = load(a.dev), load(a.test)
    have = sum(bool(r.get("probs")) for r in test) / max(1, len(test))
    w = tune_bias(dev, a.max_drop)
    out = {"dev": a.dev, "test": a.test, "rows_with_probs_test": round(have, 3), "w": w,
           "dev_before": metrics(dev), "dev_after": metrics(dev, w),
           "test_before": metrics(test), "test_after": metrics(test, w),
           "review_test": {t: review(test, t) for t in (0.6, 0.8, 0.9, 0.95)}}
    f = lambda m: (f"acc {m['acc']:.1%} | dangerous {m['dangerous']}/{m['n_excluded']} | "
                   f"eligible found {m['eligible_found']}/{m['n_eligible']}")
    print(f"rows with logprobs (test): {have:.0%} | eligible weight tuned on dev: w = {w}")
    print("dev   before:", f(out["dev_before"]), "\n      after: ", f(out["dev_after"]))
    print("TEST  before:", f(out["test_before"]), "\n      after: ", f(out["test_after"]))
    for t, r in out["review_test"].items():
        print(f"review below P(eligible) {t}: automatic {r['coverage']:.0%} | acc on automatic {r['acc_auto']:.1%} | "
              f"dangerous on automatic {r['dangerous_auto']}")
    if a.json:
        Path(a.json).write_text(json.dumps(out, indent=1))


if __name__ == "__main__":
    main()
