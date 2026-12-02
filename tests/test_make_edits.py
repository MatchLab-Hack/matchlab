"""Offline tests for scripts/make_edits.py: fake client, no network, no credits.
Notes and model outputs below are synthetic placeholders for code paths only, not training text."""
import asyncio
import collections
import json
import sys
import tempfile
import unittest
from pathlib import Path
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import make_edits as me  # noqa: E402
from scripts.run_model import Cache  # noqa: E402

TRIAL = {"nct_id": "NCT0000001", "title": "T", "conditions": ["Condition A"], "summary": "", "sex": "Female",
         "min_age": "18 Years", "max_age": "65 Years", "healthy_volunteers": "No",
         "inclusion": ["Age 18 to 65 years", "Diagnosis of condition A"],
         "exclusion": ["Event X within the past 6 months", "Creatinine > 2.0 mg/dl", "Other thing"]}
OUTPUT = {"relevant": True, "criteria": [{"id": i, "v": v, "why": ""} for i, v in
          (("I1", "met"), ("I2", "met"), ("E1", "unknown"), ("E2", "not_met"), ("E3", "not_met"))],
          "label": "eligible"}
ORIG = "A 40-year-old woman. She has A. Vitals normal. Labs pending."


def src(topic, nct="NCT0000001"):
    return {"year": "2021", "topic": topic, "nct_id": nct, "gold": "eligible", "valid": True, "match": True,
            "output": OUTPUT}


class Planning(unittest.TestCase):
    def test_distribution_and_determinism(self):
        plans = [me.plan_for(src(str(i), f"NCT{i:07d}"), TRIAL) for i in range(400)]
        self.assertEqual(plans, [me.plan_for(src(str(i), f"NCT{i:07d}"), TRIAL) for i in range(400)])
        ct = collections.Counter(p["edit_type"] for p in plans)
        self.assertTrue(0.18 < ct["stays_eligible"] / 400 < 0.32, ct)
        self.assertTrue(0.45 < ct["to_excluded"] / 400 < 0.65, ct)
        self.assertTrue(0.12 < ct["to_not_relevant"] / 400 < 0.28, ct)
        for p in plans:
            if p["edit_type"] == "to_excluded":  # checkable criteria preferred: "Other thing" never chosen
                self.assertIn(p["kind"], me.CHECKABLE)
                self.assertNotEqual(p["deciding"], "E3")
                self.assertTrue(p["deciding"].startswith("I") or p["how"] == "meet_exclusion")
            if p["edit_type"] == "stays_eligible":
                self.assertTrue(p["deciding"].startswith("E"))
            if p["edit_type"] == "to_not_relevant":
                self.assertEqual(p["deciding"], "relevant")

    def test_select_sources_spreads_and_bans(self):
        rows = [src(str(t), f"NCT{n:07d}") for t in range(10) for n in range(5)]
        rows += [dict(src("99"), gold="excluded"), dict(src("98"), match=False), dict(src("97"), year="2022")]
        out = me.select_sources(rows, {f"NCT{n:07d}": TRIAL for n in range(5)}, {"NCT0000004"}, 12, per_trial=3)
        self.assertEqual(len(out), 12)
        self.assertEqual(len({r["topic"] for r in out}), 10)  # round robin across patients
        self.assertTrue(all(r["nct_id"] != "NCT0000004" for r in out))
        self.assertTrue(max(collections.Counter(r["nct_id"] for r in out).values()) <= 3)
        self.assertTrue(all(r["topic"] not in ("97", "98", "99") for r in out))


class CodeChecks(unittest.TestCase):
    def test_parse_age_sex(self):
        self.assertEqual(me.parse_age(ORIG), 40)
        self.assertEqual(me.parse_sex(ORIG), "Female")
        self.assertEqual(me.parse_sex("A 40-year-old man. He has A."), "Male")
        self.assertIsNone(me.parse_age("No age here."))
        self.assertTrue(me.fits_trial(40, "Female", TRIAL))
        self.assertFalse(me.fits_trial(70, "Female", TRIAL))
        self.assertFalse(me.fits_trial(40, "Male", TRIAL))

    def test_demographic_check(self):
        age_plan = {"edit_type": "to_excluded", "kind": "age", "how": "fail_inclusion", "criterion": "Adult"}
        self.assertEqual(me.demographic_check(ORIG, ORIG.replace("40", "70"), TRIAL, age_plan), (True, "ok"))
        self.assertFalse(me.demographic_check(ORIG, ORIG.replace("40", "50"), TRIAL, age_plan)[0])
        self.assertFalse(me.demographic_check(ORIG, ORIG, TRIAL, age_plan)[0])
        other = {"edit_type": "stays_eligible", "kind": "window", "how": "outside_window", "criterion": ""}
        self.assertEqual(me.demographic_check(ORIG, ORIG.replace("40", "41"), TRIAL, other)[1], "age_changed")
        swapped = ORIG.replace("woman", "man").replace("She", "He")
        self.assertEqual(me.demographic_check(ORIG, swapped, TRIAL, other)[1], "sex_changed")

    def test_small_edit(self):
        self.assertTrue(me.small_edit(ORIG, ORIG.replace("Vitals normal.", "Vitals abnormal."))[0])
        self.assertTrue(me.small_edit(ORIG, ORIG + " One more line.")[0])
        self.assertEqual(me.small_edit(ORIG, ORIG), (False, "no_change"))
        self.assertFalse(me.small_edit(ORIG, "Totally. Different. Text here. Now.")[0])
        self.assertFalse(me.small_edit(ORIG, ORIG + " " + "x" * 600 + ".")[0])
        self.assertEqual(me.small_edit(ORIG, ""), (False, "empty"))

    def test_near_duplicates(self):
        a = {"nct_id": "N1", "orig_note": ORIG, "note": ORIG + " Added fact."}
        b = {"nct_id": "N1", "orig_note": ORIG, "note": ORIG + " added  FACT"}
        c = {"nct_id": "N2", "orig_note": ORIG, "note": ORIG + " Added fact."}
        self.assertEqual(me.drop_near_duplicates([a, b, c]), [a, c])

    def test_verdict_ok(self):
        exc = {"edit_type": "to_excluded", "deciding": "E2"}
        out = json.loads(json.dumps(OUTPUT))
        out["criteria"][3]["v"], out["label"] = "met", "excluded"
        self.assertTrue(me.verdict_ok(out, exc)[0])
        self.assertFalse(me.verdict_ok(out, {"edit_type": "to_excluded", "deciding": "I1"})[0])
        self.assertTrue(me.verdict_ok(OUTPUT, {"edit_type": "stays_eligible", "deciding": "E1"})[0])
        self.assertFalse(me.verdict_ok({"relevant": True, "label": "not_relevant"},
                                       {"edit_type": "to_not_relevant", "deciding": "relevant"})[0])


class FakeClient:
    """Answers edit calls with a one-sentence change and verify calls with a fixed verdict."""

    def __init__(self, verdict, fail_models=()):
        self.verdict, self.fail_models, self.calls = verdict, set(fail_models), []
        self.chat = SimpleNamespace(completions=SimpleNamespace(create=self.create))

    async def create(self, model, messages, **kw):
        self.calls.append(model)
        if model in self.fail_models:
            raise RuntimeError("529 overloaded")
        if messages[0]["content"] == me.EDIT_SYSTEM:
            body = {"edited_note": ORIG.replace("Labs pending.", "Labs changed."), "label": "excluded",
                    "deciding": "E2", "changed": ""}
        else:
            body = self.verdict
        usage = SimpleNamespace(model_dump=lambda: {"prompt_tokens": 1000, "completion_tokens": 100})
        return SimpleNamespace(choices=[SimpleNamespace(message=SimpleNamespace(content=json.dumps(body)),
                                                        finish_reason="stop")], usage=usage)


class Pipeline(unittest.TestCase):
    PLAN = {"edit_type": "to_excluded", "deciding": "E2", "criterion": TRIAL["exclusion"][1], "kind": "lab",
            "how": "meet_exclusion"}

    def run_one(self, verdict, fail_models=()):
        with tempfile.TemporaryDirectory() as d:
            client = FakeClient(verdict, fail_models)
            runner = me.Runner(client, Cache(Path(d) / "c.sqlite"), 1.0, 2)
            res = asyncio.run(me.process(runner, src("5"), 1, self.PLAN, TRIAL, ORIG))
            again = asyncio.run(me.process(runner, src("5"), 1, self.PLAN, TRIAL, ORIG))  # disk cache: free
            return res, again, client, runner

    def test_kept_row_schema_and_cache(self):
        v = json.loads(json.dumps(OUTPUT))
        v["criteria"][3]["v"], v["label"] = "met", "excluded"
        (row, why), (row2, _), client, runner = self.run_one(v)
        self.assertEqual(why, "kept")
        self.assertEqual(row, row2)
        self.assertEqual(len(client.calls), 2)
        for k in ("year", "topic", "nct_id", "gold", "valid", "match", "output", "source", "edit_type", "deciding", "note"):
            self.assertIn(k, row)
        self.assertEqual((row["topic"], row["gold"], row["source"], row["match"]), ("5-e1", "excluded", "edit", True))
        self.assertEqual(row["output"], v)

    def test_wrong_blind_verdict_dropped(self):
        (row, why), _, _, _ = self.run_one(OUTPUT)
        self.assertIsNone(row)
        self.assertEqual(why, "verify_label")

    def test_fallback_model(self):
        v = json.loads(json.dumps(OUTPUT))
        v["criteria"][3]["v"], v["label"] = "met", "excluded"
        (row, why), _, client, runner = self.run_one(v, fail_models={me.MODEL})
        self.assertEqual(why, "kept")
        self.assertEqual(runner.fallbacks, 2)
        self.assertEqual(client.calls, [me.MODEL, me.FALLBACK, me.MODEL, me.FALLBACK])


if __name__ == "__main__":
    unittest.main()
