"""Build the pitch results table from every matchlab300 run: docs/RESULTS.md and docs/results.json.

  python scripts/results_table.py                       # reads data/runs/*_matchlab300.jsonl + data/runs/models.json
  python scripts/results_table.py --runs-dir /path/to/data/runs --out-dir docs

All numbers come from scripts/evaluate.py (same definitions; see its docstring). $ uses PRICES in scripts/run_model.py.
Models we plan to score but have no finished run for yet appear as "pending". results.json is the machine-readable
copy for the MatchLab /eval page.
"""
import argparse
import datetime as dt
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts import evaluate as ev  # noqa: E402

TESTSET = "matchlab300"
EXPECTED_N = 300
DISPLAY = {
    "nvidia/Nemotron-3.5-Super-VL": "Nemotron 3.5 Super VL",
    "nvidia/Nemotron-3_5-Lightning": "Nemotron 3.5 Lightning",
    "Qwen/Qwen3-30B-A3B-Instruct-2507": "Qwen3-30B-A3B Instruct",
    "deepseek-ai/DeepSeek-V4.1-Flash-1017": "DeepSeek V4.1 Flash (teacher)",
    "moonshotai/Kimi-K3.1-Pro": "Kimi K3.1 Pro",
    "zai-org/GLM-5.4": "GLM-5.4",
    "nvidia/Nemotron-3-Ultra-550b-a55b": "Nemotron 3 Ultra",
}
TEACHER = "deepseek-ai/DeepSeek-V4.1-Flash-1017"
# Served on our own Modal vLLM: the model id there is "base" or "trialmatch", so rows are named by run tag.
TAG_NAMES = {
    "qwen32_base": "Qwen3-32B, untrained (same prompt)",
    "qwen32_w1": "Qwen3-32B + TrialMatch LoRA, wave 1",
    "qwen32_w1_modal": "Qwen3-32B + TrialMatch LoRA, wave 1 (trained on Modal)",
    "gpt62sol": "GPT-6.2 Sol (OpenAI, reasoning low)",
    "gpt62solhigh": "GPT-6.2 Sol (OpenAI, reasoning high)",
    "gpt62hc": "GPT-6.2 Sol Healthcare (OpenAI, reasoning low)",
    "qwen32_w2_lp": "Qwen3-32B + TrialMatch LoRA, wave 2 (shipped)",
    "qwen32_w1_lp": "Qwen3-32B + TrialMatch LoRA, wave 1 (rescored side by side)",
    "qwen32_w2": "Qwen3-32B + TrialMatch LoRA, wave 2",
    "deepseek": "DeepSeek V4.1 Flash (teacher, thinking off)",
}
SPECIALIST = TAG_NAMES["qwen32_w2"]


def is_specialist(tag, model):
    return tag.startswith("qwen32_w")


# Rows that must appear even before their run exists: (name, model id, matcher)
PLANNED = [
    (TAG_NAMES["qwen32_w1"], "Qwen/Qwen3-32B + LoRA (wave 1)", lambda tag, model: tag.startswith("qwen32_w1")),
    (TAG_NAMES["qwen32_w2"], "Qwen/Qwen3-32B + LoRA (wave 2)", lambda tag, model: tag.startswith("qwen32_w2")),
    (TAG_NAMES["qwen32_base"], "Qwen/Qwen3-32B", lambda tag, model: tag == "qwen32_base"),
]


def name_for(tag, model, same_model_count):
    if tag in TAG_NAMES:
        return TAG_NAMES[tag]
    name = DISPLAY.get(model, model or tag)
    return f"{name} [{tag}]" if same_model_count > 1 else name


def build(runs_dir):
    runs_dir = Path(runs_dir)
    models = ev.load_models(runs_dir)
    files = sorted(runs_dir.glob(f"*_{TESTSET}.jsonl"))
    loaded = []
    for f in files:
        rows = [json.loads(line) for line in f.read_text().splitlines() if line.strip()]
        if rows:
            tag = ev.tag_of(f)
            loaded.append((f, tag, models.get(tag, ""), rows))
    per_model = {}
    for _, _, model, _ in loaded:
        per_model[model] = per_model.get(model, 0) + 1
    out = []
    for f, tag, model, rows in loaded:
        m = ev.metrics(rows, model)
        out.append({"name": name_for(tag, model, per_model[model]), "tag": tag, "model": model or None,
                    "status": "done" if len(rows) == EXPECTED_N else "partial", "run_file": f.name, **m})
    out.sort(key=lambda r: (r["status"] != "done", -r["accuracy"]))
    for name, model, match in PLANNED:
        if not any(match(r["tag"], r["model"] or "") for r in out):
            out.append({"name": name, "tag": None, "model": model, "status": "pending", "n": 0})
    return {
        "testset": TESTSET,
        "testset_note": "Shared 300-pair TREC CT 2022 set from MatchLab-Hack/matchlab: 50 unseen patients x 6 trials, "
                        "100 eligible / 100 excluded / 100 not relevant, labelled by physicians.",
        "generated_at": dt.datetime.now().astimezone().isoformat(timespec="seconds"),
        "bootstrap": {"resamples": ev.B_RESAMPLES, "seed": ev.SEED, "headline_ci": "patients"},
        "trials_per_patient_for_cost": 500,
        "rows": out,
    }


def _pct(x, digits=1):
    return "n/a" if x is None else f"{x * 100:.{digits}f}%"


def _ci(lo_hi):
    return "" if not lo_hi else f" ({lo_hi[0] * 100:.1f}-{lo_hi[1] * 100:.1f})"


def markdown(res):
    lines = [
        "# TrialMatch results: matchlab300",
        "",
        f"Generated {res['generated_at']} by `scripts/results_table.py` from `data/runs/*_{TESTSET}.jsonl`. "
        "Do not edit by hand; rerun the script.",
        "",
        res["testset_note"],
        "",
        "| Model | Accuracy (95% CI) | Macro-F1 | Valid JSON | Dangerous errors | $ per screened patient | Mean latency |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in res["rows"]:
        if r["status"] == "pending":
            lines.append(f"| {r['name']} | pending | pending | pending | pending | pending | pending |")
            continue
        flag = "" if r["status"] == "done" else f" (partial: {r['n']}/{EXPECTED_N})"
        usd = "n/a" if r["usd_per_patient_500_trials"] is None else f"${r['usd_per_patient_500_trials']:.3f}"
        lat = "n/a" if r["mean_latency_s"] is None else f"{r['mean_latency_s']:.1f} s"
        lines.append(
            f"| {r['name']}{flag} | **{_pct(r['accuracy'])}**{_ci(r['accuracy_ci95_patients'] or r['accuracy_ci95_pairs'])} "
            f"| {r['macro_f1']:.3f} | {_pct(r['valid_rate'], 0)} "
            f"| {_pct(r['dangerous_rate'], 0)} ({r['dangerous_count']}/{r['gold_excluded']}) | {usd} | {lat} |")
    lines += [
        "",
        "## Detail",
        "",
        "| Model | Run | n | Acc. 95% CI, by pair | Macro-F1 95% CI, by patient | Strict acc. | NDCG@10 | No label | Acc. at 90 / 80 / 70% coverage |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    for r in res["rows"]:
        if r["status"] == "pending":
            continue
        cov = r["coverage_accuracy"]
        cov_s = " / ".join(_pct(cov[k], 0) for k in ("90%", "80%", "70%")) if cov else "n/a (no confidence yet)"
        f1ci = r["macro_f1_ci95_patients"] or r["macro_f1_ci95_pairs"]
        lines.append(
            f"| {r['name']} | `{r['tag']}` | {r['n']} | {_ci(r['accuracy_ci95_pairs']).strip(' ()')} "
            f"| {f1ci[0]:.3f}-{f1ci[1]:.3f} | {_pct(r['strict_accuracy'])} "
            f"| {'n/a' if r['ndcg10'] is None else format(r['ndcg10'], '.3f')} | {r['no_prediction']} | {cov_s} |")
    lines += [
        "",
        "## How to read this",
        "",
        "- **Accuracy**: the model's label agrees with the physicians'. A row without a usable label (unparseable output, "
        "API error) counts as wrong. Chance is 33%: the set is balanced 100/100/100.",
        f"- **95% CI**: percentile bootstrap, {ev.B_RESAMPLES:,} resamples, seed {ev.SEED}, resampling whole patients "
        "(each patient's 6 pairs move together, which is more honest than resampling pairs). Overlapping intervals "
        "mean the difference is not established on 300 pairs.",
        "- **Valid JSON**: the output passes our strict check (parses, per-criterion ids match the trial, label "
        "consistent with the verdicts). A row can fail this and still carry a usable label; **strict accuracy** counts "
        "only rows that are both valid and right.",
        "- **Dangerous errors**: the physicians say *excluded* (an exclusion criterion applies, the patient must not be "
        "enrolled) and the model says *eligible*. Share of the 100 gold-excluded pairs, with the count.",
        "- **$ per screened patient**: mean token cost per pair x 500 candidate trials, at the list prices in "
        "`scripts/run_model.py` (n/a where no price is known, e.g. the LoRA specialist until it is served).",
        "- **Mean latency**: one request, as measured when the run was made (cached re-runs keep the original time).",
        "- **Coverage**: accuracy on the share of pairs the model decides alone when its least confident pairs go to "
        "the nurse. Needs a per-row confidence (label-token logprob from the served specialist, or self-consistency "
        "vote share for API models); n/a until runs record one.",
        "- **pending**: planned, no finished matchlab300 run yet.",
        "",
    ]
    return "\n".join(lines)


def write(res, out_dir):
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    (out_dir / "RESULTS.md").write_text(markdown(res))
    (out_dir / "results.json").write_text(json.dumps(res, indent=1) + "\n")


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--runs-dir", default=str(ROOT / "data/runs"))
    ap.add_argument("--out-dir", default=str(ROOT / "docs"))
    a = ap.parse_args()
    res = build(a.runs_dir)
    write(res, a.out_dir)
    done = sum(r["status"] != "pending" for r in res["rows"])
    print(f"wrote {Path(a.out_dir) / 'RESULTS.md'} and results.json: {done} run(s), "
          f"{len(res['rows']) - done} pending")


if __name__ == "__main__":
    main()
