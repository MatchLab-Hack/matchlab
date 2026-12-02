import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import safety_threshold as st  # noqa: E402


def row(gold, pe, px, pn):
    probs = {"eligible": pe, "excluded": px, "not_relevant": pn}
    return {"gold": gold, "pred": max(probs, key=probs.get), "probs": probs}


class SafetyThreshold(unittest.TestCase):
    def test_bias_turns_unsure_eligible_into_excluded(self):
        r = row("excluded", 0.55, 0.45, 0.0)
        self.assertEqual(st.predict(r), "eligible")
        self.assertEqual(st.predict(r, 0.5), "excluded")

    def test_rows_without_probs_unchanged(self):
        self.assertEqual(st.predict({"gold": "excluded", "pred": "eligible"}, 0.1), "eligible")

    def test_tune_keeps_sure_eligible_and_cuts_dangerous(self):
        dev = [row("excluded", 0.55, 0.45, 0.0), row("eligible", 0.95, 0.05, 0.0), row("eligible", 0.9, 0.1, 0.0)]
        w = st.tune_bias(dev, 0.0)
        m = st.metrics(dev, w)
        self.assertEqual(m["dangerous"], 0)
        self.assertEqual(m["eligible_found"], 2)

    def test_review_coverage(self):
        rows = [row("excluded", 0.55, 0.45, 0.0), row("eligible", 0.95, 0.05, 0.0)]
        r = st.review(rows, 0.9)
        self.assertEqual(r["coverage"], 0.5)
        self.assertEqual(r["dangerous_auto"], 0)


if __name__ == "__main__":
    unittest.main()
