# TrialMatch results: matchlab300

Generated 2026-12-02T14:50:20+01:00 by `scripts/results_table.py` from `data/runs/*_matchlab300.jsonl`. Do not edit by hand; rerun the script.

Shared 300-pair TREC CT 2022 set from MatchLab-Hack/matchlab: 50 unseen patients x 6 trials, 100 eligible / 100 excluded / 100 not relevant, labelled by physicians.

| Model | Accuracy (95% CI) | Macro-F1 | Valid JSON | Dangerous errors | $ per screened patient | Mean latency |
|---|---|---|---|---|---|---|
| DeepSeek V4.1 Flash (teacher) [deepseek_s1] | **71.0%** (66.3-76.0) | 0.703 | 83% | 22% (22/100) | $0.235 | 6.3 s |
| DeepSeek V4.1 Flash (teacher) [deepseek_s4] | **71.0%** (66.0-76.0) | 0.703 | 82% | 22% (22/100) | $0.224 | 6.0 s |
| DeepSeek V4.1 Flash (teacher, thinking off) | **70.7%** (65.3-75.7) | 0.697 | 84% | 28% (28/100) | $0.291 | 6.1 s |
| DeepSeek V4.1 Flash (teacher) [deepseek_s3] | **70.0%** (65.0-75.0) | 0.692 | 84% | 23% (23/100) | $0.261 | 5.6 s |
| DeepSeek V4.1 Flash (teacher) [deepseek_s2] | **69.7%** (65.0-74.3) | 0.689 | 82% | 26% (26/100) | $0.239 | 5.5 s |
| DeepSeek V4.1 Flash (teacher) [deepseek_think] | **69.7%** (64.3-75.0) | 0.694 | 94% | 19% (19/100) | $1.865 | 43.3 s |
| GPT-6.2 Sol Healthcare (OpenAI, reasoning low) | **68.3%** (62.7-73.7) | 0.674 | 97% | 25% (25/100) | $3.767 | 6.8 s |
| GPT-6.2 Sol (OpenAI, reasoning low) | **67.7%** (62.3-72.7) | 0.663 | 97% | 27% (27/100) | $2.723 | 7.0 s |
| Qwen3-30B-A3B Instruct | **66.7%** (61.0-72.7) | 0.658 | 65% | 30% (30/100) | $0.082 | 6.6 s |
| GPT-6.2 Sol (OpenAI, reasoning high) | **66.3%** (61.0-72.0) | 0.653 | 97% | 24% (24/100) | $4.178 | 13.4 s |
| Qwen3-32B + TrialMatch LoRA, wave 1 (trained on Modal) | **66.0%** (61.0-70.7) | 0.641 | 96% | 39% (39/100) | n/a | 30.6 s |
| Qwen3-32B + TrialMatch LoRA, wave 2 (shipped) | **65.3%** (60.0-70.7) | 0.649 | 98% | 33% (33/100) | n/a | 34.8 s |
| Qwen3-32B + TrialMatch LoRA, wave 1 (rescored side by side) | **65.0%** (60.0-70.0) | 0.632 | 97% | 40% (40/100) | n/a | 35.0 s |
| Qwen3-32B, untrained (same prompt) | **64.7%** (59.3-70.0) | 0.639 | 56% | 16% (16/100) | n/a | 14.0 s |
| Nemotron 3 Ultra | **64.0%** (58.3-69.3) | 0.636 | 65% | 15% (15/100) | $0.881 | 3.1 s |
| Nemotron 3.5 Super VL | **64.0%** (58.0-69.7) | 0.642 | 76% | 13% (13/100) | $0.274 | 1.4 s |
| DeepSeek V4.1 Flash (teacher) [teacherblind] | **61.0%** (55.3-66.3) | 0.642 | 82% | 15% (15/100) | $1.801 | 40.8 s |
| Nemotron 3.5 Lightning | **56.3%** (51.3-61.7) | 0.563 | 40% | 12% (12/100) | $0.055 | 2.6 s |
| nvidia/nemotron-3-super-120b-a12b | **56.3%** (50.7-62.0) | 0.548 | 6% | 11% (11/100) | n/a | 2.0 s |
| nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B | **44.0%** (39.7-48.3) | 0.396 | 27% | 55% (55/100) | n/a | 2.0 s |

## Detail

| Model | Run | n | Acc. 95% CI, by pair | Macro-F1 95% CI, by patient | Strict acc. | NDCG@10 | No label | Acc. at 90 / 80 / 70% coverage |
|---|---|---|---|---|---|---|---|---|
| DeepSeek V4.1 Flash (teacher) [deepseek_s1] | `deepseek_s1` | 300 | 65.7-76.0 | 0.653-0.755 | 58.7% | 0.939 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher) [deepseek_s4] | `deepseek_s4` | 300 | 66.0-76.0 | 0.649-0.754 | 58.3% | 0.943 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher, thinking off) | `deepseek` | 300 | 66.0-76.0 | 0.643-0.749 | 59.7% | 0.939 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher) [deepseek_s3] | `deepseek_s3` | 300 | 64.7-75.3 | 0.640-0.744 | 58.3% | 0.941 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher) [deepseek_s2] | `deepseek_s2` | 300 | 64.3-74.7 | 0.641-0.738 | 57.3% | 0.932 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher) [deepseek_think] | `deepseek_think` | 300 | 64.7-75.0 | 0.637-0.747 | 66.3% | 0.934 | 3 | n/a (no confidence yet) |
| GPT-6.2 Sol Healthcare (OpenAI, reasoning low) | `gpt62hc` | 300 | 63.0-73.7 | 0.612-0.730 | 66.0% | 0.932 | 0 | n/a (no confidence yet) |
| GPT-6.2 Sol (OpenAI, reasoning low) | `gpt62sol` | 300 | 62.3-72.7 | 0.604-0.716 | 65.3% | 0.932 | 0 | n/a (no confidence yet) |
| Qwen3-30B-A3B Instruct | `qwen30b` | 300 | 61.0-71.7 | 0.598-0.718 | 43.3% | 0.936 | 0 | n/a (no confidence yet) |
| GPT-6.2 Sol (OpenAI, reasoning high) | `gpt62solhigh` | 300 | 61.0-71.3 | 0.596-0.710 | 64.3% | 0.916 | 0 | n/a (no confidence yet) |
| Qwen3-32B + TrialMatch LoRA, wave 1 (trained on Modal) | `qwen32_w1_modal` | 300 | 61.0-71.3 | 0.589-0.691 | 64.3% | 0.919 | 0 | n/a (no confidence yet) |
| Qwen3-32B + TrialMatch LoRA, wave 2 (shipped) | `qwen32_w2_lp` | 300 | 59.7-70.7 | 0.597-0.704 | 63.7% | 0.920 | 0 | 68% / 70% / 72% |
| Qwen3-32B + TrialMatch LoRA, wave 1 (rescored side by side) | `qwen32_w1_lp` | 300 | 59.7-70.7 | 0.580-0.687 | 63.0% | 0.912 | 0 | 70% / 71% / 73% |
| Qwen3-32B, untrained (same prompt) | `qwen32_base` | 300 | 59.0-69.7 | 0.584-0.695 | 33.7% | 0.906 | 0 | n/a (no confidence yet) |
| Nemotron 3 Ultra | `ultra` | 300 | 58.3-69.7 | 0.576-0.690 | 40.0% | 0.931 | 1 | n/a (no confidence yet) |
| Nemotron 3.5 Super VL | `vl_plain` | 300 | 58.7-69.3 | 0.580-0.700 | 51.3% | 0.926 | 0 | n/a (no confidence yet) |
| DeepSeek V4.1 Flash (teacher) [teacherblind] | `teacherblind` | 300 | 55.7-66.7 | 0.585-0.695 | 57.7% | 0.916 | 39 | n/a (no confidence yet) |
| Nemotron 3.5 Lightning | `lightning` | 300 | 50.7-62.3 | 0.510-0.618 | 18.0% | 0.902 | 2 | n/a (no confidence yet) |
| nvidia/nemotron-3-super-120b-a12b | `super120` | 300 | 51.0-62.0 | 0.484-0.608 | 3.7% | 0.915 | 6 | n/a (no confidence yet) |
| nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B | `nano` | 300 | 38.3-49.7 | 0.346-0.445 | 11.3% | 0.871 | 0 | n/a (no confidence yet) |

## How to read this

- **Accuracy**: the model's label agrees with the physicians'. A row without a usable label (unparseable output, API error) counts as wrong. Chance is 33%: the set is balanced 100/100/100.
- **95% CI**: percentile bootstrap, 2,000 resamples, seed 0, resampling whole patients (each patient's 6 pairs move together, which is more honest than resampling pairs). Overlapping intervals mean the difference is not established on 300 pairs.
- **Valid JSON**: the output passes our strict check (parses, per-criterion ids match the trial, label consistent with the verdicts). A row can fail this and still carry a usable label; **strict accuracy** counts only rows that are both valid and right.
- **Dangerous errors**: the physicians say *excluded* (an exclusion criterion applies, the patient must not be enrolled) and the model says *eligible*. Share of the 100 gold-excluded pairs, with the count.
- **$ per screened patient**: mean token cost per pair x 500 candidate trials, at the list prices in `scripts/run_model.py` (n/a where no price is known, e.g. the LoRA specialist until it is served).
- **Mean latency**: one request, as measured when the run was made (cached re-runs keep the original time).
- **Coverage**: accuracy on the share of pairs the model decides alone when its least confident pairs go to the nurse. Needs a per-row confidence (label-token logprob from the served specialist, or self-consistency vote share for API models); n/a until runs record one.
- **pending**: planned, no finished matchlab300 run yet.
