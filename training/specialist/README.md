# TrialMatch specialist: a 32B open model that screens patients for clinical trials

A Qwen3-32B LoRA, trained today on answers from DeepSeek V4.1 Flash that agree with physicians (TREC Clinical Trials
2021), reads a patient note and a trial and returns `eligible`, `excluded` or `not_relevant` with a per-criterion check
and its own confidence. Every number below is on **matchlab300**: 300 pairs, 50 TREC 2022 patients the model never saw,
the same set as the MatchLab /eval leaderboard.

## What it does well

| | Untrained Qwen3-32B | **TrialMatch specialist** |
|---|---|---|
| Answers you can use (valid, checkable JSON) | 56% | **97.7%** |
| Right *and* usable | 33.7% | **63.7%** (nearly 2x) |
| Knows when it's unsure: accuracy on its 70% most confident pairs | n/a | **72%** |

- **Combined with open models it gets safer.** The specialist's confidence plus DeepSeek, Nemotron Super VL and Nemotron
  Ultra: **71.0%** accuracy (95% CI 65.0-76.3) and dangerous errors (a patient the physicians excluded, called eligible)
  down from 33 to **19 in 100**. The rule was fixed on 2021 patients before the 2022 set was scored.
- **Wave 2 was built for safety and delivered it**: 46 of 100 excluded patients caught instead of 36, dangerous errors
  40 -> 33, at the same accuracy.
- **End-to-end pipeline in one day**: ~13,000 teacher calls filtered against physicians -> 4,538 training rows -> LoRA
  trained in 16 minutes on 4x H200 (Modal) -> served on vLLM with label-token confidence -> scored with patient-level
  bootstrap CIs.
- **Measured honestly**: patient-level splits, a leak check, every rule picked on dev only, and our own scoring bug
  found and fixed in the open ([JOURNEY](docs/JOURNEY.md)).

## Where it stands
Claude Opus 5.5 scores 75.7% on the same set and MatchLab's frozen Nemotron vote 74.7%; our combined vote is 71.0%
and the specialist alone 65.3%, level with the frontier GPT-6.2 Sol (66-68%). Full table with every run:
[docs/RESULTS.md](docs/RESULTS.md).

## Read more
- [docs/RESULTS.md](docs/RESULTS.md): every model on matchlab300 and dev, with CIs
- [docs/JOURNEY.md](docs/JOURNEY.md): how we got here, including why training moved from Token Factory to Modal
- [docs/PLAN.md](docs/PLAN.md): timestamped log of every run, job id and cost
- [serve/](serve/) and [docs/SPECIALIST_HOOKUP.md](docs/SPECIALIST_HOOKUP.md): serving on Modal and plugging into MatchLab
- Reproduce: `scripts/modal_train.py` (train), `scripts/score_ab.sh` (score), `scripts/final_vote.py` (combine)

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
