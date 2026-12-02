"""Select ~3,000 MORE judged TREC 2021 pairs for teacher generation: data/pairs_train2.jsonl (split "train2").

  python scripts/more_pairs.py                                   # writes into this checkout's data/
  python scripts/more_pairs.py --data-dir /path/to/main/data     # raw TREC + snapshot live there

Only pair selection happens here: (patient, trial, physician label) straight from the TREC 2021 qrels
(2 = eligible, 1 = excluded, 0 = not_relevant, trialmatch.core.QREL_TO_LABEL). No text is written or edited.

Filters, in order:
  1. patient must be one of the 68 train patients ((year, topic) in pairs_train.jsonl); never a dev patient,
     never a 2022 topic (only the 2021 qrels are read at all);
  2. the (year, topic, nct_id) pair must not already be in pairs_train.jsonl or pairs_dev.jsonl;
  3. the trial must not appear in matchlab300 (data/cache/trec2022_300.jsonl), pairs_test.jsonl or pairs_shared.jsonl;
  4. the trial must have parsed text with at least one criterion (data/trials.jsonl, else parsed from the
     2021-04-27 ClinicalTrials.gov snapshot with the same parse_trial_xml as build_data.py and written to
     data/trials_extra.jsonl, same schema).

Label mix targets 50% excluded / 25% eligible / 25% not_relevant. Each label's quota is spread over patients by
water-filling: every patient gets the same cap, patients with fewer candidates give all they have, so no patient
dominates. Fixed seed, so a re-run gives the same file.
"""
import argparse
import collections
import json
import random
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch import testsets  # noqa: E402
from trialmatch.core import QREL_TO_LABEL, TEACHER_SYSTEM, parse_trial_xml, user_message  # noqa: E402

YEAR = "2021"
SPLIT = "train2"
MIX = {"excluded": 0.50, "eligible": 0.25, "not_relevant": 0.25}
SEED = 2021
CHARS_PER_TOKEN = 3.6
COST_PER_PAIR = 0.0037  # measured: blind teacher, DeepSeek-V4.1-Flash-1017 base, ~3,000 output tokens/call


def read_jsonl(path):
    with open(path) as f:
        return [json.loads(line) for line in f if line.strip()]


def load_qrels(path):
    """[(topic, nct_id, label)] from a TREC qrels file."""
    out = []
    with open(path) as f:
        for line in f:
            r = line.split()
            if len(r) == 4:
                out.append((r[0], r[2], QREL_TO_LABEL[r[3]]))
    return out


def has_criteria(trial):
    return bool(trial and trial.get("nct_id") and (trial.get("inclusion") or trial.get("exclusion")))


def candidates(qrels, train_topics, dev_topics, existing, banned_ncts, year=YEAR):
    """Hard filters 1-3. Returns ({(topic, label): [nct, ...] sorted}, Counter of skip reasons)."""
    if year != YEAR:
        raise ValueError(f"only {YEAR} qrels may be used for training pairs, got {year}")
    train_topics = set(train_topics) - set(dev_topics)
    buckets, skipped = collections.defaultdict(set), collections.Counter()
    for topic, nct, label in qrels:
        if topic in dev_topics:
            skipped["dev patient"] += 1
        elif topic not in train_topics:
            skipped["not a train patient"] += 1
        elif (year, topic, nct) in existing:
            skipped["already in pairs_train/pairs_dev"] += 1
        elif nct in banned_ncts:
            skipped["trial in matchlab300/test/shared"] += 1
        else:
            buckets[(topic, label)].add(nct)
    return {k: sorted(v) for k, v in buckets.items()}, skipped


def waterfill(avail, target, rng):
    """{patient: n available} -> {patient: quota}, sum == min(target, total), every quota <= a shared cap."""
    total = sum(avail.values())
    if target >= total:
        return dict(avail)
    cap = 0
    while sum(min(n, cap) for n in avail.values()) < target:
        cap += 1
    quota = {p: min(n, cap) for p, n in avail.items()}
    at_cap = sorted(p for p, n in avail.items() if n >= cap)
    rng.shuffle(at_cap)
    for p in at_cap[: sum(quota.values()) - target]:
        quota[p] -= 1
    return quota


def select(buckets, n_total, usable, seed, mix=MIX):
    """Pick pairs from shuffled buckets. usable(nct) -> True/False, or None if the trial is not parsed yet.

    Returns (rows, wanted): wanted is the set of unparsed trials needed before the selection is final
    (empty when done). Unusable trials are dropped from availability before quotas are set.
    """
    rows, wanted = [], set()
    for label, share in mix.items():
        lists = {t: buckets.get((t, label), []) for t, lab in buckets if lab == label}
        avail = {t: sum(1 for n in v if usable(n) is not False) for t, v in lists.items()}
        quota = waterfill(avail, round(n_total * share), random.Random(f"{seed}-{label}"))
        for t in sorted(quota, key=int):
            got = 0
            for n in lists[t]:
                if got >= quota[t]:
                    break
                u = usable(n)
                if u is None:
                    wanted.add(n)
                    got += 1  # optimistic: counts toward the quota until parsed
                elif u:
                    rows.append({"split": SPLIT, "year": YEAR, "topic": t, "nct_id": n, "gold": label})
                    got += 1
    return rows, wanted


def shuffled(buckets, seed):
    rng = random.Random(seed)
    out = {}
    for k in sorted(buckets, key=lambda k: (int(k[0]), k[1])):
        v = list(buckets[k])
        rng.shuffle(v)
        out[k] = v
    return out


def parse_from_snapshot(raw_dir, ncts):
    """Parse the given trials from data/raw/ClinicalTrials.part*.zip (one file read at a time)."""
    todo, got, bad = set(ncts), {}, 0
    zips = sorted(Path(raw_dir).glob("ClinicalTrials.part*.zip"))
    if not zips:
        raise SystemExit(f"no ClinicalTrials.part*.zip in {raw_dir}")
    for z in zips:
        if not todo:
            break
        with zipfile.ZipFile(z) as zf:
            for name in zf.namelist():
                nct = Path(name).stem
                if nct in todo:
                    try:
                        t = parse_trial_xml(zf.read(name))
                        got[nct] = t
                    except Exception:
                        bad += 1
                    todo.discard(nct)
        print(f"  {z.name}: still to find {len(todo)}", flush=True)
    return got, todo, bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data-dir", default=str(ROOT / "data"), help="folder with raw/, trials.jsonl, pairs_*.jsonl")
    ap.add_argument("--n", type=int, default=3000, help="pairs to select")
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--testset-path", help="matchlab300 file (default: <data-dir>/cache/trec2022_300.jsonl)")
    a = ap.parse_args()
    data = Path(a.data_dir)
    out_pairs, out_extra = data / f"pairs_{SPLIT}.jsonl", data / "trials_extra.jsonl"

    train = read_jsonl(data / "pairs_train.jsonl")
    dev = read_jsonl(data / "pairs_dev.jsonl")
    train_topics = {r["topic"] for r in train if str(r["year"]) == YEAR}
    dev_topics = {r["topic"] for r in dev}
    assert not train_topics & dev_topics, "train and dev patients overlap"
    existing = {(str(r["year"]), r["topic"], r["nct_id"]) for r in train + dev}

    ml_path = a.testset_path or (data / "cache/trec2022_300.jsonl")
    ml = testsets.read_rows(ml_path if Path(ml_path).exists() else None)
    banned = {r["nct_id"] for r in ml}
    for name in ("pairs_test.jsonl", "pairs_shared.jsonl"):
        if (data / name).exists():
            banned |= {r["nct_id"] for r in read_jsonl(data / name)}

    qrels = load_qrels(data / f"raw/qrels{YEAR}.txt")
    buckets, skipped = candidates(qrels, train_topics, dev_topics, existing, banned)
    buckets = shuffled(buckets, a.seed)

    trials = {}
    with open(data / "trials.jsonl") as f:
        for line in f:
            t = json.loads(line)
            trials[t["nct_id"]] = t
    known_main = set(trials)
    missing_in_snapshot = set()

    def usable(n):
        if n in missing_in_snapshot:
            return False
        if n not in trials:
            return None
        return has_criteria(trials[n])

    parse_errors = 0
    for rnd in range(6):
        rows, wanted = select(buckets, a.n, usable, a.seed)
        if not wanted:
            break
        print(f"round {rnd + 1}: parsing {len(wanted)} trials from the snapshot", flush=True)
        got, gone, bad = parse_from_snapshot(data / "raw", wanted)
        parse_errors += bad
        trials.update(got)
        missing_in_snapshot |= gone
    else:
        raise SystemExit("selection did not settle after 6 parse rounds")

    # skip counts for trials that failed filter 4, among the candidates the selection looked at
    looked = {n for v in buckets.values() for n in v if n in trials or n in missing_in_snapshot}
    no_crit = sum(1 for n in looked if n in trials and not has_criteria(trials[n]))
    print(f"trial text: {len(missing_in_snapshot)} trials not found in the snapshot (incl. {parse_errors} parse"
          f" errors), {no_crit} parsed with 0 criteria -> skipped")

    keys = [(r["year"], r["topic"], r["nct_id"]) for r in rows]
    assert len(set(keys)) == len(keys), "duplicate pair"
    assert not set(keys) & existing
    assert not {r["topic"] for r in rows} & dev_topics
    assert not {r["nct_id"] for r in rows} & banned

    with open(out_pairs, "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")
    extra = sorted({r["nct_id"] for r in rows} - known_main)
    if extra:
        with open(out_extra, "w") as f:
            for n in extra:
                f.write(json.dumps(trials[n]) + "\n")

    lab = collections.Counter(r["gold"] for r in rows)
    per_pat = collections.Counter(r["topic"] for r in rows)
    print(f"\nwrote {out_pairs}: {len(rows)} pairs | " + ", ".join(f"{k} {lab[k]} ({lab[k] / len(rows):.0%})" for k in MIX))
    print(f"patients: {len(per_pat)} of {len(train_topics)} train patients | pairs per patient min {min(per_pat.values())}"
          f" max {max(per_pat.values())} | unique trials {len({r['nct_id'] for r in rows})}")
    for k in MIX:
        pp = collections.Counter(r["topic"] for r in rows if r["gold"] == k)
        print(f"  {k:13s} per patient: min {min(pp.values()) if pp else 0} max {max(pp.values()) if pp else 0}")
    print("qrels skipped: " + ", ".join(f"{k} {v}" for k, v in sorted(skipped.items())))
    print(f"trials from data/trials.jsonl: {len({r['nct_id'] for r in rows}) - len(extra)} | "
          f"parsed from snapshot -> {out_extra.name}: {len(extra)}")

    # teacher cost estimate (no API call)
    topics = json.loads((data / "topics.json").read_text())
    chars = [len(TEACHER_SYSTEM) + len(user_message(topics[YEAR][r["topic"]], trials[r["nct_id"]])) for r in rows]
    tok = sum(chars) / len(chars) / CHARS_PER_TOKEN
    print(f"teacher prompt ~{tok:.0f} tokens/pair (chars/{CHARS_PER_TOKEN}), ~{tok * len(rows) / 1e6:.1f}M input tokens"
          f" | at the measured ${COST_PER_PAIR}/pair: ~${COST_PER_PAIR * len(rows):.2f} before --retry-misses")


if __name__ == "__main__":
    main()
