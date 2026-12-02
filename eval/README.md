# MatchLab benchmark

The benchmark behind `/eval`: strict, fair and reproducible.
One command reruns it: `npm run bench` (keys from the environment: `NEBIUS_API_KEY`, and `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` for the closed comparison rows).
`npm run bench -- --report` rebuilds `public/eval/bench.json` from the stored answers without any API call.

## Dataset

- Test: TREC Clinical Trials 2022, 300 patient-trial pairs, 50 patients, 6 judged trials each (`data/pairs.jsonl`, `data/patients.jsonl`, `data/trials/`).
- Labels: 0 not relevant, 1 excluded, 2 eligible (expert judgments).
- TREC 2021 (`data/calib_*.jsonl`, 150 pairs, 30 patients) is used only for calibration and as the few-shot pool, never for testing.
- Leak check (in `bench.json`): no 2022 test note appears in the 2021 data or the few-shot pool; largest 8-word overlap between any 2022 and 2021 note is about 1%.
- The TREC topics are synthetic. No real patient data.

## Fairness: one protocol for every model

Every model row on the leaderboard uses **protocol A**:

- System prompt: the product's verdict prompt (`engine/verdict.ts`, identical to `eval/trec/pipeline.ts` `DIRECT_SYSTEM`; a test checks this).
- User message: the product's trial rendering (`engine/trials.ts` `trialToPrompt`, 5000 characters of criteria).
- Free-text answer. No `json_schema` (only some providers support it), so every provider gets the same request.
- One parser: the first `"label": "<class>"` in the answer. No match, truncation at `max_tokens`, refusal or API error = invalid = wrong answer.
- Temperature 0 where the model accepts it. Claude Sonnet 5.5 / Opus 5.5 reject any sampling parameter and GPT-6.2 accepts only its default, so those run at the provider default (documented exception).
- `max_tokens` 16000 for every model. Reasoning: model default; rows marked "thinking off" send `enable_thinking=false`.
- Transport errors (429, 5xx, timeouts) are retried with backoff. A bad answer is never re-asked, and no fallback model ever answers for the row's model.

**Protocol B** (criteria-first) is the fine-tune prompt from `training/archive/common/matchlab_common.py` (every criterion with a verbatim evidence quote, then the verdict), parsed with `eval_adapter.verdict_of`.
`eval/bench/protocol.ts` is a byte-identical port; `bench.test.ts` runs the Python original and compares.
It is used for the prompt ablation and the evidence-faithfulness check, and it is the protocol of PR #3, whose answers are reused for those rows.

### Why the Ultra numbers differed (63.4 vs 67.6)

The earlier eval (direct-label prompt through the engine: `json_schema`, one retry on invalid JSON, engine fallback chain, `max_tokens` 10000) gave Nemotron Ultra 63.4 macro-F1.
PR #3 gave 67.6 with the criteria-first prompt, free text, `max_tokens` 16000.
The difference is the prompt and request shape, not the model.
Under the fixed protocols on the same 300 pairs, Ultra scores 64.8 (A) vs 67.6 (B); the paired difference is not significant (see the ablation table).
For Super 120B with thinking on the same shift appears (62.7 A vs 66.4 B), but with thinking off the verdict prompt is far better (72.9 A), and thinking off is what the demo runs.
We fixed protocol A for the leaderboard because it is exactly what the product sends.

## Configuration selection (disclosed)

Showing the best of several configurations of one model on the test set inflates its score, so every configuration we ran is listed in `bench.json` `configsTried` and on `/eval`.

- Nemotron Super 120B: thinking on, thinking off, thinking off + 2021 examples (plus the product code path and protocol B variants).
  On TREC 2021 (150 calibration pairs, `npm run bench -- --split trec2021 --only <rows>`, `public/eval/calibration-selection.json`) thinking off beats thinking on (0.650 vs 0.597, not significant), so the direction of the demo choice holds on data that is not the test set.
  The overall 2021 winner among Nemotron configurations is Super VL with thinking on (0.680; vs Super 120B thinking off p = 0.38).
  Strict calibration selection would therefore pick Super VL (2022: 0.691); the demo runs Super 120B thinking off (2022: 0.729).
  Both are on par with Claude Opus 5.5 on the test set (differences +0.001 and -0.038, neither significant), and both are significantly better than GPT-6.2 Sol.
- Claude Opus 5.5: default effort (medium) and effort high; Claude Sonnet 5.5: adaptive thinking and thinking off. For closed models we compare against their best test-set configuration (Opus 0.728 default vs 0.716 high; Sonnet 0.701 vs 0.688 off), the choice most favourable to them.
- Voting ensemble (`eval/ensemble/`, PR #12): plurality vote of Super 120B thinking off + Nano 30B + Super VL thinking off over their protocol-A answers, members and rule frozen on TREC 2021 before one 2022 scoring.
  Shared scorer: 0.746 macro-F1 [0.694, 0.800] at $0.0039 per patient; +0.017 over the demo config and +0.018 over Claude Opus 5.5, neither significant.
  Caveats: on 2021 it did not beat its best single member (0.640), and its candidate pool was limited by speed and cost known from the test runs.
- Sample size: 300 pairs from 50 patients. 95% intervals are about 5 to 6 points wide on each side; differences smaller than that are usually not significant.

## Metrics

- Macro-F1 over the three classes (headline) and accuracy.
- 95% CI: 1000 patient-cluster bootstrap resamples (patients resampled with replacement), percentile interval, seed 20221202. All rows use the same resamples.
- Per class precision / recall / F1, confusion matrix with an "invalid" column, invalid rate (API error / truncated / unparseable / refusal).
- Cost: real usage tokens from each API response x official per-token price (`eval/bench/providers.ts` `PRICES`, with source and date). Per patient = sum over the patient's 6 pairs.
- Latency: wall time of the successful call per pair, p50 / p95, measured with up to 40 Token Factory and 8 to 16 closed calls in flight (includes provider queueing).
- Significance: paired patient-cluster bootstrap of the macro-F1 difference (95% CI, two-sided p) and exact McNemar on per-pair correctness. We say "better" only when the paired 95% CI excludes 0; otherwise "on par".

## Rows

- Open models (protocol A): Nemotron 3 Super 120B (thinking off = demo verdict model, and on), Super 120B + 3 TREC 2021 examples, Nemotron 3.5 Super VL (on / off), Ultra 550B, Nano 30B, Lightning (on / off), DeepSeek V4.1 Flash, gpt-oss-120b, Qwen3.8 27B.
- Closed models, comparison only (protocol A): Claude Opus 5.5, Claude Sonnet 5.5, GPT-6.2 Sol, GPT-6.2 Sol Healthcare.
- Product systems, measured through the product code path: the verdict path as shipped (`pipe-super-nothink`), the earlier per-criterion pipeline (`pipe-cascade-demo`), the Super VL pipeline, the hybrid mode and the full orchestrator system (pending until their runners deliver).
- Specialists alone: triage (Qwen3-8B LoRA fine-tuned on Token Factory) v2, chosen over v1 on held-out TREC 2021, scores 0.674 macro-F1 (v1 0.588, untuned Qwen3-8B 0.635; v2 vs untuned +0.039, not significant; the demo config is significantly better than v2, +0.055) at $0.00025 per patient, about 1/7 of the demo config.
  Eligibility judge (Qwen3-32B LoRA) pending until its results arrive.
- No AI: BM25 with two thresholds tuned on 2021.
- Protocol B rows and "engine path" rows only in the ablation tables.

## Extra evidence

- Ablation (`bench.json` `ablation`): reasoning on/off, 2021 examples, verdict vs criteria-first prompt, per-criterion pipeline vs one call, free text vs `json_schema`.
- Cost-quality Pareto chart on `/eval`.
- Adaptability: `public/eval/calibration.json` (the per-criterion pipeline calibrated on 2021 in about 7 minutes; reproduce with `npx tsx eval/trec/run.ts --recalibrate`).
- Evidence faithfulness: every evidence quote of the protocol B rows is checked against the patient note (case and whitespace normalised); `bench.json` `faithfulness` holds the rate and 50 seeded sample quotes.
- Robustness (`eval/bench/robustness.ts`): 20 test patients rendered as clinic letters (half with a scan look), screenshotted with headless Chrome, read by Nemotron 3.5 Super VL through `engine/document.ts`, judged by the demo model; verdicts compared with the typed-text path (`public/eval/robustness.json`).
  Reproduce: `npx tsx eval/bench/robustness.ts render <dir>`, then for each `<dir>/p<id>.html`: `chrome-devtools-axi open file://<dir>/p<id>.html` and `chrome-devtools-axi screenshot <dir>/p<id>.png` (viewport 1200 x 1600), then `npx tsx eval/bench/robustness.ts run <dir>`.
  Synthetic test documents with ground truth for this test can also be dropped into `data/demo-docs/` (format in its README).

## Files

- `eval/bench/protocol.ts` prompts, parsers, data loading. `rows.ts` every row and its exact config. `providers.ts` HTTP callers, prices, budget guard. `stats.ts` scorer, bootstrap, McNemar. `run.ts` runner and report. `import.ts` importers for PR #3 answers, the earlier runner and external results. `robustness.ts` test (e).
- `public/eval/raw/<row>.jsonl`: one line per pair with the full model answer, label, prediction, tokens, cost, latency. It is the cache (a rerun only pays for missing pairs) and the raw-data download.
- `public/eval/bench.json`: the report the page renders.
- `eval/budget.json`: spend per provider; a provider stops at its cap (Claude 30, OpenAI 25, all benchmarks 60 USD).

## Adding external results (specialists, full system, hybrid)

Write one JSON object per pair, all 300 pairs of `data/pairs.jsonl`:

```json
{"patientId":"1","nctId":"NCT00702650","pred":2,"latencyMs":1234,"costUsd":0.0004,"inputTokens":3100,"outputTokens":180}
```

`pred`: 0 not relevant, 1 excluded, 2 eligible, -1 invalid. The label is taken from the dataset; do not send it.
Then `npx tsx eval/bench/import.ts external <file.jsonl> <row id>` (row ids: `triage-8b`, `triage-8b-v2`, `judge-32b`, `system-full`, `pipe-hybrid`) and `npm run bench -- --report`.
Missing pairs count as wrong.

## Earlier runner

`eval/trec/run.ts` is the earlier eval (BM25 tuning, per-criterion pipeline, 2021 calibration). Its answers are imported into the benchmark (`npx tsx eval/bench/import.ts trec eval/results/trec-cache-full.jsonl public/eval/trec-pairs.jsonl`).
