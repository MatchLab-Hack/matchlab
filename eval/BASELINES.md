# Zero-shot baselines on TREC CT 2022 (300 pairs)

What the fine-tuned adapters (T1-T5, `gpt-oss-20b` + LoRA) have to beat. Every model below gets the **same prompt and the same parser
as the fine-tune eval**, zero-shot, no examples, no calibration.

- Test set: `data/pairs.jsonl` + `data/patients.jsonl` + `data/trials/`, TREC CT 2022, 50 patients x 6 trials, 100 per class
  (eligible / excluded / not relevant). Never used for training or prompt tuning. Chance = 33.3%.
- Prompt: `training/common/matchlab_common.py` `SYSTEM_PROMPT` + `user_prompt` (criteria list + verdict JSON), identical to the training data.
- Parse and scoring: `training/common/eval_adapter.py` (`verdict_of` regex on the answer text; an unparseable answer or API failure counts
  as wrong and belongs to no predicted class). Macro-F1 = mean of the three per-class F1.
- Decoding: temperature 0, `max_tokens` 16000 (see note 1), one call per pair, bounded concurrency with retry and exponential backoff.
- Latency: wall time of the successful API call, measured with 12-24 pairs in flight per model (all six models ran at once), so it
  includes provider queueing. p50 / p95 by nearest rank.
- Cost: usage tokens returned by the API x Token Factory catalogue price (`/api/public/models_info`, fetched at run time, 2026-12-02).
- 95% CI: patient-cluster bootstrap, 1000 resamples, seed 20221202 (same method as the app's `eval/trec/metrics.ts`).

## Results

Run 2026-12-02, Token Factory, 300 pairs per model, 0 API errors. Sorted by macro-F1.

| Model | Acc % (95% CI) | Macro-F1 % (95% CI) | Eligible P / R | Excluded P / R | Not-rel. P / R | Invalid % | p50 / p95 latency (s) | $ / 1,000 pairs |
|---|---|---|---|---|---|---|---|---|
| `nvidia/Nemotron-3-Ultra-550b-a55b` | 67.7 (61.3-73.0) | 67.6 (61.3-73.0) | 77.3 / 68.0 | 60.5 / 52.0 | 67.5 / 83.0 | 1.0 | 7.6 / 20.2 | 11.616 |
| `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` | 67.7 (61.7-73.3) | 67.4 (61.1-73.0) | 77.3 / 58.0 | 58.8 / 60.0 | 69.7 / 85.0 | 0.3 | 25.0 / 67.1 | 1.142 |
| `Qwen/Qwen3.8-27B` | 67.3 (61.0-72.7) | 67.2 (60.5-72.9) | 80.2 / 69.0 | 67.1 / 47.0 | 62.3 / 86.0 | 2.0 | 11.7 / 25.2 | 20.555 |
| `nvidia/nemotron-3-super-120b-a12b` | 66.7 (61.3-71.3) | 66.4 (61.1-71.1) | 75.0 / 60.0 | 56.9 / 58.0 | 69.5 / 82.0 | 0.0 | 10.4 / 26.6 | 3.170 |
| `nvidia/Nemotron-3_5-Lightning` | 60.7 (54.3-66.3) | 64.7 (58.3-70.4) | 77.9 / 53.0 | 62.3 / 48.0 | 73.0 / 81.0 | 14.7 | 68.5 / 238.7 | 2.513 |
| `openai/gpt-oss-120b` | 59.3 (55.0-64.0) | 57.1 (52.0-62.0) | 85.7 / 36.0 | 52.8 / 48.0 | 56.3 / 94.0 | 0.0 | 10.3 / 23.0 | 1.255 |
| `nvidia/Nemotron-3_5-Lightning+nothink` | 42.0 (38.0-46.3) | 35.9 (30.7-41.5) | 94.4 / 17.0 | 38.1 / 91.0 | 42.9 / 18.0 | 0.3 | 2.6 / 9.4 | 0.286 |

Per-class columns are precision / recall in %. Invalid = API errors + unparseable answers, as % of 300.

**Takeaways for the fine-tune comparison**

- Bar to beat: the best zero-shot model is **Nemotron 3 Ultra, 67.7% accuracy / 67.6% macro-F1**. Nemotron 3 Nano 30B ties it
  (67.7 / 67.4) at about 1/10 of the price ($1.14 vs $11.62 per 1,000 pairs) and is served from eu-north1.
- Same-family reference for the `gpt-oss-20b` LoRA runs: **gpt-oss-120b zero-shot, 59.3% / 57.1%**. It is conservative on
  "eligible" (precision 85.7, recall 36.0) and over-calls "not relevant" (recall 94.0).
- The top four (Ultra, Nano, Qwen3.8, Super) are within 1.3 points of each other and their 95% CIs overlap almost entirely
  (about +-6 points at n = 300, 50 patients). Treat them as tied. A fine-tuned model needs a clear margin, or a paired test on the same
  300 pairs, before calling it better.

**Notes**

1. `max_tokens` is 16000, not the `eval_adapter.py` default of 6000. In a 6-pair pilot at 6000, one long trial (NCT00702650) was truncated
   by 5 of 6 models, which counts as invalid and would make the baselines look worse than they are. At 16000 the remaining truncations
   are runaway generations (Qwen3.8: 6, Ultra: 3, Nano: 1). Prompt, parser and scoring are unchanged. Label-only adapters (T1, T2)
   emit a short answer, so the budget does not affect them; adapters that emit full criteria lists (T3) should be evaluated with
   `eval_adapter.py --max-tokens 16000` for a like-for-like comparison.
2. Nemotron 3.5 Lightning writes its reasoning into the answer text (no separate reasoning field) and often runs long:
   73 of 300 answers hit 16000 tokens (p95 latency 239 s). The team parser (`verdict_of`, a regex) still found a verdict in 29 of those,
   sometimes from the reasoning. Kept as-is so every row uses the identical parser.
3. Extra row, `Lightning+nothink`: same model with `chat_template_kwargs.enable_thinking=false`, the setting `engine/llm.ts` uses for the
   pre-filter. Without reasoning it labels most pairs "excluded" (91% of excluded, 67% of eligible and 81% of not-relevant pairs):
   42.0% accuracy. Reasoning is what makes the small Nemotrons work zero-shot on this task.
4. The base `gpt-oss-20b` (the fine-tune base) is **not served** on Token Factory (`client.models.list()` on 2026-12-02: 25 models,
   no 20b), so there is no zero-shot base row. gpt-oss-120b is the closest same-family reference.
5. Regions (catalogue): Lightning, Nano and gpt-oss-120b are served from eu-north1; Super, Ultra and Qwen3.8-27B only from us-central1.
6. Cost of this whole run: about $12.5 (all seven rows plus a 6-pair pilot).

## Frontier slots (not run: no key)

| Model | Status | Command once the key is in `../.env` |
|---|---|---|
| Claude Opus 5.5 (`claude-opus-5-5`) | pending, `ANTHROPIC_API_KEY` not set | `python eval/baselines.py --model claude-opus-5-5 --price <in>,<out>` |
| GPT (latest OpenAI model) | pending, `OPENAI_API_KEY` not set | `python eval/baselines.py --model <openai model id, gpt-...> --price <in>,<out>` |

Model ids starting `claude-` go to Anthropic's OpenAI-compatible endpoint (`https://api.anthropic.com/v1/`), ids starting `gpt-` to
`https://api.openai.com/v1/`; everything else to Token Factory. `--price` is USD per 1M input,output tokens from the provider's price page.
Then re-run `--report` to refresh this table and the app leaderboard. Closed models are labelled "Closed model" in the app.

## Reproduce

```sh
pip install openai
# NEBIUS_API_KEY in the environment, or in ../.env next to the repo (never committed)
python eval/baselines.py --max-tokens 16000                             # all six Token Factory models, sequential
python eval/baselines.py --model nvidia/Nemotron-3_5-Lightning --workers 24 --max-tokens 16000   # one model
python eval/baselines.py --model nvidia/Nemotron-3_5-Lightning --no-thinking --workers 16 --max-tokens 16000   # Lightning+nothink row
python eval/baselines.py --report                                       # markdown table, eval/baselines/app-configs.json, public/eval/trec.json
python eval/test_baselines.py                                           # scoring self-check
```

The run is resumable: rows already in `eval/baselines/pairs/<model>.jsonl` without an error are reused, failed rows are retried.

## Files

- `eval/baselines/<model>.json`: per-model summary, a superset of `eval_adapter.py --out` (`model, n, accuracy, macro_f1, parse_failures,
  confusion, tokens_in, tokens_out`) plus `per_class`, `invalid`, `latency_ms`, `usd_per_1000_pairs`, `ci95`, prices, regions.
- `eval/baselines/pairs/<model>.jsonl`: one row per pair (gold, prediction, finish reason, tokens, latency, attempts; first 300 characters
  of the answer when it did not parse).
- `eval/baselines/app-configs.json`: the same results as `ConfigReport` rows for the `/eval` leaderboard. `--report` merges them into
  `public/eval/trec.json`; `eval/trec/run.ts` re-merges them when the full TS eval regenerates that file.
