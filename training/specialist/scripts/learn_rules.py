"""Layer 2: learn instructions for Super VL from its own mistakes, with DeepSeek as the teacher.

1. Take Super VL's wrong answers on 2021 training patients (a run file).
2. DeepSeek reads batches of mistakes next to the physicians' labels and writes short, general rules.
3. Each candidate rule set is scored on the 7 held-out dev patients; the best one is kept only if it
   beats Super VL without rules. Test patients (2022) are never used here.

  python scripts/learn_rules.py --errors-run data/runs/vl_fewshot_train.jsonl --fewshot 2 --budget 3
"""
import argparse
import json
import os
import random
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.evaluate import macro_f1  # noqa: E402
from scripts.run_model import load_env  # noqa: E402
from trialmatch.core import render_trial  # noqa: E402

TEACHER = "deepseek-ai/DeepSeek-V4.1-Flash-1017"
STUDENT = "nvidia/Nemotron-3.5-Super-VL"
ASK = """You are improving a clinical-trial screening model. Below are cases where it disagreed with physician assessors.
For each: an excerpt of the patient note, the trial, the model's JSON answer, and the physicians' label.

Find the recurring reasoning errors and write AT MOST 8 rules that would fix them on FUTURE cases.
- Each rule: one sentence, at most 30 words, general (never mention a specific patient, drug name only if it is a class example, or trial id).
- Focus on how to decide relevance, when a criterion is not_met vs unknown, and how age/sex limits apply.
Output only the numbered rules.

"""


def case_block(r, topics, trials):
    note = topics[r["year"]][r["topic"]][:700]
    trial = render_trial(trials[r["nct_id"]])[:1800]
    ans = json.dumps(r.get("output"), ensure_ascii=False)[:900]
    return f"--- CASE\nPATIENT: {note}\n{trial}\nMODEL ANSWER: {ans}\nPHYSICIANS: {r['gold']}\n"


def dev_f1(tag):
    rows = [json.loads(l) for l in open(ROOT / f"data/runs/{tag}_dev.jsonl")]
    return macro_f1(rows), len(rows)


def run_dev(tag, rules_file, a):
    cmd = [sys.executable, str(ROOT / "scripts/run_model.py"), "--split", "dev", "--model", STUDENT,
           "--system", "student", "--thinking", a.thinking, "--tag", tag, "--budget", str(a.budget)]
    if a.fewshot:
        cmd += ["--fewshot", str(a.fewshot)]
    if rules_file:
        cmd += ["--rules-file", rules_file]
    subprocess.run(cmd, check=True, cwd=ROOT)
    return dev_f1(tag)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--errors-run", required=True, help="Super VL run on 2021 training patients")
    ap.add_argument("--candidates", type=int, default=3)
    ap.add_argument("--per-candidate", type=int, default=20)
    ap.add_argument("--fewshot", type=int, default=2, help="score candidates in the same setup they will be used in")
    ap.add_argument("--thinking", default="off")
    ap.add_argument("--budget", type=float, default=2.0, help="USD cap per dev run")
    a = ap.parse_args()

    load_env()
    from openai import OpenAI
    client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])
    topics = json.loads((ROOT / "data/topics.json").read_text())
    trials = {}
    for line in open(ROOT / "data/trials.jsonl"):
        t = json.loads(line)
        trials[t["nct_id"]] = t
    rows = [json.loads(l) for l in open(ROOT / a.errors_run)]
    errors = [r for r in rows if r.get("pred") != r["gold"]]
    print(f"{len(errors)} mistakes out of {len(rows)} training answers")
    if not errors:
        sys.exit("no mistakes to learn from")

    base_f1, n = run_dev("rules_base", "", a)
    print(f"dev baseline (no rules): macro-F1 {base_f1:.3f} on {n} pairs")
    best = ("", base_f1)
    for i in range(a.candidates):
        batch = random.Random(i).sample(errors, min(a.per_candidate, len(errors)))
        prompt = ASK + "\n".join(case_block(r, topics, trials) for r in batch)
        resp = client.chat.completions.create(model=TEACHER, temperature=0.4 + 0.2 * i, max_tokens=6000,
                                              messages=[{"role": "user", "content": prompt}],
                                              extra_body={"chat_template_kwargs": {"thinking": True}})
        rules = (resp.choices[0].message.content or "").strip()
        path = f"data/rules_cand{i}.txt"
        (ROOT / path).write_text(rules + "\n")
        f1, _ = run_dev(f"rules_cand{i}", path, a)
        print(f"candidate {i}: dev macro-F1 {f1:.3f} ({f1 - base_f1:+.3f})")
        if f1 > best[1]:
            best = (rules, f1)
    (ROOT / "data/rules.txt").write_text(best[0] + ("\n" if best[0] else ""))
    print("kept:", "none (no candidate beat the baseline)" if not best[0] else f"best candidate, dev macro-F1 {best[1]:.3f}",
          "-> data/rules.txt")


if __name__ == "__main__":
    main()
