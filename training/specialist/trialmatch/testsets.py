"""Shared headline test set: the 300-pair TREC CT 2022 set from MatchLab-Hack/matchlab.

Every model on the MatchLab /eval leaderboard is scored on this file, so our numbers on it are comparable.
Source: data/test/trec2022_300.jsonl in MatchLab-Hack/matchlab (50 unseen 2022 patients x 6 pairs, 100/100/100).

Where the file comes from, first match wins:
  1. an explicit path (--testset-path, or the MATCHLAB300_PATH environment variable)
  2. the matchlab repo's own copy, when this code lives inside it (training/specialist/ -> ../../data/test/)
  3. the local copy data/cache/trec2022_300.jsonl (git-ignored)
  4. a download from the private matchlab repo with the GitHub CLI (`gh auth login` first), saved to 2.

Rows are converted to this repo's pair / trial / topic shapes so run_model.py and evaluate.py work unchanged:
the raw eligibility text is split into numbered I1..In / E1..Em with the same parser as data/trials.jsonl.
"""
from __future__ import annotations

import ast
import collections
import json
import os
import subprocess
from pathlib import Path

from trialmatch.core import LABELS, QREL_TO_LABEL, split_criteria

ROOT = Path(__file__).resolve().parents[1]
NAME = "matchlab300"
REPO = "MatchLab-Hack/matchlab"
REPO_PATH = "data/test/trec2022_300.jsonl"
CACHE = ROOT / "data/cache/trec2022_300.jsonl"
IN_REPO = ROOT.parents[1] / REPO_PATH  # matchlab/training/specialist -> matchlab/data/test/trec2022_300.jsonl
YEAR = "2022"  # every patient in the set is a TREC CT 2022 topic; patient_id is the 2022 topic number


def _download(dest: Path) -> None:
    cmd = ["gh", "api", f"repos/{REPO}/contents/{REPO_PATH}", "-H", "Accept: application/vnd.github.raw"]
    try:
        raw = subprocess.run(cmd, check=True, capture_output=True).stdout
    except (OSError, subprocess.CalledProcessError) as e:
        err = getattr(e, "stderr", b"") or b""
        raise SystemExit(f"could not download {REPO}/{REPO_PATH} with the GitHub CLI ({err.decode()[:200].strip() or e}).\n"
                         f"Run `gh auth login` (org access to {REPO} needed), or pass --testset-path / MATCHLAB300_PATH.")
    dest.parent.mkdir(parents=True, exist_ok=True)
    tmp = dest.with_suffix(".tmp")
    tmp.write_bytes(raw)
    tmp.replace(dest)


def resolve_path(path: str | os.PathLike | None = None) -> Path:
    path = path or os.environ.get("MATCHLAB300_PATH")
    if path:
        p = Path(path)
        if not p.exists():
            raise SystemExit(f"matchlab300 file not found: {p}")
        return p
    if IN_REPO.exists():
        return IN_REPO
    if not CACHE.exists():
        _download(CACHE)
    return CACHE


def _conditions(v) -> list[str]:
    if isinstance(v, list):
        return [str(c) for c in v]
    if isinstance(v, str) and v.startswith("["):
        try:
            return [str(c) for c in ast.literal_eval(v)]
        except (ValueError, SyntaxError):
            pass
    return [v] if v else []


def _missing(v) -> bool:
    return v is None or str(v).strip() in ("", "None", "null")


def to_trial(row: dict) -> dict:
    """Convert a matchlab row (live ClinicalTrials.gov v2 fields) to this repo's trial dict."""
    inc, exc = split_criteria(row.get("eligibility_criteria") or "")
    hv = str(row.get("healthy_volunteers"))
    return {
        "nct_id": row["nct_id"],
        "title": " ".join(str(row.get("title") or "").split()),
        "conditions": _conditions(row.get("conditions")),
        "summary": " ".join(str(row.get("brief_summary") or "").split())[:800],
        "sex": "All" if _missing(row.get("sex")) else str(row["sex"]).title(),
        "min_age": "N/A" if _missing(row.get("min_age")) else str(row["min_age"]),
        "max_age": "N/A" if _missing(row.get("max_age")) else str(row["max_age"]),
        "healthy_volunteers": {"True": "Accepts Healthy Volunteers", "False": "No"}.get(hv, "N/A"),
        "inclusion": inc,
        "exclusion": exc,
    }


def read_rows(path: str | os.PathLike | None = None) -> list[dict]:
    p = resolve_path(path)
    with open(p) as f:
        rows = [json.loads(line) for line in f if line.strip()]
    check(rows, p)
    return rows


def check(rows: list[dict], where) -> None:
    """Refuse a file that is not the shared set, so a partial or edited copy never becomes a headline number."""
    ids = [r["pair_id"] for r in rows]
    labels = collections.Counter(str(r["label"]) for r in rows)
    problems = []
    if len(rows) != 300:
        problems.append(f"{len(rows)} rows, expected 300")
    if len(set(ids)) != len(ids):
        problems.append("duplicate pair_id")
    if labels != {"0": 100, "1": 100, "2": 100}:
        problems.append(f"labels {dict(labels)}, expected 100/100/100")
    if len({r["patient_id"] for r in rows}) != 50:
        problems.append("expected 50 patients")
    if problems:
        raise SystemExit(f"{where} is not the shared matchlab300 set: " + "; ".join(problems))


def load(path: str | os.PathLike | None = None) -> tuple[list[dict], dict, dict]:
    """Return (pairs, trials, topics) in the shapes run_model.py uses for data/pairs_<split>.jsonl."""
    rows = read_rows(path)
    pairs, trials, notes = [], {}, {}
    for r in rows:
        gold = QREL_TO_LABEL[str(r["label"])]
        assert gold in LABELS
        pairs.append({"split": NAME, "year": YEAR, "topic": str(r["patient_id"]), "nct_id": r["nct_id"],
                      "gold": gold, "pair_id": r["pair_id"]})
        trials[r["nct_id"]] = to_trial(r)
        notes[str(r["patient_id"])] = r["patient_text"]
    return pairs, trials, {YEAR: notes}


def patients(path: str | os.PathLike | None = None) -> dict[str, str]:
    """patient_id -> patient note text."""
    return {str(r["patient_id"]): r["patient_text"] for r in read_rows(path)}
