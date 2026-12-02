# TrialMatch results: matchlab300

Generated 2026-12-02T14:16:03+01:00 by `scripts/results_table.py` from `data/runs/*_matchlab300.jsonl`. Do not edit by hand; rerun the script.

Shared 300-pair TREC CT 2022 set from MatchLab-Hack/matchlab: 50 unseen patients x 6 trials, 100 eligible / 100 excluded / 100 not relevant, labelled by physicians.

| Model | Accuracy (95% CI) | Macro-F1 | Valid JSON | Dangerous errors | $ per screened patient | Mean latency |
|---|---|---|---|---|---|---|
| DeepSeek V4.1 Flash (teacher, thinking off) | **70.7%** (65.3-75.7) | 0.697 | 84% | 28% (28/100) | $0.291 | 6.1 s |
| Qwen3-30B-A3B Instruct | **66.7%** (61.0-72.7) | 0.658 | 65% | 30% (30/100) | $0.082 | 6.6 s |
| Qwen3-32B + TrialMatch LoRA, wave 1 (trained on Modal) | **66.0%** (61.0-70.7) | 0.641 | 96% | 39% (39/100) | n/a | 30.6 s |
| Qwen3-32B, untrained (same prompt) | **64.7%** (59.3-70.0) | 0.639 | 56% | 16% (16/100) | n/a | 14.0 s |
| Nemotron 3.5 Super VL | **64.0%** (58.0-69.7) | 0.642 | 76% | 13% (13/100) | $0.274 | 1.4 s |
| Nemotron 3.5 Lightning | **56.3%** (51.3-61.7) | 0.563 | 40% | 12% (12/100) | $0.055 | 2.6 s |
| Qwen3-32B + TrialMatch LoRA, wave 2 | pending | pending | pending | pending | pending | pending |

## Detail

| Model | Run | n | Acc. 95% CI, by pair | Macro-F1 95% CI, by patient | Strict acc. | NDCG@10 | No label | Acc. at 90 / 80 / 70% coverage |
|---|---|---|---|---|---|---|---|---|
| DeepSeek V4.1 Flash (teacher, thinking off) | `deepseek` | 300 | 65.7-75.7 | 0.643-0.749 | 59.7% | 0.938 | 0 | n/a (no confidence yet) |
| Qwen3-30B-A3B Instruct | `qwen30b` | 300 | 61.7-72.0 | 0.598-0.718 | 43.3% | 0.929 | 0 | n/a (no confidence yet) |
| Qwen3-32B + TrialMatch LoRA, wave 1 (trained on Modal) | `qwen32_w1_modal` | 300 | 61.0-71.3 | 0.589-0.691 | 64.3% | 0.919 | 0 | n/a (no confidence yet) |
| Qwen3-32B, untrained (same prompt) | `qwen32_base` | 300 | 59.0-69.7 | 0.584-0.695 | 33.7% | 0.906 | 0 | n/a (no confidence yet) |
| Nemotron 3.5 Super VL | `vl_plain` | 300 | 58.7-69.3 | 0.580-0.700 | 51.3% | 0.924 | 0 | n/a (no confidence yet) |
| Nemotron 3.5 Lightning | `lightning` | 300 | 50.7-62.3 | 0.510-0.618 | 18.0% | 0.902 | 2 | n/a (no confidence yet) |

## How to read this

- **Accuracy**: the model's label agrees with the physicians'. A row without a usable label (unparseable output, API error) counts as wrong. Chance is 33%: the set is balanced 100/100/100.
- **95% CI**: percentile bootstrap, 2,000 resamples, seed 0, resampling whole patients (each patient's 6 pairs move together, which is more honest than resampling pairs). Overlapping intervals mean the difference is not established on 300 pairs.
- **Valid JSON**: the output passes our strict check (parses, per-criterion ids match the trial, label consistent with the verdicts). A row can fail this and still carry a usable label; **strict accuracy** counts only rows that are both valid and right.
- **Dangerous errors**: the physicians say *excluded* (an exclusion criterion applies, the patient must not be enrolled) and the model says *eligible*. Share of the 100 gold-excluded pairs, with the count.
- **$ per screened patient**: mean token cost per pair x 500 candidate trials, at the list prices in `scripts/run_model.py` (n/a where no price is known, e.g. the LoRA specialist until it is served).
- **Mean latency**: one request, as measured when the run was made (cached re-runs keep the original time).
- **Coverage**: accuracy on the share of pairs the model decides alone when its least confident pairs go to the nurse. Needs a per-row confidence (label-token logprob from the served specialist, or self-consistency vote share for API models); n/a until runs record one.
- **pending**: planned, no finished matchlab300 run yet.
