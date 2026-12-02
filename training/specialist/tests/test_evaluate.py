"""Offline checks for scripts/evaluate.py and scripts/results_table.py: tiny synthetic runs, no network, no credits.

  python -m unittest discover -s tests -v
"""
import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import evaluate as ev  # noqa: E402
from scripts import results_table as rt  # noqa: E402
from trialmatch.core import LABELS  # noqa: E402


def row(gold, pred, topic="1", **kw):
    return {"split": "matchlab300", "topic": topic, "nct_id": f"NCT{topic}", "gold": gold, "pred": pred,
            "valid": pred is not None, "latency": 1.0, "usage": {}, "output": {"label": pred, "criteria": []}, **kw}


def mixed_run(n_patients=20):
    """6 pairs per patient (2 per label); patient p gets (p % 4) mistakes, so accuracy is strictly between 0 and 1."""
    rows = []
    for p in range(n_patients):
        for i, gold in enumerate(("eligible", "eligible", "excluded", "excluded", "not_relevant", "not_relevant")):
            wrong = i < p % 4
            pred = {"eligible": "not_relevant", "excluded": "eligible", "not_relevant": "excluded"}[gold] if wrong else gold
            rows.append(row(gold, pred, topic=str(p)))
    return rows


class Point(unittest.TestCase):
    def test_macro_f1_matches_hand_count(self):
        rows = [row("eligible", "eligible"), row("eligible", "excluded"), row("excluded", "excluded"),
                row("not_relevant", "not_relevant"), row("not_relevant", "eligible")]
        # eligible: tp1 fp1 fn1 -> 0.5; excluded: tp1 fp1 fn0 -> 2/3; not_relevant: tp1 fp0 fn1 -> 2/3
        self.assertAlmostEqual(ev.macro_f1(rows), (0.5 + 2 / 3 + 2 / 3) / 3)
        self.assertAlmostEqual(ev.point(rows)["accuracy"], 3 / 5)

    def test_invalid_rows_count_as_wrong(self):
        rows = [row("eligible", "eligible"), row("excluded", None), row("not_relevant", "garbage")]
        m = ev.metrics(rows)
        self.assertAlmostEqual(m["accuracy"], 1 / 3)
        self.assertEqual(m["no_prediction"], 2)
        # None never matches gold, so it is a miss for its gold class only (no false positive anywhere)
        self.assertAlmostEqual(m["macro_f1"], (1.0 + 0 + 0) / 3)
        self.assertAlmostEqual(m["valid_rate"], 2 / 3)  # 'garbage' came back valid=True in this fixture

    def test_strict_accuracy_needs_valid_json(self):
        rows = [row("eligible", "eligible"), {**row("excluded", "excluded"), "valid": False}]
        m = ev.metrics(rows)
        self.assertEqual((m["accuracy"], m["strict_accuracy"]), (1.0, 0.5))


class Bootstrap(unittest.TestCase):
    def test_ci_brackets_point_estimate(self):
        rows = mixed_run()
        m = ev.metrics(rows)
        for key in ("accuracy", "macro_f1"):
            for flavour in ("pairs", "patients"):
                lo, hi = m[f"{key}_ci95_{flavour}"]
                self.assertLess(lo, m[key], f"{key}/{flavour}")
                self.assertGreater(hi, m[key], f"{key}/{flavour}")
                self.assertTrue(0 <= lo and hi <= 1)

    def test_patient_ci_is_wider_when_mistakes_cluster_by_patient(self):
        rows = mixed_run(30)
        pairs, patients = ev.bootstrap(rows)["accuracy"], ev.bootstrap(rows, by_patient=True)["accuracy"]
        self.assertGreater(patients[1] - patients[0], pairs[1] - pairs[0])

    def test_seeded(self):
        rows = mixed_run()
        self.assertEqual(ev.bootstrap(rows, by_patient=True), ev.bootstrap(rows, by_patient=True))

    def test_perfect_run_has_degenerate_ci(self):
        rows = [row(g, g, topic=str(i)) for i in range(5) for g in LABELS]
        self.assertEqual(ev.bootstrap(rows)["accuracy"], (1.0, 1.0))


class Dangerous(unittest.TestCase):
    def test_share_of_gold_excluded_predicted_eligible(self):
        rows = ([row("excluded", "eligible")] * 3 + [row("excluded", "excluded")] * 5 + [row("excluded", None)] * 2
                + [row("not_relevant", "eligible")] * 4 + [row("eligible", "eligible")] * 4)
        self.assertEqual(ev.dangerous(rows), (0.3, 3, 10))
        m = ev.metrics(rows)
        self.assertEqual((m["dangerous_rate"], m["dangerous_count"], m["gold_excluded"]), (0.3, 3, 10))
        self.assertAlmostEqual(ev.point(rows)["dangerous"], 0.3)

    def test_no_gold_excluded(self):
        self.assertEqual(ev.dangerous([row("eligible", "eligible")]), (0.0, 0, 0))


class Coverage(unittest.TestCase):
    def test_none_without_confidence(self):
        self.assertIsNone(ev.coverage_curve([row("eligible", "eligible"), row("excluded", "eligible")]))
        partly = [row("eligible", "eligible", confidence=0.9), row("excluded", "eligible")]
        self.assertIsNone(ev.coverage_curve(partly))

    def test_monotone_when_confidence_tracks_correctness(self):
        rows = []
        for i in range(100):  # confidence falls with i, and later rows are wrong more often
            c = 1 - i / 100
            wrong = i % 10 < i // 10  # 0 wrong in the first 10, 1 in the next 10, ... 9 in the last 10
            rows.append(row("eligible", "excluded" if wrong else "eligible", confidence=c))
        curve = ev.coverage_curve(rows)
        accs = [curve[k] for k in (0.7, 0.8, 0.9, 1.0)]
        self.assertEqual(accs, sorted(accs, reverse=True))
        self.assertGreater(curve[0.7], curve[1.0])
        self.assertAlmostEqual(curve[1.0], ev.point(rows)["accuracy"])

    def test_invalid_rows_go_to_the_nurse_first(self):
        rows = [row("eligible", "eligible", confidence=0.2) for _ in range(9)] + [row("eligible", None)]
        curve = ev.coverage_curve(rows)
        self.assertEqual((curve[0.9], curve[1.0]), (1.0, 0.9))


class Tables(unittest.TestCase):
    def write_run(self, d, tag, rows, model):
        (Path(d) / f"{tag}_matchlab300.jsonl").write_text("".join(json.dumps(r) + "\n" for r in rows))
        meta = Path(d) / "models.json"
        mm = json.loads(meta.read_text()) if meta.exists() else {}
        meta.write_text(json.dumps({**mm, tag: model}))

    def test_cli_prints_ci_and_dangerous_columns(self):
        with tempfile.TemporaryDirectory() as d:
            self.write_run(d, "fake", mixed_run(), "nvidia/Nemotron-3_5-Lightning")
            out = subprocess.run([sys.executable, str(ROOT / "scripts/evaluate.py"), str(Path(d) / "fake_matchlab300.jsonl")],
                                 capture_output=True, text=True, check=True).stdout
        self.assertIn("95% CI", out)
        self.assertIn("X->E", out)
        self.assertIn("n/a", out)  # no confidence in the fixture

    def test_results_table_marks_missing_runs_pending(self):
        with tempfile.TemporaryDirectory() as d, tempfile.TemporaryDirectory() as out:
            self.write_run(d, "lightning", mixed_run(50), "nvidia/Nemotron-3_5-Lightning")
            res = rt.build(Path(d))
            rt.write(res, Path(out))
            md = (Path(out) / "RESULTS.md").read_text()
            js = json.loads((Path(out) / "results.json").read_text())
        names = {r["name"]: r for r in js["rows"]}
        self.assertEqual(names["Nemotron 3.5 Lightning"]["status"], "done")
        self.assertEqual(names["Nemotron 3.5 Lightning"]["n"], 300)
        pending = [r for r in js["rows"] if r["status"] == "pending"]
        self.assertTrue(any("LoRA" in r["name"] for r in pending))
        self.assertTrue(any("untrained" in r["name"] for r in pending))  # base row planned before its run
        self.assertIn("pending", md)
        self.assertIn("generated_at", js)


if __name__ == "__main__":
    unittest.main()
