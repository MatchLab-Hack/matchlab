"""Build trials.jsonl, topics.json and the pair splits from the raw TREC files.

Splits are by patient (topic), never by pair:
  train : 2021 topics minus 7 dev topics, balanced per label, capped per topic
  dev   : 7 held-out 2021 topics (teacher pilot + SFT validation)
  test  : 2022 topics (unseen patients), 15 topics x 30 judged trials (10 per label)
"""
import collections
import json
import random
import re
import sys
import zipfile
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from trialmatch.core import QREL_TO_LABEL, parse_trial_xml  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
RAW, OUT = ROOT / "data/raw", ROOT / "data"
rng = random.Random(7)

PER_TOPIC_PER_LABEL = 18   # ~68 topics x 18 ~= 1,200 per label
DEV_TOPICS, DEV_PER_LABEL = 7, 50
TEST_TOPICS, TEST_PER_LABEL_PER_TOPIC = 15, 10


def load_qrels(year):
    rows = [l.split() for l in open(RAW / f"qrels{year}.txt")]
    return [(r[0], r[2], QREL_TO_LABEL[r[3]]) for r in rows]


def load_topics(year):
    t = (RAW / f"topics{year}.xml").read_text()
    return {n: " ".join(x.split()) for n, x in re.findall(r'<topic number="(\d+)">(.*?)</topic>', t, re.S)}


def build_trials(needed):
    out_path = OUT / "trials.jsonl"
    have = set()
    if out_path.exists():
        have = {json.loads(l)["nct_id"] for l in open(out_path)}
    todo = needed - have
    print(f"trials needed {len(needed)}, cached {len(have)}, to parse {len(todo)}")
    bad = 0
    with open(out_path, "a") as f:
        for z in sorted(RAW.glob("ClinicalTrials.part*.zip")):
            with zipfile.ZipFile(z) as zf:
                for name in zf.namelist():
                    nct = Path(name).stem
                    if nct in todo:
                        try:
                            f.write(json.dumps(parse_trial_xml(zf.read(name))) + "\n")
                            todo.discard(nct)
                        except Exception:
                            bad += 1
            print(f"  {z.name}: remaining {len(todo)}")
    print(f"missing {len(todo)}, parse errors {bad}")


def by_topic_label(qrels):
    d = collections.defaultdict(lambda: collections.defaultdict(list))
    for t, n, lab in qrels:
        d[t][lab].append(n)
    return d


def main():
    q21, q22 = load_qrels(2021), load_qrels(2022)
    topics = {"2021": load_topics(2021), "2022": load_topics(2022)}
    (OUT / "topics.json").write_text(json.dumps(topics, indent=1))

    g21, g22 = by_topic_label(q21), by_topic_label(q22)
    t21 = sorted(g21, key=int)
    rng.shuffle(t21)
    dev_t, train_t = t21[:DEV_TOPICS], t21[DEV_TOPICS:]

    def sample(groups, tids, k, year, split):
        rows = []
        for t in tids:
            for lab in ("eligible", "excluded", "not_relevant"):
                ids = sorted(groups[t][lab])
                rng.shuffle(ids)
                rows += [{"split": split, "year": year, "topic": t, "nct_id": n, "gold": lab} for n in ids[:k]]
        return rows

    train = sample(g21, train_t, PER_TOPIC_PER_LABEL, "2021", "train")
    dev = sample(g21, dev_t, -(-DEV_PER_LABEL // DEV_TOPICS), "2021", "dev")
    ok22 = [t for t in sorted(g22, key=int) if all(len(g22[t][l]) >= TEST_PER_LABEL_PER_TOPIC for l in g22[t])]
    rng.shuffle(ok22)
    test = sample(g22, ok22[:TEST_TOPICS], TEST_PER_LABEL_PER_TOPIC, "2022", "test")

    for name, rows in (("train", train), ("dev", dev), ("test", test)):
        with open(OUT / f"pairs_{name}.jsonl", "w") as f:
            for r in rows:
                f.write(json.dumps(r) + "\n")
        c = collections.Counter(r["gold"] for r in rows)
        print(f"{name}: {len(rows)} pairs, {len({r['topic'] for r in rows})} patients, {dict(c)}")

    needed = {r["nct_id"] for r in train + dev + test}
    build_trials(needed)


if __name__ == "__main__":
    main()
