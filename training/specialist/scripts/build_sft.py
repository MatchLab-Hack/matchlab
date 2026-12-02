"""Turn filtered teacher outputs into Token Factory chat-format SFT files.

Keeps only teacher answers that are valid, internally consistent AND agree with the physicians.
The student is trained on the short STUDENT_SYSTEM prompt (not the long teacher prompt),
so inference stays cheap; the target is the compact JSON with short reasons.

Several run files can be merged (comma-separated globs): the parallel teacher workers and the hinted retry pass.
Per pair the first unhinted answer that agrees with the physicians wins; a hinted answer is used only when no
unhinted one agrees. The longest --drop-longest share of examples is removed before balancing.

  python scripts/build_sft.py --train-run "data/runs/teacher*_train*.jsonl,data/runs/hinted_train.jsonl" \
      --val-run "data/runs/teacher_dev.jsonl,data/runs/hinted_dev.jsonl"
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

MAX_TOKENS = 7600  # default for an 8192 context; --max-tokens 15800 for 16384 (headroom for the chat template)


def approx_tokens(s):
    return len(s) // 3.6


def read_runs(pattern):
    files = [f for pat in pattern.split(",") for f in sorted(ROOT.glob(pat.strip()))]
    if not files:
        sys.exit(f"no run files match {pattern}")
    rows = [json.loads(l) for f in files for l in open(f)]
    return files, rows


def build(pattern, topics, trials, balance, drop_longest, max_tokens=MAX_TOKENS, label_caps=None):
    files, rows = read_runs(pattern)
    best = {}
    for r in rows:  # unhinted agreement beats hinted agreement; first one wins otherwise
        if not (r.get("valid") and r.get("match")):
            continue
        k = (r["year"], r["topic"], r["nct_id"])
        if k not in best or (best[k].get("hinted") and not r.get("hinted")):
            best[k] = r
    kept = list(best.values())
    pairs_seen = {(r["year"], r["topic"], r["nct_id"]) for r in rows}
    out, dropped_long = [], 0
    for r in kept:
        user = user_message(r.get("note") or topics[r["year"]][r["topic"]], trials[r["nct_id"]])  # "note": one-fact edits
        target = compact(r["output"])
        if approx_tokens(STUDENT_SYSTEM + user + target) > max_tokens:
            dropped_long += 1
            continue
        out.append((r["gold"], bool(r.get("hinted")), {"messages": [
            {"role": "system", "content": STUDENT_SYSTEM},
            {"role": "user", "content": user},
            {"role": "assistant", "content": target}]}))
    dropped_top = 0
    if drop_longest and out:
        size = lambda t: approx_tokens("".join(m["content"] for m in t[2]["messages"]))
        out.sort(key=size)
        dropped_top = int(len(out) * drop_longest)
        out = out[: len(out) - dropped_top]
    by = collections.defaultdict(list)
    for g, hinted, ex in out:
        by[g].append((hinted, ex))
    if balance and label_caps:  # explicit per-label caps (wave 2: excluded-weighted)
        for g in by:
            random.Random(1).shuffle(by[g])
            by[g] = by[g][:label_caps.get(g, len(by[g]))]
    elif balance:  # cap each label at 1.3x the smallest so no label dominates
        cap = int(min(len(v) for v in by.values()) * 1.3)
        for g in by:
            random.Random(1).shuffle(by[g])
            by[g] = by[g][:cap]
    final = [ex for v in by.values() for _, ex in v]
    random.Random(2).shuffle(final)
    stats = {"files": len(files), "pairs_seen": len(pairs_seen), "kept_agree": len(kept),
             "hinted_kept": sum(bool(r.get("hinted")) for r in kept), "too_long": dropped_long,
             f"dropped_longest_{drop_longest:.0%}": dropped_top, "final": len(final),
             "by_label": {g: len(v) for g, v in by.items()},
             "hinted_by_label": {g: sum(h for h, _ in v) for g, v in by.items()}}
    return final, stats


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--train-run", default="data/runs/teacher_train.jsonl")
    ap.add_argument("--val-run", default="data/runs/teacher_dev.jsonl")
    ap.add_argument("--drop-longest", type=float, default=0.05, help="share of longest examples to drop (0.05 = 5%%)")
    ap.add_argument("--max-tokens", type=int, default=MAX_TOKENS, help="drop examples longer than this (approx tokens)")
    ap.add_argument("--label-caps", default="", help="e.g. excluded=1800,eligible=1100,not_relevant=1100 (train only)")
    ap.add_argument("--edits-run", default="", help="one-fact edit run file(s) (make_edits.py), train split only")
    ap.add_argument("--edit-share", type=float, default=0.2, help="max share of edits in the final train set")
    a = ap.parse_args()
    topics = json.loads((ROOT / "data/topics.json").read_text())
    trials = {}
    for name in ("trials.jsonl", "trials_extra.jsonl"):
        if (ROOT / "data" / name).exists():
            for l in open(ROOT / "data" / name):
                t = json.loads(l)
                trials[t["nct_id"]] = t
    (ROOT / "data/sft").mkdir(exist_ok=True)
    for name, path, bal in (("train", a.train_run, True), ("val", a.val_run, False)):
        caps = {k: int(v) for k, v in (x.split("=") for x in a.label_caps.split(",") if x)} if name == "train" else None
        rows, stats = build(path, topics, trials, bal, a.drop_longest, a.max_tokens, caps)
        if name == "train" and a.edits_run:  # added after label balancing, capped at --edit-share of the final set
            edits, est = build(a.edits_run, topics, trials, False, 0, a.max_tokens)
            cap = int(len(rows) * a.edit_share / (1 - a.edit_share))
            random.Random(3).shuffle(edits)
            rows = rows + edits[:cap]
            random.Random(4).shuffle(rows)
            stats["edits_added"] = min(cap, len(edits))
            stats["edits_available"] = est["final"]
        with open(ROOT / f"data/sft/{name}.jsonl", "w") as f:
            for ex in rows:
                f.write(json.dumps(ex, ensure_ascii=False) + "\n")
        toks = sorted(approx_tokens("".join(m["content"] for m in ex["messages"])) for ex in rows)
        print(name, stats, "| approx tokens: median", toks[len(toks) // 2] if toks else 0,
              "p95", toks[int(len(toks) * .95)] if toks else 0, "| total ~", int(sum(toks)))


if __name__ == "__main__":
    main()
