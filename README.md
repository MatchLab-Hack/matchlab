# Teaching Nemotron 3.5 Super VL to screen patients for clinical trials

> **Today (12:15): training the specialist** (Qwen3-Nemotron-32B via `from_checkpoint`, DeepSeek V4.1 Flash as teacher). Decisions, prices and run order: top of [docs/PLAN.md](docs/PLAN.md). Serving comes later.
> **How we got around "Nemotron can't be trained on Token Factory"**, with raw evidence: [docs/JOURNEY.md](docs/JOURNEY.md).

NVIDIA **Nemotron 3.5 Super VL** reads a patient note and a clinical trial, checks every eligibility criterion, and labels
the pair `eligible`, `excluded` or `not_relevant`. Its weights can't be trained on Nebius Token Factory, so we keep the
model as NVIDIA ships it and **train the three layers around it**, with **DeepSeek V4.1 Flash as teacher** and physician
judgments (TREC Clinical Trials 2021) as ground truth:

1. **Example bank**: DeepSeek's answers that agree with the physicians, retrieved per case and shown to Super VL.
2. **Learned rules**: DeepSeek reads Super VL's mistakes and writes rules; only rules that improve held-out patients are kept.
3. **Decision head**: a small model fit on physician labels turns Super VL's per-criterion verdicts into the final label.

Everything is measured on TREC 2022 patients that no layer ever saw. Design, evidence and run order: [docs/PLAN.md](docs/PLAN.md).
This repo is the one training track for MatchLab ([MatchLab-Hack/matchlab](https://github.com/MatchLab-Hack/matchlab)); `training/` there is documentation only and links here.

## Why Super VL is not fine-tuned
Checked on 2026-12-02: Token Factory marks fine-tuning as not available for Nemotron 3 / 3.5, and the organiser confirmed it.
The `from_checkpoint` trick that works for NVIDIA's Qwen3-Nemotron-32B (same architecture as the trainable Qwen3-32B)
can't be repeated, because Super VL's architecture (`NemotronH_Omni_Reasoning_V3`, hybrid Mamba-Transformer MoE + vision)
has no trainable twin there. Speculator training doesn't list it either. The weight-training route stays in the repo as
the roadmap track (below).

## Status
| Step | State |
|---|---|
| Data: 3,935 + 300 trials parsed from the 2021 ClinicalTrials.gov snapshot; splits by patient | Done |
| Shared test set `matchlab300` (300 pairs, 50 patients, 2022), leak check clean | Done |
| Teacher runner, example bank + retrieval, rule learner, decision head, evaluator | Done, tested offline with synthetic data |
| Teacher run, Super VL runs, rule learning, test runs | Not run (about $10–15 total) |
| Roadmap: `from_checkpoint` probe for Qwen3-Nemotron-32B | Run once; job reached `running` but would not cancel (Known issues) |

## Test sets
Headline first, so our numbers sit on the same scale as every model on the MatchLab /eval leaderboard:

| Set | Content | Role |
|---|---|---|
| `matchlab300` (`--testset matchlab300`) | 300 pairs, all 50 TREC CT 2022 patients, 100/100/100, live ClinicalTrials.gov text, from `data/test/trec2022_300.jsonl` in MatchLab-Hack/matchlab | **Headline**, shared by every model |
| `shared` (`--split shared`, `data/pairs_shared.jsonl`) | the same 300 pairs with trial text from the 2021 snapshot the physicians judged | Check that the live-text drift doesn't move the result |
| `test` (`--split test`) | 450 pairs, 15 TREC CT 2022 patients, 150 per label | Ranking (NDCG@10) |

`trialmatch/testsets.py` reads matchlab300 from `--testset-path` / `MATCHLAB300_PATH`, else `data/cache/trec2022_300.jsonl`,
else downloads it from the private matchlab repo with the GitHub CLI. It refuses a file that is not exactly 300 / 50 / 100-100-100.

Leak check: `scripts/leak_check.py` compares every training and validation file against the matchlab300 patients and all
TREC 2022 topics (patient id, normalised note text, 8-word near-copies) and exits 1 on any overlap. Current result: clean.

## Run (order and costs in docs/PLAN.md)
```sh
python3 -m venv .venv && .venv/bin/pip install openai numpy
echo "NEBIUS_API_KEY=..." > .env                      # never commit this file
VL=nvidia/Nemotron-3.5-Super-VL
STUDENT="--model $VL --system student --thinking off"

# teach: teacher run, example bank, Super VL mistakes, learned rules, Super VL taught (for the decision head)
.venv/bin/python scripts/run_model.py --split train --limit 1200 --tag teacher --retry-misses --budget 6
.venv/bin/python scripts/build_bank.py
.venv/bin/python scripts/leak_check.py
eval .venv/bin/python scripts/run_model.py --split train --limit 300 $STUDENT --fewshot 2 --tag vl_fs --budget 2
.venv/bin/python scripts/learn_rules.py --errors-run data/runs/vl_fs_train.jsonl --budget 1
eval .venv/bin/python scripts/run_model.py --split train --limit 300 $STUDENT --fewshot 2 --rules-file data/rules.txt --tag vl_taught --budget 2

# measure on unseen 2022 patients: plain, + examples, + examples + rules, + decision head, then baselines
eval .venv/bin/python scripts/run_model.py --testset matchlab300 $STUDENT --tag vl_plain --budget 2
eval .venv/bin/python scripts/run_model.py --testset matchlab300 $STUDENT --fewshot 2 --tag vl_fs --budget 2
eval .venv/bin/python scripts/run_model.py --testset matchlab300 $STUDENT --fewshot 2 --rules-file data/rules.txt --tag vl_taught --budget 2
.venv/bin/python scripts/fit_head.py --train-run data/runs/vl_taught_train.jsonl --apply data/runs/vl_taught_matchlab300.jsonl
.venv/bin/python scripts/run_model.py --testset matchlab300 --system student --thinking off --model moonshotai/Kimi-K3.1-Pro --tag kimi --budget 5
.venv/bin/python scripts/evaluate.py data/runs/*_matchlab300.jsonl

# offline checks (no network, no credits)
.venv/bin/python -m unittest discover -s tests -v
```

## Files
| Path | What |
|---|---|
| `trialmatch/core.py` | trial parsing, criteria numbering, prompts, strict output validator |
| `trialmatch/learned.py` | example bank (BM25), prompt builder, decision head |
| `trialmatch/testsets.py` | loader for the shared matchlab300 set |
| `scripts/run_model.py` | any Token Factory model over a split or test set; disk cache, prompt-cache ordering, budget cap |
| `scripts/build_bank.py`, `learn_rules.py`, `fit_head.py` | the three learned layers |
| `scripts/evaluate.py` | accuracy, macro-F1, NDCG@10, valid-JSON rate, latency, $ per screened patient; one table per test set |
| `scripts/leak_check.py` | no 2022 patient in any training or tuning file |
| `scripts/build_data.py`, `import_shared_test.py` | data from TREC + the 2021 snapshot |
| `scripts/test_nemotron_ft.py`, `train_nemotron.py`, `build_sft.py`, `cancel_job.py` | roadmap: LoRA of Qwen3-Nemotron-32B via `from_checkpoint` |

## Roadmap: weight training (Qwen3-Nemotron-32B)
Token Factory names `Qwen/Qwen3-32B` as base and loads `nvidia/Qwen3-Nemotron-32B-RLBFF` via
`from_checkpoint: {"type": "hf", "repo": ...}`. `scripts/test_nemotron_ft.py` is the 20-row probe;
`scripts/train_nemotron.py` launches the real run (dry run by default, `--go` spends credits).
Serving the result needs a **dedicated endpoint with custom weights** (beta, Nebius support unlocks it per account);
then `run_model.py --testset matchlab300 --system student --base-url <endpoint> --model <deployed name>` scores it on the same set.

## Known issues
- **Cancel returns 200 but the job keeps running.** Probe job `ftjob-44018ec9...` still showed `running` (0 trained tokens)
  after three successful cancel calls. `scripts/cancel_job.py` and `scripts/test_nemotron_ft.py` poll for up to 3 minutes
  after a cancel and warn loudly (exit 3) if it has not stopped. Then cancel it in the Token Factory console
  (Fine-tuning, the job, Cancel), and contact Nebius support if it still does not stop.

## Data sources
TREC Clinical Trials 2021/2022 topics and qrels (trec.nist.gov), ClinicalTrials.gov snapshot of 2021-04-27.
`data/raw/` (1.7 GB) is not committed; `scripts/build_data.py` rebuilds everything from it.
