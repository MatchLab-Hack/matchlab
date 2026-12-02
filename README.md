# Teaching Nemotron 3.5 Super VL to screen patients for clinical trials

NVIDIA **Nemotron 3.5 Super VL** reads a patient note and a clinical trial, checks every eligibility criterion, and labels
the pair `eligible`, `excluded` or `not_relevant`. Its weights can't be trained on Nebius Token Factory, so we keep the
model as NVIDIA ships it and **train the three layers around it**, with **DeepSeek V4.1 Flash as teacher** and physician
judgments (TREC Clinical Trials 2021) as ground truth:

1. **Example bank**: DeepSeek's answers that agree with the physicians, retrieved per case and shown to Super VL.
2. **Learned rules**: DeepSeek reads Super VL's mistakes and writes rules; only rules that improve held-out patients are kept.
3. **Decision head**: a small model fit on physician labels turns Super VL's per-criterion verdicts into the final label.

Everything is measured on TREC 2022 patients that no layer ever saw. Design, evidence and run order: [docs/PLAN.md](docs/PLAN.md).

## Why Super VL is not fine-tuned
Checked on 2026-12-02: Token Factory marks fine-tuning as not available for Nemotron 3 / 3.5, and the organiser confirmed it.
The `from_checkpoint` trick that works for NVIDIA's Qwen3-Nemotron-32B (same architecture as the trainable Qwen3-32B)
can't be repeated, because Super VL's architecture (`NemotronH_Omni_Reasoning_V3`, hybrid Mamba-Transformer MoE + vision)
has no trainable twin there. Speculator training doesn't list it either. The weight-training route stays in the repo as
the roadmap track (see below).

## Status
| Step | State |
|---|---|
| Data: 3,935 + 300 trials parsed from the 2021 ClinicalTrials.gov snapshot; splits by patient | Done |
| Shared test set with the MatchLab team: 300 pairs, 50 patients (2022) | Done (`data/pairs_shared.jsonl`) |
| Teacher runner, example bank + retrieval, rule learner, decision head, evaluator | Done, tested offline with synthetic data |
| Teacher run, Super VL runs, rule learning, test runs | Not run (about $10–15 total) |

## Run (order and costs in docs/PLAN.md)
```sh
python3 -m venv .venv && .venv/bin/pip install openai numpy
echo "NEBIUS_API_KEY=..." > .env                      # never commit this file
VL=nvidia/Nemotron-3.5-Super-VL

.venv/bin/python scripts/run_model.py --split train --limit 1200 --tag teacher --retry-misses --budget 6
.venv/bin/python scripts/build_bank.py
.venv/bin/python scripts/run_model.py --split train --limit 300 --model $VL --system student --thinking off --fewshot 2 --tag vl_fs --budget 2
.venv/bin/python scripts/learn_rules.py --errors-run data/runs/vl_fs_train.jsonl --budget 1
.venv/bin/python scripts/run_model.py --split train --limit 300 --model $VL --system student --thinking off --fewshot 2 --rules-file data/rules.txt --tag vl_taught --budget 2

RUN=".venv/bin/python scripts/run_model.py --split shared --model $VL --system student --thinking off --budget 2"
eval $RUN --tag vl_plain
eval $RUN --tag vl_fs --fewshot 2
eval $RUN --tag vl_taught --fewshot 2 --rules-file data/rules.txt
.venv/bin/python scripts/fit_head.py --train-run data/runs/vl_taught_train.jsonl --apply data/runs/vl_taught_shared.jsonl
.venv/bin/python scripts/evaluate.py data/runs/*_shared.jsonl
```

## Files
| Path | What |
|---|---|
| `trialmatch/core.py` | trial parsing, criteria numbering, prompts, strict output validator |
| `trialmatch/learned.py` | example bank (BM25), prompt builder, decision head |
| `scripts/run_model.py` | any Token Factory model over a split; disk cache, prompt-cache ordering, budget cap |
| `scripts/build_bank.py`, `learn_rules.py`, `fit_head.py` | the three learned layers |
| `scripts/evaluate.py` | accuracy, macro-F1, NDCG@10, valid-JSON rate, latency, $ per screened patient |
| `scripts/build_data.py`, `import_shared_test.py` | data from TREC + the 2021 snapshot |
| `scripts/test_nemotron_ft.py`, `train_nemotron.py`, `build_sft.py` | roadmap: LoRA of Qwen3-Nemotron-32B via `from_checkpoint` |

## Data
TREC Clinical Trials 2021/2022 topics and qrels (trec.nist.gov), ClinicalTrials.gov snapshot of 2021-04-27.
`data/raw/` (1.7 GB) is not committed; `scripts/build_data.py` rebuilds everything from it.
