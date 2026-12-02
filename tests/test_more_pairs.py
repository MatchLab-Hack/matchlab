"""Offline tests for scripts/more_pairs.py: the pair filters, the label mix and the per-patient cap.

No network, no API calls. The end-to-end test builds a tiny fake data folder (qrels, splits, matchlab300,
a one-zip snapshot) and runs the script's main() on it.
"""
import collections
import contextlib
import io
import json
import random
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import more_pairs as mp  # noqa: E402

LABEL_TO_QREL = {"eligible": "2", "excluded": "1", "not_relevant": "0"}


def trial_xml(nct, criteria="Inclusion Criteria:\n - Adults\nExclusion Criteria:\n - Pregnancy"):
    return (f"<clinical_study><id_info><nct_id>{nct}</nct_id></id_info><brief_title>Trial {nct}</brief_title>"
            f"<condition>Asthma</condition><eligibility><criteria><textblock>{criteria}</textblock></criteria>"
            f"<gender>All</gender><minimum_age>18 Years</minimum_age></eligibility></clinical_study>").encode()


def write_jsonl(path, rows):
    with open(path, "w") as f:
        for r in rows:
            f.write(json.dumps(r) + "\n")


def fake_data(d: Path):
    """10 train patients (1-10), 2 dev patients (11-12); 2022 topics only in test/shared/matchlab300.

    Each 2021 patient has 30 judged trials per label; trial ids encode patient and label.
    """
    (d / "raw").mkdir()
    (d / "cache").mkdir()
    qrels, train, dev = [], [], []
    for t in range(1, 13):
        for lab, q in LABEL_TO_QREL.items():
            for i in range(30):
                nct = f"NCT{t:02d}{q}{i:05d}"
                qrels.append(f"{t} 0 {nct} {q}")
                row = {"year": "2021", "topic": str(t), "nct_id": nct, "gold": lab}
                if t <= 10 and i < 3:
                    train.append({"split": "train", **row})
                elif t > 10 and i < 3:
                    dev.append({"split": "dev", **row})
    # patient 1 eligible has only 2 more trials beyond the 3 already used, to exercise the per-patient cap
    qrels = [q for q in qrels if not (q.startswith("1 0 NCT012") and int(q.split()[2][-5:]) >= 5)]
    (d / "raw/qrels2021.txt").write_text("\n".join(qrels) + "\n")
    write_jsonl(d / "pairs_train.jsonl", train)
    write_jsonl(d / "pairs_dev.jsonl", dev)
    write_jsonl(d / "pairs_test.jsonl", [{"split": "test", "year": "2022", "topic": "1", "nct_id": "NCT02100010", "gold": "excluded"}])
    write_jsonl(d / "pairs_shared.jsonl", [{"split": "shared", "year": "2022", "topic": "2", "nct_id": "NCT03100011", "gold": "excluded"}])
    # matchlab300: 50 patients x 6 pairs; two of its trials are judged 2021 trials of train patients
    ml = []
    for p in range(1, 51):
        for i, lab in enumerate((2, 2, 1, 1, 0, 0)):
            nct = {(1, 2): "NCT04100012", (1, 4): "NCT05000013"}.get((p, i), f"NCT9{p:03d}{i:04d}")
            ml.append({"pair_id": f"{p}-{nct}", "patient_id": str(p), "patient_text": f"note {p}", "nct_id": nct,
                       "eligibility_criteria": "Inclusion Criteria:\n\n* Adults", "label": str(lab)})
    write_jsonl(d / "cache/trec2022_300.jsonl", ml)
    # trials.jsonl has a few; the rest come from the snapshot zip. One trial has no criteria, one is missing.
    write_jsonl(d / "trials.jsonl", [
        {"nct_id": "NCT01100003", "title": "T", "conditions": [], "summary": "", "sex": "All", "min_age": "N/A",
         "max_age": "N/A", "healthy_volunteers": "N/A", "inclusion": ["Adults"], "exclusion": []}])
    with zipfile.ZipFile(d / "raw/ClinicalTrials.part1.zip", "w") as zf:
        for q in qrels:
            nct = q.split()[2]
            if nct == "NCT02100003":
                continue  # not in the snapshot
            zf.writestr(f"x/{nct}.xml", trial_xml(nct, "" if nct == "NCT03100003" else
                                                     "Inclusion Criteria:\n - Adults\nExclusion Criteria:\n - Pregnancy"))
    topics = {"2021": {str(t): f"2021 note {t}" for t in range(1, 13)}, "2022": {str(t): f"note {t}" for t in range(1, 51)}}
    (d / "topics.json").write_text(json.dumps(topics))


class Filters(unittest.TestCase):
    def test_candidates_drop_dev_unknown_existing_and_banned(self):
        qrels = [("1", "A", "eligible"), ("1", "B", "excluded"), ("2", "C", "excluded"), ("3", "D", "excluded"),
                 ("1", "E", "not_relevant")]
        b, skipped = mp.candidates(qrels, {"1", "2"}, {"2"}, {("2021", "1", "B")}, {"E"})
        self.assertEqual(b, {("1", "eligible"): ["A"]})
        self.assertEqual(skipped, {"dev patient": 1, "not a train patient": 1,
                                   "already in pairs_train/pairs_dev": 1, "trial in matchlab300/test/shared": 1})

    def test_candidates_refuse_2022(self):
        with self.assertRaises(ValueError):
            mp.candidates([], {"1"}, set(), set(), set(), year="2022")

    def test_waterfill_caps_every_patient(self):
        q = mp.waterfill({"1": 2, "2": 50, "3": 50, "4": 50}, 41, random.Random(0))
        self.assertEqual(sum(q.values()), 41)
        self.assertEqual(q["1"], 2)
        self.assertLessEqual(max(q.values()) - min(v for k, v in q.items() if k != "1"), 1)
        self.assertEqual(mp.waterfill({"1": 2, "2": 3}, 99, random.Random(0)), {"1": 2, "2": 3})

    def test_select_skips_unusable_and_reports_unparsed(self):
        buckets = {("1", "excluded"): ["A", "B", "C"], ("1", "eligible"): ["D"], ("1", "not_relevant"): ["E"]}
        state = {"A": False, "B": True, "C": True, "D": None, "E": True}
        rows, wanted = mp.select(buckets, 4, state.get, 0)
        self.assertEqual(wanted, {"D"})
        self.assertEqual({r["nct_id"] for r in rows}, {"B", "C", "E"})


class EndToEnd(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = Path(cls.tmp.name)
        fake_data(d)
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["more_pairs.py", "--data-dir", str(d), "--n", "200"]), \
                contextlib.redirect_stdout(out):
            mp.main()
        cls.log = out.getvalue()
        cls.rows = mp.read_jsonl(d / "pairs_train2.jsonl")
        cls.extra = mp.read_jsonl(d / "trials_extra.jsonl")
        cls.d = d

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_schema_matches_pairs_train(self):
        train_keys = set(mp.read_jsonl(self.d / "pairs_train.jsonl")[0])
        for r in self.rows:
            self.assertEqual(set(r), train_keys)
            self.assertEqual((r["split"], r["year"]), ("train2", "2021"))

    def test_only_train_patients_never_dev_or_2022(self):
        topics = {r["topic"] for r in self.rows}
        self.assertTrue(topics <= {str(t) for t in range(1, 11)})
        self.assertFalse(topics & {"11", "12"})
        self.assertEqual({r["year"] for r in self.rows}, {"2021"})

    def test_no_banned_trials(self):
        banned = {r["nct_id"] for r in mp.read_jsonl(self.d / "cache/trec2022_300.jsonl")}
        banned |= {"NCT02100010", "NCT03100011"}
        self.assertFalse({r["nct_id"] for r in self.rows} & banned)

    def test_no_duplicates_and_nothing_already_used(self):
        keys = [(r["year"], r["topic"], r["nct_id"]) for r in self.rows]
        self.assertEqual(len(keys), len(set(keys)))
        used = {(r["year"], r["topic"], r["nct_id"]) for f in ("pairs_train.jsonl", "pairs_dev.jsonl")
                for r in mp.read_jsonl(self.d / f)}
        self.assertFalse(set(keys) & used)

    def test_mix_cap_and_trial_text(self):
        c = collections.Counter(r["gold"] for r in self.rows)
        self.assertEqual(c, {"excluded": 100, "eligible": 50, "not_relevant": 50})
        el = collections.Counter(r["topic"] for r in self.rows if r["gold"] == "eligible")
        self.assertEqual(el["1"], 2)  # patient 1 has only 2 eligible left; others share the rest evenly
        self.assertLessEqual(max(el.values()) - min(v for k, v in el.items() if k != "1"), 1)
        ids = {r["nct_id"] for r in self.rows}
        self.assertNotIn("NCT02100003", ids)  # missing from the snapshot
        self.assertNotIn("NCT03100003", ids)  # no criteria
        have = {t["nct_id"] for t in self.extra} | {"NCT01100003"}
        self.assertTrue(ids <= have)
        self.assertNotIn("NCT01100003", {t["nct_id"] for t in self.extra})  # already in trials.jsonl
        self.assertTrue(all(t["inclusion"] or t["exclusion"] for t in self.extra))

    def test_deterministic(self):
        out = io.StringIO()
        with mock.patch.object(sys, "argv", ["more_pairs.py", "--data-dir", str(self.d), "--n", "200"]), \
                contextlib.redirect_stdout(out):
            mp.main()
        self.assertEqual(mp.read_jsonl(self.d / "pairs_train2.jsonl"), self.rows)


class Exhausted(unittest.TestCase):
    def test_asking_for_more_than_exists_takes_every_clean_excluded_pair(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            fake_data(d)
            out = io.StringIO()
            with mock.patch.object(sys, "argv", ["more_pairs.py", "--data-dir", str(d), "--n", "600"]), \
                    contextlib.redirect_stdout(out):
                mp.main()
            rows = mp.read_jsonl(d / "pairs_train2.jsonl")
        # 10 patients x 27 unused excluded, minus 3 banned (test, shared, matchlab300), 1 missing, 1 without criteria
        self.assertEqual(sum(r["gold"] == "excluded" for r in rows), 265)
        self.assertIn("1 trials not found in the snapshot", out.getvalue())
        self.assertIn("1 parsed with 0 criteria", out.getvalue())
        keys = [(r["topic"], r["nct_id"]) for r in rows]
        self.assertEqual(len(keys), len(set(keys)))


if __name__ == "__main__":
    unittest.main()
