"""Stacked ensemble: the TrialMatch specialist's confidence plus votes from other models, selected on DEV ONLY.

Each voter gives a distribution over the three labels per pair:
  - rows with `probs` (the specialist scored with --logprobs): that distribution
  - a sample group (e.g. deepseek + deepseek_s1..s4): the vote shares of its samples (self-consistency)
  - any other run: one-hot of its label; no readable label abstains (all zeros)
Combined score(L) = sum_m w_m * p_m(L), then an optional eligible weight (fewer dangerous errors).

Selection uses dev (TREC 2021 patients, never trained on) only: every subset of the candidate voters, member weights
in {1, 2} for the specialist, highest dev accuracy, ties -> macro-F1 -> fewer members. The chosen rule is written to
JSON BEFORE the test file is read, then applied once to matchlab300 (2022). A pre-registered rule (all open voters,
equal weights) is reported next to it, so a lucky dev pick is visible.

  python scripts/ensemble.py --spec qwen32_w2_lp --voters deepseek_sc,deepseek_think,vl_plain,qwen30b --out docs/ensemble.json
"""
import argparse
import itertools
import json
import random
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LABELS = ("eligible", "excluded", "not_relevant")
GROUPS = {"deepseek_sc": ["deepseek", "deepseek_s1", "deepseek_s2", "deepseek_s3", "deepseek_s4"]}
CLOSED = {"gpt62sol", "gpt62solhigh", "gpt62hc"}


def key(r):
    return (str(r["year"]), str(r["topic"]), r["nct_id"])


def load_run(tag, split):
    path = ROOT / f"data/runs/{tag}_{split}.jsonl"
    rows = {}
    for line in open(path):
        if line.strip():
            r = json.loads(line)
            rows[key(r)] = r
    return rows


def dist_of(r):
    if r is None:
        return {L: 0.0 for L in LABELS}
    if r.get("probs"):
        return {L: float(r["probs"].get(L, 0.0)) for L in LABELS}
    p = r.get("pred")  # any readable label counts, as in evaluate.py's headline accuracy; no label = abstain
    return {L: 1.0 if L == p else 0.0 for L in LABELS}


def voter(tag, split):
    """{pair key: distribution} for a run tag or a sample group."""
    tags = GROUPS.get(tag, [tag])
    runs = [load_run(t, split) for t in tags]
    keys = set().union(*runs)
    out = {}
    for k in keys:
        ds = [dist_of(run.get(k)) for run in runs]
        out[k] = {L: sum(d[L] for d in ds) / len(ds) for L in LABELS}
    return out


def gold_of(split, spec):
    return {k: r["gold"] for k, r in load_run(spec, split).items()}


def combine(votes, weights, k, w_elig=1.0):
    s = {L: sum(w * votes[m].get(k, {}).get(L, 0.0) for m, w in weights.items()) for L in LABELS}
    s["eligible"] *= w_elig
    if max(s.values()) <= 0:
        return None
    return max(LABELS, key=lambda L: (s[L], -LABELS.index(L)))


def score(gold, votes, weights, w_elig=1.0):
    keys = sorted(gold)
    preds = {k: combine(votes, weights, k, w_elig) for k in keys}
    acc = sum(preds[k] == gold[k] for k in keys) / len(keys)
    f1s = []
    for L in LABELS:
        tp = sum(preds[k] == L and gold[k] == L for k in keys)
        fp = sum(preds[k] == L and gold[k] != L for k in keys)
        fn = sum(preds[k] != L and gold[k] == L for k in keys)
        f1s.append(2 * tp / max(1, 2 * tp + fp + fn))
    dangerous = sum(preds[k] == "eligible" and gold[k] == "excluded" for k in keys)
    n_excl = sum(gold[k] == "excluded" for k in keys)
    return {"acc": acc, "macro_f1": sum(f1s) / 3, "dangerous": dangerous, "n_excluded": n_excl, "n": len(keys),
            "preds": preds}


def patient_ci(gold, preds, iters=1000, seed=20221202):
    """95% bootstrap CI of accuracy over patients (same clustering as evaluate.py)."""
    by_p = {}
    for k in gold:
        by_p.setdefault(k[:2], []).append(preds[k] == gold[k])
    pats = list(by_p)
    rnd = random.Random(seed)
    accs = []
    for _ in range(iters):
        hits = [h for p in (rnd.choice(pats) for _ in pats) for h in by_p[p]]
        accs.append(sum(hits) / len(hits))
    accs.sort()
    return accs[int(0.025 * iters)], accs[int(0.975 * iters) - 1]


ELIG_WEIGHTS = (1.0, 0.8, 0.6, 0.5, 0.4, 0.3)


def select(gold_dev, votes_dev, spec, voters, max_danger=0.15):
    """Every member subset x specialist weight {1, 2} x eligible weight, on dev only. Keep configurations whose dev
    dangerous rate (excluded called eligible / all excluded) is <= max_danger; among them the highest dev accuracy,
    then macro-F1, then fewer members, then the mildest eligible weight. None qualify -> lowest dangerous rate."""
    best, fallback = None, None
    for r in range(0, len(voters) + 1):
        for subset in itertools.combinations(voters, r):
            for ws in (1.0, 2.0):
                if not subset and ws == 2.0:
                    continue
                weights = {spec: ws, **{m: 1.0 for m in subset}}
                for we in ELIG_WEIGHTS:
                    m = score(gold_dev, votes_dev, weights, we)
                    rate = m["dangerous"] / max(1, m["n_excluded"])
                    cand = (m["acc"], m["macro_f1"], -len(subset), we, weights)
                    if rate <= max_danger + 1e-9 and (best is None or cand[:4] > best[:4]):
                        best = cand
                    fb = (-rate, m["acc"], -len(subset), we, weights)
                    if fallback is None or fb[:4] > fallback[:4]:
                        fallback = fb
    pick = best or fallback
    return pick[4], pick[3]


def tune_eligible(gold_dev, votes_dev, weights, max_drop=0.01):
    base = score(gold_dev, votes_dev, weights)["acc"]
    ok = []
    for i in range(100, 29, -5):
        w = i / 100
        m = score(gold_dev, votes_dev, weights, w)
        if m["acc"] >= base - max_drop - 1e-9:
            ok.append((m["dangerous"], -m["acc"], -w))
    return -min(ok)[2]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--spec", required=True, help="specialist run tag (scored with --logprobs)")
    ap.add_argument("--voters", required=True, help="comma-separated run tags or groups (deepseek_sc)")
    ap.add_argument("--dev", default="dev")
    ap.add_argument("--test", default="matchlab300")
    ap.add_argument("--out", default="docs/ensemble.json")
    ap.add_argument("--max-danger", type=float, default=0.15, help="max dev share of excluded pairs called eligible")
    a = ap.parse_args()
    voters = [v for v in a.voters.split(",") if v]
    gold_dev = gold_of(a.dev, a.spec)
    votes_dev = {m: voter(m, a.dev) for m in [a.spec] + voters}

    # 1) choose on dev only, freeze to disk before the test set is opened
    chosen, w_elig = select(gold_dev, votes_dev, a.spec, voters, a.max_danger)
    w_elig_prereg = tune_eligible(gold_dev, votes_dev, {a.spec: 1.0, **{m: 1.0 for m in voters if m not in CLOSED}})
    prereg = {a.spec: 1.0, **{m: 1.0 for m in voters if m not in CLOSED}}
    frozen = {"selected_on": f"{a.dev} only (TREC 2021 patients)", "criterion":
              f"highest dev accuracy with dev dangerous rate <= {a.max_danger:.0%} of excluded pairs (fixed before any run), "
              "then macro-F1, fewer members, milder eligible weight", "chosen": chosen, "eligible_weight": w_elig,
              "preregistered": prereg, "preregistered_eligible_weight": w_elig_prereg}
    out_path = ROOT / a.out
    out_path.write_text(json.dumps(frozen, indent=1))

    # 2) apply once to the test set
    gold_t = gold_of(a.test, a.spec)
    votes_t = {m: voter(m, a.test) for m in [a.spec] + voters}
    rows = []
    for name, w, we in [("specialist alone", {a.spec: 1.0}, 1.0),
                        ("pre-registered: all open voters, equal", prereg, 1.0),
                        ("pre-registered + safety weight", prereg, w_elig_prereg),
                        ("dev-selected (safety-constrained)", chosen, w_elig)]:
        d, t = score(gold_dev, votes_dev, w, we), score(gold_t, votes_t, w, we)
        lo, hi = patient_ci(gold_t, t["preds"])
        rows.append({"name": name, "weights": w, "eligible_weight": we,
                     "dev": {k: v for k, v in d.items() if k != "preds"},
                     "test": {**{k: v for k, v in t.items() if k != "preds"}, "ci": [lo, hi]}})
        print(f"{name:42s} dev acc {d['acc']:.1%} | TEST acc {t['acc']:.1%} ({lo:.1%}-{hi:.1%}) F1 {t['macro_f1']:.3f} "
              f"dangerous {t['dangerous']}/{t['n_excluded']}  {w if name.startswith('dev') else ''}"
              f"{' w_elig=' + str(we) if we != 1.0 else ''}")
    for m in voters:
        d, t = score(gold_dev, votes_dev, {m: 1.0}), score(gold_t, votes_t, {m: 1.0})
        print(f"  voter {m:34s} dev acc {d['acc']:.1%} | TEST acc {t['acc']:.1%} dangerous {t['dangerous']}")
    frozen["results"] = rows
    out_path.write_text(json.dumps(frozen, indent=1))


if __name__ == "__main__":
    main()
