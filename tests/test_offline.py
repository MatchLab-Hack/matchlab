"""Offline checks: no network, no Token Factory calls, no credits.

  python -m unittest discover -s tests -v
  MATCHLAB300_PATH=/path/to/trec2022_300.jsonl python -m unittest discover -s tests -v   # also loads the real set
"""
import contextlib
import io
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import cancel_job  # noqa: E402
from trialmatch import testsets  # noqa: E402
from trialmatch.core import LABELS  # noqa: E402

TOPICS = json.loads((ROOT / "data/topics.json").read_text())


def fake_matchlab300(path, n_patients=50):
    """A file in the matchlab300 format, built from the public 2022 topics: 6 pairs per patient, 2 per label."""
    with open(path, "w") as f:
        for p in range(1, n_patients + 1):
            for i, label in enumerate((2, 2, 1, 1, 0, 0)):
                nct = f"NCT9{p:03d}{i:04d}"
                f.write(json.dumps({
                    "pair_id": f"{p}-{nct}", "patient_id": str(p), "patient_text": TOPICS["2022"][str(p)],
                    "nct_id": nct, "title": "A trial", "brief_summary": "Summary.", "conditions": "['Asthma']",
                    "overall_status": "COMPLETED",
                    "eligibility_criteria": "Inclusion Criteria:\n\n* Age 18 or older\n* Asthma\n\nExclusion Criteria:\n\n* Smoker",
                    "min_age": "18 Years", "max_age": "None", "sex": "ALL", "healthy_volunteers": "False",
                    "label": str(label), "label_name": {2: "eligible", 1: "excluded", 0: "not_relevant"}[label],
                }) + "\n")


class FakeJobs:
    def __init__(self, statuses):
        self.statuses, self.cancels = list(statuses), 0

    def retrieve(self, job_id):
        status = self.statuses.pop(0) if len(self.statuses) > 1 else self.statuses[0]
        return SimpleNamespace(id=job_id, status=status)

    def cancel(self, job_id):
        self.cancels += 1
        return SimpleNamespace(id=job_id, status="running")  # the API answers 200 without stopping the job


def fake_client(statuses):
    return SimpleNamespace(fine_tuning=SimpleNamespace(jobs=FakeJobs(statuses)))


class FakeClock:
    def __init__(self):
        self.t = 0.0

    def __call__(self):
        return self.t

    def sleep(self, s):
        self.t += s


class CancelJob(unittest.TestCase):
    def run_cancel(self, statuses):
        client, clock = fake_client(statuses), FakeClock()
        err = io.StringIO()
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(err):
            status = cancel_job.cancel_and_confirm(client, "ftjob-x", timeout=180, interval=15,
                                                   sleep=clock.sleep, clock=clock)
        return status, client.fine_tuning.jobs.cancels, err.getvalue(), clock.t

    def test_cancel_confirmed(self):
        status, cancels, err, _ = self.run_cancel(["running", "running", "cancelled"])
        self.assertEqual((status, cancels, err), ("cancelled", 1, ""))

    def test_cancel_ignored_warns_after_three_minutes(self):
        status, cancels, err, waited = self.run_cancel(["running"])
        self.assertEqual((status, cancels), ("running", 1))
        self.assertIn("STILL 'running'", err)
        self.assertIn("console", err)
        self.assertGreaterEqual(waited, 180)

    def test_terminal_job_is_not_cancelled_again(self):
        status, cancels, _, _ = self.run_cancel(["succeeded"])
        self.assertEqual((status, cancels), ("succeeded", 0))


class Matchlab300(unittest.TestCase):
    def test_loader_converts_rows(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "trec2022_300.jsonl"
            fake_matchlab300(path)
            pairs, trials, topics = testsets.load(path)
        self.assertEqual(len(pairs), 300)
        self.assertEqual({p["split"] for p in pairs}, {"matchlab300"})
        self.assertEqual(sorted(LABELS), sorted({p["gold"] for p in pairs}))
        t = trials[pairs[0]["nct_id"]]
        self.assertEqual((t["inclusion"], t["exclusion"]), (["Age 18 or older", "Asthma"], ["Smoker"]))
        self.assertEqual((t["sex"], t["max_age"], t["healthy_volunteers"], t["conditions"]), ("All", "N/A", "No", ["Asthma"]))
        self.assertEqual(topics["2022"]["7"], TOPICS["2022"]["7"])

    def test_loader_refuses_a_partial_set(self):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "part.jsonl"
            fake_matchlab300(path, n_patients=10)
            with self.assertRaises(SystemExit):
                testsets.load(path)

    @unittest.skipUnless(os.environ.get("MATCHLAB300_PATH") or testsets.CACHE.exists(), "real set not available offline")
    def test_real_set(self):
        pairs, trials, topics = testsets.load()
        self.assertEqual((len(pairs), len(topics["2022"])), (300, 50))
        self.assertTrue(all(t["inclusion"] or t["exclusion"] for t in trials.values()))


def run_rows(split, n_patients, per_label, right):
    rows = []
    for p in range(1, n_patients + 1):
        for gold in LABELS:
            for k in range(per_label):
                pred = gold if right(p, k) else "not_relevant"
                rows.append({"split": split, "year": "2022", "topic": str(p), "nct_id": f"NCT{p}{k}", "gold": gold,
                             "pred": pred, "valid": True, "latency": 1.0, "usage": {},
                             "output": {"label": pred, "criteria": []}})
    return rows


class Evaluate(unittest.TestCase):
    def test_prints_both_tables_headline_first(self):
        with tempfile.TemporaryDirectory() as d:
            a, b = Path(d) / "fake_matchlab300.jsonl", Path(d) / "fake_test.jsonl"
            a.write_text("".join(json.dumps(r) + "\n" for r in run_rows("matchlab300", 50, 2, lambda p, k: True)))
            b.write_text("".join(json.dumps(r) + "\n" for r in run_rows("test", 2, 1, lambda p, k: False)))
            out = subprocess.run([sys.executable, str(ROOT / "scripts/evaluate.py"), str(b), str(a)],
                                 capture_output=True, text=True, check=True).stdout
        head, second = out.index("HEADLINE - matchlab300"), out.index("Second table - test")
        self.assertLess(head, second)
        self.assertRegex(out[head:second], r"fake_matchlab300\s+300\s+100\.0%")
        self.assertIn("partial run(s)", out[second:])


class LeakCheck(unittest.TestCase):
    def leak_check(self, *extra):
        with tempfile.TemporaryDirectory() as d:
            path = Path(d) / "trec2022_300.jsonl"
            fake_matchlab300(path)
            return subprocess.run([sys.executable, str(ROOT / "scripts/leak_check.py"), "--testset-path", str(path), *extra],
                                  capture_output=True, text=True)

    def test_repo_training_data_is_clean(self):
        r = self.leak_check()
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)

    def test_catches_id_text_and_near_copy_leaks(self):
        note = TOPICS["2022"]["12"]
        edited = "Edited intake: " + note.replace(".", ";", 2)
        with tempfile.TemporaryDirectory() as d:
            bad = Path(d) / "bad_train.jsonl"
            bad.write_text("\n".join(json.dumps(r) for r in [
                {"year": "2022", "topic": "3", "nct_id": "NCT1", "gold": "eligible"},
                {"messages": [{"role": "system", "content": "s"},
                              {"role": "user", "content": f"PATIENT NOTE:\n{note.upper()}\n\nTRIAL NCT2: x"},
                              {"role": "assistant", "content": "{}"}]},
                {"patient_text": edited, "nct_id": "NCT3"},
                {"year": "2021", "topic": "5", "nct_id": "NCT4", "gold": "eligible"},
            ]) + "\n")
            r = self.leak_check(str(bad))
        self.assertEqual(r.returncode, 1, r.stdout)
        self.assertIn("3 overlapping", r.stdout)
        for why in ("patient id 2022/3", "text equals test patient 2022/12", "shingle overlap with test patient 2022/12"):
            self.assertIn(why, r.stdout)


if __name__ == "__main__":
    unittest.main()


class ParseRepairTest(__import__("unittest").TestCase):
    def test_safe_repairs_only(self):
        from trialmatch.core import parse_output
        full = '{"relevant": true, "criteria": [{"id": "I1", "v": "met", "why": "x"}], "label": "eligible"}'
        self.assertEqual(parse_output(full)["label"], "eligible")
        self.assertEqual(parse_output(full + " trailing {note}")["label"], "eligible")   # trailing text with braces
        self.assertEqual(parse_output(full[:-1])["label"], "eligible")                     # only the final brace missing
        self.assertIsNone(parse_output('{"relevant": true, "criteria": [{"id": "I1", "v": "met"'))  # truncated: no invention
        self.assertIsNone(parse_output('{"relevant": true, "label": "elig'))
        self.assertIsNone(parse_output(""))
