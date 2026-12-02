"""Shared test set with the MatchLab team: their 300 TREC 2022 pairs (50 patients x 2 per label),
but with trial text from the 2021 ClinicalTrials.gov snapshot the physicians judged, not 2026 live records.

  python scripts/import_shared_test.py --pairs data/raw/matchlab_pairs2022.jsonl
Writes data/pairs_shared.jsonl and appends any missing trials to data/trials.jsonl.
"""
import argparse
import collections
import json
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch.core import QREL_TO_LABEL, parse_trial_xml  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--pairs", default="data/raw/matchlab_pairs2022.jsonl")
    a = ap.parse_args()
    src = [json.loads(l) for l in open(ROOT / a.pairs)]
    rows = [{"split": "shared", "year": "2022", "topic": str(r["patient_id"]), "nct_id": r["nct_id"],
             "gold": QREL_TO_LABEL[str(r["label"])]} for r in src]
    have = {json.loads(l)["nct_id"] for l in open(ROOT / "data/trials.jsonl")}
    todo = {r["nct_id"] for r in rows} - have
    with open(ROOT / "data/trials.jsonl", "a") as f:
        for z in sorted((ROOT / "data/raw").glob("ClinicalTrials.part*.zip")):
            with zipfile.ZipFile(z) as zf:
                for name in zf.namelist():
                    if Path(name).stem in todo:
                        f.write(json.dumps(parse_trial_xml(zf.read(name))) + "\n")
                        todo.discard(Path(name).stem)
    kept = [r for r in rows if r["nct_id"] not in todo]
    with open(ROOT / "data/pairs_shared.jsonl", "w") as f:
        for r in kept:
            f.write(json.dumps(r) + "\n")
    print(f"shared test: {len(kept)}/{len(rows)} pairs, {len({r['topic'] for r in kept})} patients,",
          dict(collections.Counter(r["gold"] for r in kept)), "| not in 2021 snapshot:", len(todo))


if __name__ == "__main__":
    main()
