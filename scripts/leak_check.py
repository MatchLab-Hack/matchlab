"""Leak check: no test patient may appear in any training or validation file.

  python scripts/leak_check.py                       # all training/validation files present in the repo
  python scripts/leak_check.py extra.jsonl ...       # also check these files
  python scripts/leak_check.py --testset-path trec2022_300.jsonl

Test patients = the shared matchlab300 set (50 TREC CT 2022 patients) plus every TREC 2022 topic in
data/topics.json (this repo's own 450-pair test set is 2022 too). For every training/validation row it compares
  1. the patient id: a pair row with year 2022, or a matchlab-style row whose patient_id is a 2022 topic;
  2. the normalised patient text (HTML entities decoded, case folded, whitespace collapsed), exact match;
  3. near-copies: 8-word shingle containment >= 0.5 against any test patient note.
Files checked: data/pairs_train.jsonl, pairs_train2.jsonl, pairs_dev.jsonl, data/sft/*.jsonl, data/runs/*_train*.jsonl,
data/runs/*_dev.jsonl, plus any paths given. Trial (NCT) overlap is reported for information only: the same
trial with a different patient is not a leak. Exit code 1 on any patient overlap, 0 when clean.
"""
import argparse
import html
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch import testsets  # noqa: E402

TEST_YEAR = "2022"
SHINGLE = 8
NEAR = 0.5
_NOTE = re.compile(r"PATIENT NOTE:\n(.*?)\n\nTRIAL ", re.S)


def norm(text):
    return " ".join(html.unescape(text or "").lower().split())


def shingles(text):
    w = re.findall(r"\w+", norm(text))
    return {" ".join(w[i:i + SHINGLE]) for i in range(max(1, len(w) - SHINGLE + 1))}


def default_files():
    data = ROOT / "data"
    files = [data / "pairs_train.jsonl", data / "pairs_train2.jsonl", data / "pairs_dev.jsonl"]
    files += sorted((data / "sft").glob("*.jsonl"))
    files += sorted((data / "runs").glob("*_train*.jsonl")) + sorted((data / "runs").glob("*_dev.jsonl"))
    return [f for f in files if f.exists()]


def rows_of(path, topics):
    """Yield (row number, patient id or None, patient text or None, nct id or None) for each row."""
    with open(path) as f:
        lines = f.readlines()
    for i, line in enumerate(lines, 1):
        if not line.strip():
            continue
        r = json.loads(line)
        if "messages" in r:  # SFT chat row: patient note is inside the user message
            user = next((m["content"] for m in r["messages"] if m.get("role") == "user"), "")
            m = _NOTE.search(user)
            nct = re.search(r"\nTRIAL (NCT\d+)", user)
            yield i, None, m.group(1) if m else user, nct.group(1) if nct else None
        elif "topic" in r:  # pair / run row: (year, topic) points into data/topics.json
            pid = (str(r.get("year")), str(r["topic"]))
            yield i, pid, r.get("note") or topics.get(pid[0], {}).get(pid[1]), r.get("nct_id")  # edited notes are checked too
        elif "patient_id" in r:  # matchlab-style row
            yield i, (TEST_YEAR, str(r["patient_id"])), r.get("patient_text"), r.get("nct_id")
        else:
            yield i, None, r.get("patient_text") or r.get("text"), r.get("nct_id")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("files", nargs="*", help="extra training/validation files to check")
    ap.add_argument("--testset-path", help="local trec2022_300.jsonl (default: data/cache copy, else gh download)")
    a = ap.parse_args()

    topics = json.loads((ROOT / "data/topics.json").read_text())
    shared = testsets.read_rows(a.testset_path)
    test_notes = {(TEST_YEAR, str(r["patient_id"])): r["patient_text"] for r in shared}
    for tid, text in topics.get(TEST_YEAR, {}).items():
        test_notes.setdefault((TEST_YEAR, tid), text)
    test_norm = {norm(t): pid for pid, t in test_notes.items()}
    test_sh = {pid: shingles(t) for pid, t in test_notes.items()}
    test_ncts = {r["nct_id"] for r in shared}

    files = default_files() + [Path(f) for f in a.files]
    print(f"test patients: {len(test_notes)} (matchlab300: {len({r['patient_id'] for r in shared})}, "
          f"plus all TREC {TEST_YEAR} topics) | files checked: {len(files)}")
    leaks = 0
    for path in files:
        n, hits, ncts, seen = 0, [], set(), {}
        for i, pid, text, nct in rows_of(path, topics):
            n += 1
            if nct in test_ncts:
                ncts.add(nct)
            key = (pid, norm(text))
            if key in seen:  # many rows per patient; check each patient once per file
                continue
            why = None
            if pid in test_notes:
                why = f"patient id {pid[0]}/{pid[1]} is a test patient"
            elif text and norm(text) in test_norm:
                why = f"patient text equals test patient {'/'.join(test_norm[norm(text)])}"
            elif text:
                sh = shingles(text)
                best = max(((len(sh & s) / max(1, min(len(sh), len(s))), p) for p, s in test_sh.items()))
                if best[0] >= NEAR:
                    why = f"patient text {best[0]:.0%} shingle overlap with test patient {'/'.join(best[1])}"
            seen[key] = why
            if why:
                hits.append(f"row {i}: {why}")
        rel = path.relative_to(ROOT) if path.is_relative_to(ROOT) else path
        state = "LEAK" if hits else "ok"
        print(f"  {state:4s} {rel}: {n} rows, {len(seen)} patients, {len(hits)} overlapping"
              f" | trials shared with matchlab300 (info only): {len(ncts)}")
        for h in hits[:10]:
            print(f"         {h}")
        leaks += len(hits)
    if not files:
        print("  no training/validation files found")
    print("RESULT:", f"FAIL, {leaks} test patient overlap(s)" if leaks else "clean, no test patient in training/validation data")
    sys.exit(1 if leaks else 0)


if __name__ == "__main__":
    main()
