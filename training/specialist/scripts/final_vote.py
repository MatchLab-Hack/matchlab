"""The final combined vote, using only rules declared in docs/JOURNEY.md section 7 before the test set was scored.

1. Specialist: the wave (qwen32_w2_lp / qwen32_w1_lp, scored with --logprobs) with the higher DEV label accuracy.
2. Voters: every open candidate whose DEV label accuracy is >= 65% and whose dev AND matchlab300 runs are complete
   (a voter that has not finished both is dropped by rule and listed as such).
3. scripts/ensemble.py with those members: pre-registered equal vote + dev-tuned eligible weight (primary), and the
   safety-constrained dev-selected subset (secondary). Output: docs/ensemble.json.

  python scripts/final_vote.py
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
import ensemble as E  # noqa: E402

SPECS = ["qwen32_w2_lp", "qwen32_w1_lp"]
CANDIDATES = ["deepseek_sc", "deepseek_think", "teacherblind", "vl_plain", "ultra", "qwen30b", "super120", "nano"]
N = {"dev": 164, "matchlab300": 300}
MIN_DEV_ACC = 0.65


def complete(tag):
    for t in E.GROUPS.get(tag, [tag]):
        for split, n in N.items():
            p = ROOT / f"data/runs/{t}_{split}.jsonl"
            if not p.exists() or sum(1 for line in open(p) if line.strip()) < n:
                return False
    return True


def dev_acc(tag, gold_dev):
    return E.score(gold_dev, {tag: E.voter(tag, "dev")}, {tag: 1.0})["acc"]


def main():
    specs = [s for s in SPECS if complete(s)]
    if not specs:
        sys.exit("no specialist run is complete on both dev and matchlab300")
    gold_dev = E.gold_of("dev", specs[0])
    spec = max(specs, key=lambda s: dev_acc(s, gold_dev))
    chosen, dropped, low = [], [], []
    for c in CANDIDATES:
        if not complete(c):
            dropped.append(c)
            continue
        acc = dev_acc(c, gold_dev)
        (chosen if acc >= MIN_DEV_ACC else low).append((c, round(acc, 3)))
    print("specialist:", spec, {s: round(dev_acc(s, gold_dev), 3) for s in specs})
    print("voters in (dev acc >= 65%):", chosen)
    print("voters out (dev acc < 65%):", low)
    print("dropped (not finished on both splits):", dropped)
    meta = {"specialist": spec, "voters_in": chosen, "voters_out_dev_acc": low, "dropped_unfinished": dropped}
    (ROOT / "docs/final_vote_members.json").write_text(json.dumps(meta, indent=1))
    subprocess.run([sys.executable, str(ROOT / "scripts/ensemble.py"), "--spec", spec,
                    "--voters", ",".join(c for c, _ in chosen), "--out", "docs/ensemble.json"], check=True)


if __name__ == "__main__":
    main()
