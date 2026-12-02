"""Shared prompt + schema for all MatchLab training runs (T1, T2, T3).

Output schema = MatchResult.trials[i] from VISION.md (criteria: text/kind/status/evidence/question).
The assistant answer is ONE JSON object:
  {"criteria":[{"text","kind":"inclusion|exclusion","status":"met|violated|unclear","evidence":str|null,"question":str|null}],
   "verdict":"eligible|excluded|not_relevant"}
status semantics (uniform for both kinds): met = the patient passes this criterion
(inclusion satisfied / exclusion NOT triggered), violated = the patient fails it
(inclusion not satisfied / exclusion triggered), unclear = the note does not say.
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.abspath(__file__))  # training/
DATA = os.path.join(ROOT, "data")  # generated JSONL, gitignored
RUNS = os.path.join(ROOT, "runs")  # small committed results (job id, loss curve, stats, eval)


def data_dir(run):
    p = os.path.join(DATA, run)
    os.makedirs(p, exist_ok=True)
    return p


def runs_dir(run):
    p = os.path.join(RUNS, run)
    os.makedirs(p, exist_ok=True)
    return p


def eligo_data():
    """Calibration split, 2022 test pairs and trial cache (repo `data/` folder). Override with MATCHLAB_DATA."""
    for p in (os.environ.get("MATCHLAB_DATA"), os.path.join(ROOT, "..", "data"),
              "/Users/batu/.firstmate-secondmate-hackathon/data/hh-eligo-data"):
        if p and os.path.exists(os.path.join(p, "calib_pairs.jsonl")):
            return os.path.abspath(p)
    raise SystemExit("calib_pairs.jsonl not found: set MATCHLAB_DATA to the folder with calib_pairs.jsonl, pairs.jsonl, patients.jsonl, trials/")

VERDICTS = ("eligible", "excluded", "not_relevant")
LABEL2VERDICT = {2: "eligible", 1: "excluded", 0: "not_relevant"}
STATUSES = ("met", "violated", "unclear")

SYSTEM_PROMPT = """You are a clinical trial matching assistant. Given a patient note and a clinical trial, decide whether the patient could be enrolled.

Split the trial's eligibility criteria into individual criteria. For each criterion output:
- "text": the criterion, short and self-contained
- "kind": "inclusion" or "exclusion"
- "status": "met" if the patient passes the criterion (inclusion satisfied, or exclusion NOT triggered), "violated" if the patient fails it (inclusion not satisfied, or exclusion triggered), "unclear" if the note does not contain enough information
- "evidence": the exact sentence quoted from the patient note that supports the status, or null
- "question": a short follow-up question for the clinician when status is "unclear", otherwise null

Then give the overall "verdict":
- "eligible": the patient is relevant to the trial and no criterion is violated
- "excluded": the trial is relevant to the patient's condition but at least one criterion is violated
- "not_relevant": the trial does not address the patient's condition

Answer with a single JSON object: {"criteria": [...], "verdict": "..."} and nothing else."""


def trial_block(t):
    def g(k):
        v = t.get(k)
        return v if v not in (None, "", []) else "n/a"
    cond = ", ".join(t.get("conditions") or []) or "n/a"
    age = f"{g('min_age')} to {g('max_age')}"
    return (
        f"Title: {g('title')}\nConditions: {cond}\nSex: {g('sex')}; Age: {age}\n"
        f"Summary: {g('brief_summary')}\n\nEligibility criteria:\n{g('eligibility_criteria')}"
    )


def user_prompt(patient_text, trial, max_elig_chars=6000):
    t = dict(trial)
    e = (t.get("eligibility_criteria") or "").strip()
    if len(e) > max_elig_chars:
        e = e[:max_elig_chars] + "\n[truncated]"
    t["eligibility_criteria"] = e
    s = (t.get("brief_summary") or "").strip()
    t["brief_summary"] = s[:1500]
    return f"Patient note:\n{patient_text.strip()}\n\nClinical trial:\n{trial_block(t)}"


def answer_json(criteria, verdict):
    return json.dumps({"criteria": criteria, "verdict": verdict}, ensure_ascii=False)


_enc = None


def count_tokens(text):
    """Token estimate. o200k_base is a proxy (Qwen/Llama tokenizers differ by about +-15%)."""
    global _enc
    try:
        if _enc is None:
            import tiktoken
            _enc = tiktoken.get_encoding("o200k_base")
        return len(_enc.encode(text))
    except Exception:
        return int(len(text) / 3.6)


def msgs_tokens(messages):
    return sum(count_tokens(m["content"]) + 4 for m in messages) + 3


def read_jsonl(p):
    with open(p) as f:
        return [json.loads(l) for l in f if l.strip()]


def write_jsonl(p, rows):
    with open(p, "w") as f:
        for r in rows:
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
