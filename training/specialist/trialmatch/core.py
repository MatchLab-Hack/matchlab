"""Shared logic: trial parsing, criteria numbering, prompts, output validation.

Used identically by the teacher run, the SFT builder, evaluation and the app,
so the student sees exactly the format it will get in production."""
from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET

LABELS = ("eligible", "excluded", "not_relevant")
QREL_TO_LABEL = {"2": "eligible", "1": "excluded", "0": "not_relevant"}
VERDICTS = ("met", "not_met", "unknown", "n/a")
MAX_CRITERIA_PER_SECTION = 30
MAX_CRITERION_CHARS = 320


# ---------------------------------------------------------------- trials
def _text(node, path):
    el = node.find(path)
    return " ".join(el.text.split()) if el is not None and el.text else ""


def parse_trial_xml(raw: bytes) -> dict:
    root = ET.fromstring(raw)
    crit_raw = ""
    el = root.find("eligibility/criteria/textblock")
    if el is not None and el.text:
        crit_raw = el.text
    inc, exc = split_criteria(crit_raw)
    return {
        "nct_id": _text(root, "id_info/nct_id"),
        "title": _text(root, "brief_title") or _text(root, "official_title"),
        "conditions": [" ".join(c.text.split()) for c in root.findall("condition") if c.text],
        "summary": _text(root, "brief_summary/textblock")[:800],
        "sex": _text(root, "eligibility/gender") or "All",
        "min_age": _text(root, "eligibility/minimum_age") or "N/A",
        "max_age": _text(root, "eligibility/maximum_age") or "N/A",
        "healthy_volunteers": _text(root, "eligibility/healthy_volunteers") or "N/A",
        "inclusion": inc,
        "exclusion": exc,
    }


_BULLET = re.compile(r"^\s*(?:[-*•·]|\d{1,2}\s*[.)]|[a-z]\s*[.)]|\(\w{1,3}\))\s+")
_HEADER = re.compile(r"^\s*(inclusion|exclusion)\b[^:\n]{0,40}:?\s*$", re.I)


def split_criteria(text: str) -> tuple[list[str], list[str]]:
    """Split a free-text eligibility block into inclusion / exclusion items."""
    sections = {"inclusion": [], "exclusion": []}
    current = "inclusion"
    item: list[str] = []

    def flush():
        if item:
            s = " ".join(" ".join(item).split())
            if len(s) > 3:
                sections[current].append(s[:MAX_CRITERION_CHARS])
            item.clear()

    for line in text.splitlines():
        if not line.strip():
            flush()
            continue
        h = _HEADER.match(line)
        if h:
            flush()
            current = h.group(1).lower()
            continue
        if _BULLET.match(line):
            flush()
            item.append(_BULLET.sub("", line))
        else:
            item.append(line.strip())
    flush()
    return (sections["inclusion"][:MAX_CRITERIA_PER_SECTION],
            sections["exclusion"][:MAX_CRITERIA_PER_SECTION])


def criteria_ids(trial: dict) -> list[str]:
    return [f"I{i+1}" for i in range(len(trial["inclusion"]))] + \
           [f"E{i+1}" for i in range(len(trial["exclusion"]))]


def render_trial(trial: dict) -> str:
    lines = [
        f"TRIAL {trial['nct_id']}: {trial['title']}",
        f"Conditions: {', '.join(trial['conditions']) or 'not listed'}",
        f"Sex: {trial['sex']} | Age: {trial['min_age']} to {trial['max_age']} | Healthy volunteers: {trial['healthy_volunteers']}",
    ]
    if trial.get("summary"):
        lines.append(f"Summary: {trial['summary']}")
    lines.append("INCLUSION CRITERIA:")
    lines += [f"I{i+1}. {c}" for i, c in enumerate(trial["inclusion"])] or ["(none listed)"]
    lines.append("EXCLUSION CRITERIA:")
    lines += [f"E{i+1}. {c}" for i, c in enumerate(trial["exclusion"])] or ["(none listed)"]
    return "\n".join(lines)


# ---------------------------------------------------------------- prompts
STUDENT_SYSTEM = (
    "You screen patients for clinical trials. Judge every numbered criterion against the patient note only; "
    "never assume facts that are not stated. Verdicts: met | not_met | unknown | n/a. For exclusion criteria, "
    "met means the exclusion applies to the patient. Label: not_relevant if the patient does not have the "
    "condition the trial targets; excluded if relevant but an inclusion criterion is not_met or an exclusion "
    "criterion is met; otherwise eligible (unknown does not exclude). Reply with JSON only: "
    '{"relevant": bool, "criteria": [{"id": "I1", "v": "met", "why": "<=12 words"}], "label": "eligible|excluded|not_relevant"}'
)

TEACHER_SYSTEM = STUDENT_SYSTEM + """

You are the expert reviewer producing reference answers. Work like an experienced clinical research coordinator:
- Read the whole patient note first. Map synonyms and abbreviations (e.g. "s/p" = status post, NSCLC = non-small cell lung cancer, HTN = hypertension).
- Age and sex limits apply even if not repeated in the criteria list; treat them as part of eligibility.
- A criterion about a lab value, test or history that the note does not mention is "unknown", not "not_met".
- "n/a" only for criteria that cannot apply to this patient at all (e.g. pregnancy criteria for a man, or administrative criteria such as "willing to sign consent").
- relevant=true only if the patient has (or is clearly being evaluated for) the trial's target condition or population. Healthy-volunteer trials are relevant only if the patient fits that population.
- "why" quotes or paraphrases the decisive fact from the note in at most 12 words.
- Include every criterion id exactly once, in order. Output the JSON object and nothing else.

Example output for a 2-inclusion, 1-exclusion trial:
{"relevant": true, "criteria": [{"id": "I1", "v": "met", "why": "58-year-old woman, within 18-75"}, {"id": "I2", "v": "unknown", "why": "ECOG status not reported"}, {"id": "E1", "v": "met", "why": "prior cisplatin chemotherapy in 2019"}], "label": "excluded"}"""


def user_message(patient_note: str, trial: dict) -> str:
    # Patient first: requests are ordered patient by patient, so system + patient form a cacheable prefix.
    return f"PATIENT NOTE:\n{patient_note.strip()}\n\n{render_trial(trial)}"


# ---------------------------------------------------------------- outputs
_JSON = re.compile(r"\{.*\}", re.S)


_LABEL_AT_END = re.compile(r'"label"\s*:\s*"(eligible|excluded|not_relevant)"\s*$')


def parse_output(text: str) -> dict | None:
    """First JSON object in the text. Two safe repairs, nothing else:
    1. trailing text after the object (even with braces) is ignored (raw_decode from the first "{");
    2. an object whose only defect is the missing final "}" right after a complete "label" field is closed.
    Truncated answers (cut by max_tokens mid-criteria) stay unparseable: no verdict or label is ever invented."""
    if not text:
        return None
    i = text.find("{")
    if i < 0:
        return None
    try:
        obj, _ = json.JSONDecoder().raw_decode(text[i:])
    except json.JSONDecodeError:
        tail = text[i:].rstrip()
        if not _LABEL_AT_END.search(tail):
            return None
        try:
            obj = json.loads(tail + "}")
        except json.JSONDecodeError:
            return None
    return obj if isinstance(obj, dict) else None


def implied_label(obj: dict) -> str | None:
    """The label our rule implies from the criterion verdicts."""
    if obj.get("relevant") is False:
        return "not_relevant"
    vs = {c.get("id", ""): c.get("v") for c in obj.get("criteria", [])}
    if any(k.startswith("I") and v == "not_met" for k, v in vs.items()) or \
       any(k.startswith("E") and v == "met" for k, v in vs.items()):
        return "excluded"
    return "eligible"


def validate(obj: dict | None, trial: dict) -> tuple[bool, str]:
    """Strict check used to filter teacher data and score student outputs."""
    if obj is None:
        return False, "unparseable"
    if obj.get("label") not in LABELS:
        return False, "bad_label"
    if not isinstance(obj.get("relevant"), bool):
        return False, "bad_relevant"
    crit = obj.get("criteria")
    if not isinstance(crit, list):
        return False, "no_criteria"
    if [c.get("id") for c in crit if isinstance(c, dict)] != criteria_ids(trial):
        return False, "criteria_ids_mismatch"
    if any(c.get("v") not in VERDICTS for c in crit):
        return False, "bad_verdict"
    if implied_label(obj) != obj["label"]:
        return False, "label_inconsistent"
    return True, "ok"


def compact(obj: dict) -> str:
    """Canonical training target: same key order, no whitespace bloat."""
    out = {
        "relevant": obj["relevant"],
        "criteria": [{"id": c["id"], "v": c["v"], "why": " ".join(str(c.get("why", "")).split()[:14])}
                     for c in obj["criteria"]],
        "label": obj["label"],
    }
    return json.dumps(out, ensure_ascii=False, separators=(",", ":"))


def score(obj: dict | None) -> float:
    """Ranking score for NDCG: label first, then share of inclusion criteria met."""
    if not obj or obj.get("label") not in LABELS:
        return 0.0
    base = {"eligible": 2.0, "excluded": 1.0, "not_relevant": 0.0}[obj["label"]]
    inc = [c for c in obj.get("criteria", []) if str(c.get("id", "")).startswith("I")]
    frac = sum(c.get("v") == "met" for c in inc) / len(inc) if inc else 0.0
    return base + 0.5 * frac
