"""Score one or more run files against the physicians' labels.

  python scripts/evaluate.py data/runs/kimi_matchlab300.jsonl data/runs/kimi_test.jsonl ...
Prints, per run: accuracy with a 95% bootstrap CI, macro-F1, NDCG@10 per patient (graded: eligible=2, excluded=1),
the dangerous-error rate, the valid-JSON rate, accuracy when the least confident cases go to the nurse,
mean latency and cost per pair / per screened patient (500 trials).

One table per test set, headline first:
  1. matchlab300: the shared 300-pair TREC 2022 set (50 unseen patients) every model on the
     MatchLab /eval leaderboard is scored on (run_model.py --testset matchlab300).
  2. test: this repo's 450-pair set (15 unseen 2022 patients, 150 per label).
Other splits (dev, train) follow in their own table.

Definitions (shared with scripts/results_table.py):
- A row's prediction is its `pred` if that is one of the three labels, else None. None (unparseable output, API error,
  unknown label) always counts as wrong: in accuracy, in macro-F1 (a miss for the gold class) and in the coverage curve.
- valid = the run's own strict check (JSON parses, label consistent with the verdicts, criterion ids match the trial).
  A row can be schema-invalid and still carry a usable label, so accuracy is the label agreement over all rows and
  `strict acc` is the share that is both valid and right.
- 95% CI: percentile bootstrap, 2,000 resamples, seed 0. Two flavours: resampling pairs, and resampling patients
  (all of a patient's pairs move together; more honest, because pairs of one patient are not independent).
  The table shows the patient CI when the rows carry a `topic`, else the pair CI.
- Dangerous error: the physicians say `excluded` (the patient must not be enrolled) and the model says `eligible`.
  Reported as a share of the gold-excluded pairs, with the count.
- Coverage: rows carry an optional `confidence` (0..1; from the served model's label-token logprob, or the
  self-consistency vote share for API models). Sort by confidence, keep the top X% automatic, send the rest to the
  nurse; report accuracy on the kept share at 100/90/80/70%. Rows without a prediction are lowest confidence.
  If any predicted row lacks a confidence the curve is n/a.
"""
import collections
import json
import math
import sys
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.core import LABELS, score  # noqa: E402
from scripts.run_model import PRICES  # noqa: E402

GAIN = {"eligible": 2, "excluded": 1, "not_relevant": 0}
B_RESAMPLES = 2000
SEED = 0
COVERAGES = (1.0, 0.9, 0.8, 0.7)
_IDX = {lab: i for i, lab in enumerate(LABELS)}  # pred index 3 = no prediction
ELIG, EXCL = _IDX["eligible"], _IDX["excluded"]


def pred_of(r):
    p = r.get("pred")
    return p if p in LABELS else None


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


# ---------------------------------------------------------------- confusion-based stats (vectorised for bootstrap)
def _onehot(rows):
    """n x 12 one-hot of (gold, pred) with pred 3 = no prediction."""
    codes = np.array([_IDX[r["gold"]] * 4 + (_IDX[pred_of(r)] if pred_of(r) else 3) for r in rows])
    return np.eye(12)[codes]


def _stats(conf):
    """conf: (..., 3, 4) confusion counts -> dict of arrays (accuracy, macro_f1, dangerous)."""
    tot = conf.sum(axis=(-2, -1))
    diag = np.stack([conf[..., i, i] for i in range(3)], -1)          # tp per label
    pred_tot = conf.sum(axis=-2)[..., :3]                              # predicted as label
    gold_tot = conf.sum(axis=-1)                                       # gold label
    fp, fn = pred_tot - diag, gold_tot - diag
    den = 2 * diag + fp + fn
    f1 = np.divide(2 * diag, den, out=np.zeros_like(den, dtype=float), where=den > 0)
    excl = gold_tot[..., EXCL]
    return {
        "accuracy": diag.sum(-1) / np.maximum(tot, 1),
        "macro_f1": f1.mean(-1),
        "dangerous": np.divide(conf[..., EXCL, ELIG], excl, out=np.zeros_like(excl, dtype=float), where=excl > 0),
    }


def point(rows):
    return {k: float(v) for k, v in _stats(_onehot(rows).sum(0).reshape(3, 4)).items()}


def macro_f1(rows):
    return point(rows)["macro_f1"]


def bootstrap(rows, by_patient=False, b=B_RESAMPLES, seed=SEED):
    """95% percentile CIs for accuracy, macro-F1 and dangerous-error rate.

    by_patient: resample patients (rows' `topic`) with replacement, keeping each patient's pairs together."""
    rng = np.random.default_rng(seed)
    n = len(rows)
    if by_patient:
        topics = sorted({r["topic"] for r in rows})
        tix = np.array([topics.index(r["topic"]) for r in rows])
        draws = rng.integers(0, len(topics), size=(b, len(topics)))
        w = np.stack([np.bincount(d, minlength=len(topics)) for d in draws])[:, tix]
    else:
        draws = rng.integers(0, n, size=(b, n))
        w = np.stack([np.bincount(d, minlength=n) for d in draws])
    conf = (w @ _onehot(rows)).reshape(b, 3, 4)
    return {k: (float(np.percentile(v, 2.5)), float(np.percentile(v, 97.5))) for k, v in _stats(conf).items()}


# ---------------------------------------------------------------- safety, triage, cost
def dangerous(rows):
    """(share, count, n gold-excluded): gold `excluded` predicted `eligible`."""
    excl = [r for r in rows if r["gold"] == "excluded"]
    k = sum(pred_of(r) == "eligible" for r in excl)
    return (k / len(excl) if excl else 0.0), k, len(excl)


def confidence(r):
    c = r.get("confidence")
    return float(c) if isinstance(c, (int, float)) and not isinstance(c, bool) else None


def coverage_curve(rows, levels=COVERAGES):
    """{coverage: accuracy on the most confident share kept automatic} or None when confidence is missing."""
    confs = []
    for r in rows:
        c = confidence(r)
        if pred_of(r) is None:
            c = -math.inf
        elif c is None:
            return None
        confs.append(c)
    order = sorted(range(len(rows)), key=lambda i: -confs[i])  # stable: ties keep file order
    right = [pred_of(rows[i]) == rows[i]["gold"] for i in order]
    out = {}
    for lv in levels:
        k = max(1, round(lv * len(rows)))
        out[lv] = sum(right[:k]) / k
    return out


def cost(rows, model):
    """Mean $ per pair from the token usage and PRICES; None when the model has no price."""
    if model not in PRICES:
        return None
    pin, pc, pout = PRICES[model]
    tot = 0
    for r in rows:
        u = r.get("usage") or {}
        cached = ((u.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0
        tot += (((u.get("prompt_tokens") or 0) - cached) * pin + cached * pc + (u.get("completion_tokens") or 0) * pout) / 1e6
    return tot / max(1, len(rows))


def tag_of(path):
    return Path(path).stem.rsplit("_", 1)[0]


def load_models(runs_dir=None):
    meta = Path(runs_dir or ROOT / "data/runs") / "models.json"
    return json.loads(meta.read_text()) if meta.exists() else {}


def metrics(rows, model=""):
    """Every number for one run, as plain JSON-able values."""
    n = len(rows)
    p = point(rows)
    ci_pairs = bootstrap(rows)
    has_topic = all("topic" in r for r in rows)
    ci_patients = bootstrap(rows, by_patient=True) if has_topic else None
    d_share, d_count, d_n = dangerous(rows)
    lat = [r["latency"] for r in rows if r.get("latency")]
    c = cost(rows, model)
    cov = coverage_curve(rows)
    return {
        "n": n,
        "patients": len({r["topic"] for r in rows}) if has_topic else None,
        "accuracy": p["accuracy"],
        "accuracy_ci95_pairs": ci_pairs["accuracy"],
        "accuracy_ci95_patients": ci_patients["accuracy"] if ci_patients else None,
        "macro_f1": p["macro_f1"],
        "macro_f1_ci95_pairs": ci_pairs["macro_f1"],
        "macro_f1_ci95_patients": ci_patients["macro_f1"] if ci_patients else None,
        "strict_accuracy": sum(bool(r.get("valid")) and pred_of(r) == r["gold"] for r in rows) / n,
        "ndcg10": ndcg10(rows) if has_topic else None,
        "valid_rate": sum(bool(r.get("valid")) for r in rows) / n,
        "no_prediction": sum(pred_of(r) is None for r in rows),
        "dangerous_rate": d_share,
        "dangerous_count": d_count,
        "gold_excluded": d_n,
        "dangerous_ci95_patients": ci_patients["dangerous"] if ci_patients else ci_pairs["dangerous"],
        "coverage_accuracy": {f"{int(k * 100)}%": v for k, v in cov.items()} if cov else None,
        "mean_latency_s": sum(lat) / len(lat) if lat else None,
        "usd_per_pair": c,
        "usd_per_patient_500_trials": c * 500 if c is not None else None,
    }


# ---------------------------------------------------------------- printing
TABLES = {
    "matchlab300": ("HEADLINE - matchlab300: shared 300-pair TREC 2022 set, 50 unseen patients (comparable to /eval)", 300),
    "test": ("Second table - test: 450-pair TREC 2022 set, 15 unseen patients", 450),
}


def _ci(lo_hi):
    return f"{lo_hi[0] * 100:4.1f}-{lo_hi[1] * 100:4.1f}" if lo_hi else "n/a"


def table(title, runs, expected):
    print(f"\n{title}")
    print(f"{'run':30s} {'n':>4s} {'acc':>6s} {'95% CI':>11s} {'F1':>6s} {'NDCG10':>7s} {'strict':>6s} {'valid':>6s} "
          f"{'X->E':>10s} {'acc@90/80/70% cov':>19s} {'lat s':>6s} {'$/pair':>8s} {'$/patient':>9s}")
    for path, rows in runs:
        mm = {**load_models(), **load_models(Path(path).parent)}  # models.json next to the run file wins
        m = metrics(rows, mm.get(tag_of(path), ""))
        ci = m["accuracy_ci95_patients"] or m["accuracy_ci95_pairs"]
        cov = m["coverage_accuracy"]
        cov_s = "/".join(f"{cov[k]:.0%}" for k in ("90%", "80%", "70%")) if cov else "n/a"
        lat = f"{m['mean_latency_s']:6.1f}" if m["mean_latency_s"] is not None else f"{'-':>6s}"
        cs = (f"{m['usd_per_pair']:8.5f} {m['usd_per_patient_500_trials']:9.3f}" if m["usd_per_pair"] is not None
              else f"{'-':>8s} {'-':>9s}")
        ndcg = f"{m['ndcg10']:7.3f}" if m["ndcg10"] is not None else f"{'-':>7s}"
        danger = f"{m['dangerous_rate']:4.0%} {m['dangerous_count']:>2d}/{m['gold_excluded']}"
        print(f"{Path(path).stem:30s} {m['n']:4d} {m['accuracy']:6.1%} {_ci(ci):>11s} {m['macro_f1']:6.3f} {ndcg} "
              f"{m['strict_accuracy']:6.1%} {m['valid_rate']:6.1%} {danger:>10s} {cov_s:>19s} {lat} {cs}")
        if m["no_prediction"]:
            print(f"  {'':28s} {m['no_prediction']} row(s) without a usable label, counted as wrong")
    print("  acc = label agrees with the physicians (rows without a label count as wrong); 95% CI = bootstrap over "
          "patients; strict = valid JSON and right; X->E = physicians 'excluded', model 'eligible' (share, count)")
    partial = [Path(p).stem for p, rows in runs if expected and len(rows) != expected]
    if partial:
        print(f"  WARNING: partial run(s), not comparable to the full {expected}-pair set: {', '.join(partial)}")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    by_split = collections.defaultdict(list)
    for path in sys.argv[1:]:
        rows = [json.loads(line) for line in Path(path).read_text().splitlines() if line.strip()]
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
