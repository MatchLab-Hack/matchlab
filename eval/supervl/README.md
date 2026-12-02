# Super VL criterion-check experiment: tuned on TREC CT 2021, tested once on TREC CT 2022

Eval only, nothing here is wired into the app. Model: `nvidia/Nemotron-3.5-Super-VL` on Nebius Token Factory (served from region us-north1).
No weights changed: prompts, retrieved examples, votes and bias were chosen on 2021 only, frozen, then run once on the 300 balanced 2022 pairs.

## Result on TREC CT 2022 (300 pairs, 50 patients, 100 per class)

All rows: same 300 pairs, patient-cluster bootstrap (1,000 resamples, seed 20221202), cost from catalogue prices. Super VL rows: 0 errors, no fallback model (every vote is Super VL).

| Row id | Configuration | Acc % (95% CI) | Macro-F1 % (95% CI) | Recall NR / EX / EL | $ / 1,000 pairs | p50 / p95 latency |
|---|---|---|---|---|---|---|
| `supervl-pipeline` | Super VL pipeline **with** 6 retrieved 2021 examples per vote (frozen) | **73.3 (67.3-78.3)** | **73.1 (67.1-78.2)** | 0.83 / 0.59 / 0.78 | 18.07 | 9.1 s / 36.8 s |
| `supervl-pipeline-no-shots` | Same frozen votes **without** retrieved examples (post-hoc ablation, run after the frozen test, not used to choose) | 69.0 (63.0-74.7) | 68.3 (62.1-74.0) | 0.86 / 0.51 / 0.70 | 9.93 | 7.2 s / 30.2 s |
| `supervl-zero-shot` | Super VL, one call, `/eval` direct-label prompt | 70.7 (65.0-75.7) | 70.6 (64.9-75.6) | 0.84 / 0.69 / 0.59 | 1.42 | 3.9 s / 15.5 s |

Retrieved 2021 examples add 4.3 points on 2022 (73.3 vs 69.0), the same direction as on 2021. $ per 1,000 patients (6 trials each in this set): pipeline 108.45, without examples 59.61, zero-shot 8.54. Latency of a pipeline pair = slowest of its 10 parallel votes, measured with 32 votes in flight.

### Against the existing rows (PR #3, `baselines-2022`): this is pipeline vs zero-shot
The other models were run zero-shot (one call). Only the Super VL row has retrieval few-shot, decomposition and voting. Opus was not run through this pipeline (Anthropic budget).

| Model, zero-shot | Prompt | Acc / F1 % | $ / 1,000 pairs | Super VL pipeline minus it (Acc) |
|---|---|---|---|---|
| Claude Opus 5.5 | criteria-first (`eval/BASELINES.md`) | 75.7 / 75.4 | 31.37 | -2.4 pts |
| Claude Opus 5.5 | `/eval` direct label (`claude-opus`) | 72.7 / 72.5 | n/a here | +0.6 pts |
| Claude Sonnet 5.5 | criteria-first | 70.7 / 71.0 | 12.38 | +2.6 pts |
| GPT-5.5 | criteria-first | 67.7 / 66.8 | 49.55 | +5.6 pts |
| Nemotron 3 Super 120B, thinking off | `/eval` direct label (`super-nothink`) | 74.0 / 73.5 | n/a here | -0.7 pts |
| Nemotron 3.5 Super VL | criteria-first | 68.7 / 70.5 | 6.84 | +4.6 pts |

Reading: with the pipeline, Super VL is statistically tied with Claude Opus 5.5 zero-shot on either prompt (differences are inside the ~±5-point CI of 300 pairs) at 0.58x Opus's cost per pair, and it gains 2.6 points over its own zero-shot call. It does not beat the best open zero-shot row (`super-nothink`, 74.0%). None of these differences is significant on 300 pairs.

## What the frozen pipeline does (`frozen.json`)
1. Retrieval few-shot: 6 labelled TREC CT 2021 cases per pair (2 per label, best BM25 first) from `pool.json`: 1,530 cases from the 45 TREC 2021 patients outside the calibration split. The builder asserts that no calibration patient and no 2022 test trial is in the pool.
2. Two vote members at temperature 0.7, seeds 0-4, equal weight:
   - 5 votes: direct 3-class label, Super VL reasoning on;
   - 5 votes: criterion decomposition, reasoning off. Relevance first, then met / violated / unclear per criterion, evidence kept only if it appears verbatim in the note. Verdict by fixed rule: not relevant -> not relevant; any violated criterion -> excluded; otherwise eligible.
3. Majority of the pooled vote shares. Per-class bias offsets were fitted on the balanced 2021 split but did not help under 2-fold patient CV (macro-F1 0.700 raw vs 0.680 CV), so they are frozen at 0.

## 2021 search (`dev2021.json`, 150 balanced calibration pairs, 30 patients)

| Config | Acc % | Macro-F1 |
|---|---|---|
| direct, reasoning, no examples | 67.3 | 0.671 |
| direct, reasoning, 6 examples | 68.7 | 0.688 |
| direct, no reasoning, no examples | 59.3 | 0.579 |
| decomposition, no reasoning, 0 / 3 / 6 examples | 61.3 / 64.7 / 66.0 | 0.602 / 0.640 / 0.653 |
| decomposition, reasoning, 6 examples | 66.7 | 0.663 (8x the tokens) |
| direct 6 examples, 5 votes (with bias; 2-fold CV) | 65.3 (67.3; 66.7) | 0.655 |
| decomposition 6 examples, 5 votes | 65.3 | 0.647 |
| **direct x5 + decomposition x5, 6 examples (selected)** | **70.0** | **0.700** |

Selection rule: best 2021 macro-F1 of 38 configs. TREC 2022 was never used to choose anything. The order is visible in git on branch `supervl-pipeline`: freeze commit `e047d5f` (frozen 2026-12-02 11:09:57Z) precedes the 2022 run (11:25:48Z) and the results commit `1c278d8`.

## Files
- `run.ts`: `--phase dev` (2021 variants / `--members` vote ensembles), `--phase freeze`, `--phase test` (2022, refuses an unfrozen config), `--phase test --ablation k0`.
- `pipeline.ts`: prompts, BM25 retrieval, decomposition rule, vote decision. `llm.ts`: seeded Token Factory client, json_schema with json_object fallback, retries with backoff, no fallback model.
- `frozen.json`, `dev2021.json`, `results-2022.json` (rows plus per-pair samples), `pool.json`, `build_pool.py`, `supervl.test.ts`.

```
python eval/supervl/build_pool.py ../nemotron-training/data --per-label 12
npx tsx eval/supervl/run.ts --phase dev --variants direct:0:think,decomp:6:nothink
npx tsx eval/supervl/run.ts --phase dev --members direct:6:think:5:1,decomp:6:nothink:5:1
npx tsx eval/supervl/run.ts --phase freeze --id "direct-k6-think-w1+decomp-k6-nothink-w1-T0.7-votes5-minViol1" --bias false
npx tsx eval/supervl/run.ts --phase test
```
Key: `NEBIUS_API_KEY` from the environment or `../.env`. Votes are cached in `eval/results/supervl-cache.jsonl` (git-ignored).
