"""Offline tests for the specialist client (Python) and its MatchLab drop-in (TypeScript). No network, no credits.

  python -m unittest tests.test_specialist -v
  MATCHLAB300_PATH=/path/to/trec2022_300.jsonl ...   # also checks TS/Python prompt parity on all 300 real pairs

The TS checks run integrations/matchlab/specialist.ts.txt with Node's built-in type stripping (Node >= 23.6);
they are skipped when node is missing.
"""
import json
import math
import os
import shutil
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch import specialist as sp  # noqa: E402
from trialmatch import testsets  # noqa: E402
from trialmatch.core import STUDENT_SYSTEM, user_message  # noqa: E402

TS = ROOT / "integrations/matchlab/specialist.ts.txt"
NODE = shutil.which("node")

ROW = {  # a matchlab300-style row (ClinicalTrials.gov v2 fields)
    "nct_id": "NCT90000001", "title": "  Asthma   control\ttrial ", "brief_summary": "Tests a new inhaler.\n\nTwo arms.",
    "conditions": "['Asthma', \"Children's asthma\"]", "sex": "ALL", "min_age": "18 Years", "max_age": "None",
    "healthy_volunteers": "False",
    "eligibility_criteria": "Inclusion Criteria:\n\n* Age 18 or older\n* Asthma diagnosed\n\nExclusion Criteria:\n\n* Smoker",
}
TRICKY = [
    ROW,
    {**ROW, "nct_id": "NCT90000002", "sex": "FEMALE", "min_age": None, "healthy_volunteers": "True", "conditions": ["Type 2 diabetes"],
     "eligibility_criteria": "INCLUSION CRITERIA:\r\n1. HbA1c \\>= 7%\r\n2) BMI 25–40 kg/m²\r\n   on metformin\r\na. Résumé ok\r\n(ii) roman item\r\n"
                             "• bullet dot\n· middle dot\n\nexclusion criteria (main) :\n- pregnancy\n-    \n- ab\n" + "\n".join(f"* item {i} " + "x" * 400 for i in range(35))},
    {**ROW, "nct_id": "NCT90000003", "brief_summary": "", "conditions": "", "sex": None, "eligibility_criteria": "", "healthy_volunteers": None},
    {**ROW, "nct_id": "NCT90000004", "title": "Ünïcödé title line", "eligibility_criteria": "Key inclusion:\n  * a b item\x0bnext line\x1cfs"},
]
NOTE = "  A 58-year-old woman with asthma since childhood.\nNon-smoker.  \n"


def camel(row):
    """The app's Trial (engine/trials.ts parseStudy) for a row: no healthy-volunteers field."""
    return {"nctId": row["nct_id"], "title": row.get("title") or "", "summary": row.get("brief_summary") or "",
            "conditions": row.get("conditions"), "status": "COMPLETED", "sex": row.get("sex"),
            "minAge": row.get("min_age"), "maxAge": row.get("max_age"), "eligibilityCriteria": row.get("eligibility_criteria") or ""}


def without_hv(row):
    return {k: v for k, v in row.items() if k != "healthy_volunteers"}


# ---------------------------------------------------------------- fake chat responses
OUT_ELIGIBLE = '{"relevant":true,"criteria":[{"id":"I1","v":"met","why":"58-year-old"},{"id":"I2","v":"met","why":"asthma since childhood"},{"id":"E1","v":"unknown","why":"smoking not stated"}],"label":"eligible"}'
OUT_EXCLUDED = OUT_ELIGIBLE.replace('{"id":"E1","v":"unknown","why":"smoking not stated"}', '{"id":"E1","v":"met","why":"smokes daily"}').replace('"label":"eligible"', '"label":"excluded"')
OUT_NOTREL = '{"relevant":false,"criteria":[{"id":"I1","v":"met","why":"adult"},{"id":"I2","v":"not_met","why":"no asthma"},{"id":"E1","v":"unknown","why":"not stated"}],"label":"not_relevant"}'


def tok(token, p, alts=None):
    t = {"token": token, "logprob": math.log(p)}
    if alts is not None:
        t["top_logprobs"] = [{"token": a, "logprob": math.log(q)} for a, q in alts.items()]
    return t


def response(tokens, finish="stop", logprobs=True, text=None):
    content = text if text is not None else "".join(t["token"] for t in tokens)
    ch = {"message": {"role": "assistant", "content": content}, "finish_reason": finish}
    if logprobs:
        ch["logprobs"] = {"content": tokens}
    return {"choices": [ch], "usage": {"prompt_tokens": 900, "completion_tokens": 120}}


def split_at(out, *cuts):
    """Cut `out` into plain p=1 tokens at the given substrings' starts (the first occurrence after the previous cut)."""
    pieces, pos = [], 0
    for c in cuts:
        i = out.index(c, pos)
        pieces.append(out[pos:i])
        pos = i
    pieces.append(out[pos:])
    return pieces


def tokens_eligible(top=True):
    a, rel, mid, lab, end = split_at(OUT_ELIGIBLE, "true", ',"criteria"', "eligible", '"}')
    return [tok(a, 1.0), tok(rel, 0.8, {"true": 0.8, "false": 0.2} if top else None), tok(mid, 1.0),
            tok(lab, 0.7, {"eligible": 0.7, "excluded": 0.2, "not": 0.05, "maybe": 0.05} if top else None), tok(end, 1.0)]


def tokens_lead_merged():
    # '"label":' then '"el' + 'igible': the opening quote is merged into the value's first token
    a, rel, mid, lab, rest, end = split_at(OUT_ELIGIBLE, "true", ',"criteria"', '"eligible', "igible", '"}')
    return [tok(a, 1.0), tok(rel, 0.9, {"true": 0.9, "false": 0.1}), tok(mid, 1.0),
            tok(lab, 0.6, {'"el': 0.6, '"ex': 0.3, '"not': 0.1}), tok(rest, 1.0, {"igible": 1.0}), tok(end, 1.0)]


def tokens_ambiguous():
    # 'e' is shared by eligible/excluded: resolved with the next token's alternatives
    a, rel, mid, e, rest, end = split_at(OUT_EXCLUDED, "true", ',"criteria"', "excluded", "xcluded", '"}')
    return [tok(a, 1.0), tok(rel, 0.95, {"true": 0.95, "false": 0.05}), tok(mid, 1.0),
            tok(e, 0.9, {"e": 0.9, "not": 0.1}), tok(rest, 0.75, {"xcluded": 0.75, "ligible": 0.25}), tok(end, 1.0)]


def tokens_not_relevant():
    a, rel, mid, lab, end = split_at(OUT_NOTREL, "false", ',"criteria"', "not_relevant", '"}')
    return [tok(a, 1.0), tok(rel, 0.85, {"false": 0.85, "true": 0.15}), tok(mid, 1.0),
            tok(lab, 0.99, {"not_relevant": 0.99, "excluded": 0.01}), tok(end, 1.0)]


TRIAL = testsets.to_trial(ROW)  # I1, I2, E1
RESPONSES = {
    "top": response(tokens_eligible()),
    "no_top": response(tokens_eligible(top=False)),
    "no_logprobs": response(tokens_eligible(), logprobs=False),
    "lead": response(tokens_lead_merged()),
    "ambiguous": response(tokens_ambiguous()),
    "not_relevant": response(tokens_not_relevant()),
    "invalid": response([], text='{"relevant": true, "criteria": [', logprobs=False),
    "truncated": response([], text='{"relevant":true,"criteria":[{"id":"I1","v":"met"', finish="length", logprobs=False),
    "bad_label": response([], text='{"relevant":true,"criteria":[],"label":"maybe"}', logprobs=False),
    "prose": response([], text="The patient is eligible.", logprobs=False),
}


class TestPythonClient(unittest.TestCase):
    def test_prompt_is_the_training_prompt(self):
        m = sp.messages(NOTE, TRIAL)
        self.assertEqual(m[0], {"role": "system", "content": STUDENT_SYSTEM})
        self.assertEqual(m[1]["content"], user_message(NOTE, TRIAL))

    def test_top_logprobs_softmax_over_labels(self):
        r = sp.interpret(RESPONSES["top"], TRIAL)
        self.assertEqual((r["verdict"], r["valid"], r["confidence_source"], r["escalate"]), ("eligible", True, "top_logprobs", False))
        self.assertAlmostEqual(r["confidence"], 0.7 / 0.95, places=5)  # "maybe" is no label and is dropped
        self.assertAlmostEqual(r["probs"]["not_relevant"], 0.05 / 0.95, places=5)
        self.assertAlmostEqual(r["p_relevant"], 0.8, places=6)

    def test_logprobs_without_alternatives(self):
        r = sp.interpret(RESPONSES["no_top"], TRIAL)
        self.assertEqual((r["verdict"], r["confidence_source"], r["probs"]), ("eligible", "logprobs", None))
        self.assertAlmostEqual(r["confidence"], 0.7, places=6)
        self.assertAlmostEqual(r["p_relevant"], 0.8, places=6)

    def test_no_logprobs_valid_json_is_full_confidence(self):
        r = sp.interpret(RESPONSES["no_logprobs"], TRIAL)
        self.assertEqual((r["verdict"], r["confidence"], r["confidence_source"], r["escalate"]), ("eligible", 1.0, "no_logprobs", False))

    def test_quote_merged_into_value_token(self):
        r = sp.interpret(RESPONSES["lead"], TRIAL)
        self.assertAlmostEqual(r["confidence"], 0.6, places=6)
        self.assertAlmostEqual(r["probs"]["excluded"], 0.3, places=6)
        self.assertAlmostEqual(r["p_relevant"], 0.9, places=6)

    def test_shared_first_token_resolved_by_next_token(self):
        r = sp.interpret(RESPONSES["ambiguous"], TRIAL)
        self.assertEqual((r["verdict"], r["valid"]), ("excluded", True))
        self.assertAlmostEqual(r["probs"]["excluded"], 0.675, places=6)
        self.assertAlmostEqual(r["probs"]["eligible"], 0.225, places=6)
        self.assertAlmostEqual(r["probs"]["not_relevant"], 0.1, places=6)

    def test_not_relevant(self):
        r = sp.interpret(RESPONSES["not_relevant"], TRIAL)
        self.assertEqual((r["verdict"], r["valid"]), ("not_relevant", True))
        self.assertAlmostEqual(r["p_relevant"], 0.15, places=6)

    def test_unreadable_output_escalates(self):
        for name, check in (("invalid", "unparseable"), ("truncated", "truncated"), ("bad_label", "bad_label"), ("prose", "unparseable")):
            r = sp.interpret(RESPONSES[name], TRIAL)
            self.assertEqual((r["verdict"], r["confidence"], r["escalate"], r["valid"], r["check"]), ("unknown", 0.0, True, False, check), name)

    def test_low_confidence_escalates(self):
        r = sp.interpret(RESPONSES["lead"], TRIAL, escalate_below=0.65)
        self.assertTrue(r["escalate"])

    def test_screen_request_and_400_retry(self):
        cfg = sp.SpecialistConfig(base_url="http://x/v1", model="tm", api_key="k")
        seen = []

        def transport(url, headers, body, timeout):
            seen.append((url, headers, body))
            if body.get("logprobs"):
                raise sp.EndpointError(400, "logprobs not supported")
            return RESPONSES["no_logprobs"]

        r = sp.screen(NOTE, TRIAL, cfg, transport)
        self.assertEqual((r["verdict"], r["confidence"]), ("eligible", 1.0))
        self.assertEqual(len(seen), 2)
        url, headers, body = seen[0]
        self.assertEqual(url, "http://x/v1/chat/completions")
        self.assertEqual(headers["authorization"], "Bearer k")
        self.assertEqual((body["model"], body["temperature"], body["top_logprobs"]), ("tm", 0, 5))
        self.assertEqual(body["chat_template_kwargs"], {"thinking": False, "enable_thinking": False})
        self.assertEqual(body["messages"], sp.messages(NOTE, TRIAL))
        self.assertNotIn("logprobs", seen[1][2])

    def test_endpoint_errors_raise(self):
        cfg = sp.SpecialistConfig(base_url="http://x/v1", model="tm")

        def transport(*_):
            raise sp.EndpointError(503, "down")

        with self.assertRaises(sp.EndpointError):
            sp.screen(NOTE, TRIAL, cfg, transport)

    def test_config_from_env(self):
        cfg = sp.SpecialistConfig.from_env({"SPECIALIST_BASE_URL": "https://e.example/", "SPECIALIST_MODEL": "m"})
        self.assertEqual((cfg.base_url, cfg.model, cfg.api_key), ("https://e.example/v1", "m", ""))
        with self.assertRaises(SystemExit):
            sp.SpecialistConfig.from_env({})

    def test_from_app_trial(self):
        for row in TRICKY:
            self.assertEqual(sp.from_app_trial(camel(row)), testsets.to_trial(without_hv(row)))
            self.assertEqual(sp.from_app_trial(row), testsets.to_trial(row))


NODE_RUNNER = r"""
import * as tm from "%s";
let s = ""; for await (const c of process.stdin) s += c;
const inp = JSON.parse(s);
const out = { system: tm.STUDENT_SYSTEM };
out.snake = inp.rows.map((r, i) => tm.trialMatchMessages(inp.notes[i], r)[1].content);
out.camel = inp.camel.map((r, i) => tm.trialMatchMessages(inp.notes[i], r)[1].content);
const trial = tm.toTrialMatchTrial(inp.rows[0]);
out.interp = Object.fromEntries(Object.entries(inp.responses).map(([k, j]) => [k, tm.interpret(j, trial)]));
out.slots = Object.fromEntries(Object.entries(out.interp).map(([k, a]) => [k, { triage: tm.shapeForSlot("triage", a), judge: tm.shapeForSlot("judge", a) }]));
// callTrialMatch with a fake fetch: first call 400 (logprobs refused), then the answer; the judge reuses the triage call.
const calls = [];
tm.__setTrialMatchFetch(async (url, init) => {
  const body = JSON.parse(init.body); calls.push({ url, auth: init.headers.authorization, logprobs: !!body.logprobs, model: body.model, messages: body.messages });
  if (body.logprobs) return new Response("no logprobs here", { status: 400 });
  return new Response(JSON.stringify(inp.responses.no_logprobs), { status: 200 });
});
const c = { url: "http://x/v1/", token: "k", requestModel: "tm", model: "trialmatch-32b", inputPer1M: 1, outputPer1M: 2, timeoutMs: 5000 };
const t = inp.camel[0];
const tri = await tm.callTrialMatch("triage", inp.note, t, c);
const jud = await tm.callTrialMatch("judge", inp.note, t, c);
tm.__setTrialMatchFetch(async () => new Response(JSON.stringify(inp.responses.invalid), { status: 200 }));
const bad = await tm.callTrialMatch("triage", inp.note, t, c);
tm.__setTrialMatchFetch(async () => new Response("down", { status: 503 }));
let err = ""; try { await tm.callTrialMatch("judge", inp.note, t, c); } catch (e) { err = String(e.message); }
out.live = { calls, tri, jud, bad, err };
process.stdout.write(JSON.stringify(out));
"""


@unittest.skipUnless(NODE, "node not installed")
class TestTypeScriptDropIn(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        rows = list(TRICKY)
        cls.real = 0
        path = os.environ.get("MATCHLAB300_PATH") or (testsets.CACHE if testsets.CACHE.exists() else None)
        if path:
            real = testsets.read_rows(path)
            cls.real = len(real)
            rows += real
        cls.rows = rows
        cls.notes = [r.get("patient_text", NOTE) for r in rows]
        inp = {"note": NOTE, "notes": cls.notes, "rows": rows, "camel": [camel(r) for r in rows], "responses": RESPONSES}
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:  # stored as .ts.txt (keeps the app's tsc away); Node needs .ts
            ts = Path(tmp) / "specialist.ts"
            shutil.copy(TS, ts)
            p = subprocess.run([NODE, "--no-warnings", "--input-type=module", "-e", NODE_RUNNER % ts.as_uri()],
                               input=json.dumps(inp), capture_output=True, text=True, timeout=120)
        if p.returncode:
            raise AssertionError(p.stderr[-2000:])
        cls.out = json.loads(p.stdout)

    def test_system_prompt_identical(self):
        self.assertEqual(self.out["system"], STUDENT_SYSTEM)

    def test_real_set_checked_when_available(self):
        if not self.real:
            self.skipTest("matchlab300 file not present (set MATCHLAB300_PATH)")
        self.assertEqual(self.real, 300)

    def test_user_message_identical_from_rows(self):
        for row, note, got in zip(self.rows, self.notes, self.out["snake"]):
            self.assertEqual(got, user_message(note, testsets.to_trial(row)), row["nct_id"])

    def test_user_message_identical_from_app_trial(self):
        for row, note, got in zip(self.rows, self.notes, self.out["camel"]):
            self.assertEqual(got, user_message(note, testsets.to_trial(without_hv(row))), row["nct_id"])

    def test_interpret_matches_python(self):
        for name, resp in RESPONSES.items():
            py, ts = sp.interpret(resp, TRIAL), self.out["interp"][name]
            self.assertEqual(ts["verdict"], py["verdict"], name)
            self.assertAlmostEqual(ts["confidence"], py["confidence"], places=5, msg=name)
            self.assertEqual((ts["valid"], ts["check"]), (py["valid"], py["check"]), name)
            if py["probs"]:
                for k, v in py["probs"].items():
                    self.assertAlmostEqual(ts["probs"][k], v, places=6, msg=name)
            else:
                self.assertNotIn("probs", ts, name)
            if py["p_relevant"] is not None:
                self.assertAlmostEqual(ts["pRelevant"], py["p_relevant"], places=6, msg=name)

    def test_slot_shaping(self):
        s = self.out["slots"]
        # triage: min(label side, relevant side) -> relevance decided at the "relevant" token
        self.assertEqual(s["top"]["triage"]["verdict"], "eligible")
        self.assertAlmostEqual(s["top"]["triage"]["confidence"], 0.8, places=6)
        self.assertAlmostEqual(s["top"]["judge"]["confidence"], 0.7 / 0.9, places=6)
        self.assertEqual(s["not_relevant"]["triage"]["verdict"], "not_relevant")
        self.assertAlmostEqual(s["not_relevant"]["triage"]["confidence"], 0.85, places=6)
        self.assertEqual(s["not_relevant"]["judge"], {"verdict": "excluded", "confidence": 0.5})
        self.assertEqual(s["no_logprobs"]["triage"], {"verdict": "eligible", "confidence": 1})
        for name in ("invalid", "truncated", "bad_label", "prose"):
            self.assertEqual(s[name]["triage"], {"verdict": "excluded", "confidence": 0}, name)  # app: no signal -> Super VL

    def test_call_trialmatch_live_path(self):
        live = self.out["live"]
        calls = live["calls"]
        self.assertEqual(len(calls), 2, "400 retried once without logprobs; the judge reused the cached answer")
        self.assertEqual(calls[0]["url"], "http://x/v1/chat/completions")
        self.assertEqual((calls[0]["auth"], calls[0]["model"], calls[0]["logprobs"], calls[1]["logprobs"]), ("Bearer k", "tm", True, False))
        self.assertEqual(calls[0]["messages"][1]["content"], user_message(NOTE, testsets.to_trial(without_hv(ROW))))
        tri, jud = live["tri"], live["jud"]
        self.assertEqual((tri["kind"], tri["verdict"], tri["confidence"], tri["live"], tri["model"]), ("triage", "eligible", 1, True, "trialmatch-32b"))
        self.assertAlmostEqual(tri["costUsd"], (900 * 1 + 120 * 2) / 1e6)
        self.assertEqual((jud["kind"], jud["verdict"], jud["costUsd"]), ("judge", "eligible", 0))
        self.assertEqual((live["bad"]["confidence"], live["bad"]["verdict"]), (0, "excluded"))
        self.assertIn("unreadable", live["bad"]["error"])
        self.assertIn("HTTP 503", live["err"])


if __name__ == "__main__":
    unittest.main()
