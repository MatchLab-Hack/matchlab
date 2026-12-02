# Zero-shot baselines on TREC CT 2022 (300 pairs)

What a trained model has to beat. Every model below gets the **same prompt and the same parser as the LoRA fine-tune eval**
(`training/archive/common/`, T1-T5 on `gpt-oss-20b`), zero-shot, no examples, no calibration.

- Test set: `data/pairs.jsonl` + `data/patients.jsonl` + `data/trials/`, TREC CT 2022, 50 patients x 6 trials, 100 per class
  (eligible / excluded / not relevant). Never used for training or prompt tuning. Chance = 33.3%. Checked identical (pairs, labels,
  patient text, trial text) to the shared `data/test/trec2022_300.jsonl` (`matchlab300` in the nemotron-training repo).
- Prompt: `training/archive/common/matchlab_common.py` `SYSTEM_PROMPT` + `user_prompt` (criteria list + verdict JSON), identical to the
  LoRA training data.
- Parse and scoring: `training/archive/common/eval_adapter.py` (`verdict_of` regex on the answer text; an unparseable answer or API failure counts
  as wrong and belongs to no predicted class). Macro-F1 = mean of the three per-class F1.
- Decoding: temperature 0 (frontier: omitted, see note 7), `max_tokens` 16000 (see note 1), one call per pair, bounded concurrency with retry and exponential backoff.
- Latency: wall time of the successful API call, measured with 12-24 pairs in flight per model (all six models ran at once), so it
  includes provider queueing. p50 / p95 by nearest rank.
- Cost: usage tokens returned by the API x Token Factory catalogue price (`/api/public/models_info`, fetched at run time, 2026-12-02).
- 95% CI: patient-cluster bootstrap, 1000 resamples, seed 20221202 (same method as the app's `eval/trec/metrics.ts`).

## Results

Run 2026-12-02, 300 pairs per model, 0 API errors in the final rows. Sorted by macro-F1. Token Factory models plus closed frontier models
(Claude Opus 5.5, Claude Sonnet 5.5, GPT-6.2 Sol, GPT-6.2 Sol Healthcare, GPT-5.5; comparison only). Nemotron 3.5 Super VL (the hero model) runs on text input here.

| Model | Acc % (95% CI) | Macro-F1 % (95% CI) | Eligible P / R | Excluded P / R | Not-rel. P / R | Invalid % | p50 / p95 latency (s) | $ / 1,000 pairs |
|---|---|---|---|---|---|---|---|---|
| `claude-opus-5-5` | 75.7 (70.0-81.0) | 75.4 (69.6-81.0) | 78.1 / 75.0 | 72.2 / 65.0 | 76.3 / 87.0 | 0.0 | 8.8 / 19.4 | 31.365 |
| `claude-sonnet-5-5` | 70.7 (65.0-76.3) | 71.0 (65.2-76.7) | 77.2 / 71.0 | 58.5 / 76.0 | 83.3 / 65.0 | 0.0 | 4.7 / 10.8 | 12.380 |
| `nvidia/Nemotron-3.5-Super-VL` | 68.7 (62.3-74.3) | 70.5 (64.4-75.9) | 75.3 / 73.0 | 66.3 / 61.0 | 75.8 / 72.0 | 5.3 | 35.0 / 81.4 | 6.839 |
| `gpt-6.2-sol` | 71.0 (64.7-76.3) | 70.3 (63.9-75.8) | 76.5 / 75.0 | 69.3 / 52.0 | 67.7 / 86.0 | 0.0 | 16.0 / 43.1 | 13.816 |
| `gpt-6.2-sol-healthcare` | 69.7 (63.7-75.0) | 68.9 (63.0-74.4) | 73.3 / 74.0 | 67.6 / 50.0 | 68.0 / 85.0 | 0.0 | 16.2 / 44.0 | 13.823 |
| `nvidia/Nemotron-3-Ultra-550b-a55b` | 67.7 (61.3-73.0) | 67.6 (61.3-73.0) | 77.3 / 68.0 | 60.5 / 52.0 | 67.5 / 83.0 | 1.0 | 7.6 / 20.2 | 11.616 |
| `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B` | 67.7 (61.7-73.3) | 67.4 (61.1-73.0) | 77.3 / 58.0 | 58.8 / 60.0 | 69.7 / 85.0 | 0.3 | 25.0 / 67.1 | 1.142 |
| `Qwen/Qwen3.8-27B` | 67.3 (61.0-72.7) | 67.2 (60.5-72.9) | 80.2 / 69.0 | 67.1 / 47.0 | 62.3 / 86.0 | 2.0 | 11.7 / 25.2 | 20.555 |
| `gpt-5.5` | 67.7 (61.7-73.3) | 66.8 (60.5-72.8) | 75.0 / 69.0 | 64.9 / 48.0 | 64.2 / 86.0 | 0.0 | 15.9 / 41.7 | 49.553 |
| `nvidia/nemotron-3-super-120b-a12b` | 66.7 (61.3-71.3) | 66.4 (61.1-71.1) | 75.0 / 60.0 | 56.9 / 58.0 | 69.5 / 82.0 | 0.0 | 10.4 / 26.6 | 3.170 |
| `nvidia/Nemotron-3_5-Lightning` | 60.7 (54.3-66.3) | 64.7 (58.3-70.4) | 77.9 / 53.0 | 62.3 / 48.0 | 73.0 / 81.0 | 14.7 | 68.5 / 238.7 | 2.513 |
| `openai/gpt-oss-120b` | 59.3 (55.0-64.0) | 57.1 (52.0-62.0) | 85.7 / 36.0 | 52.8 / 48.0 | 56.3 / 94.0 | 0.0 | 10.3 / 23.0 | 1.255 |
| `nvidia/Nemotron-3_5-Lightning+nothink` | 42.0 (38.0-46.3) | 35.9 (30.7-41.5) | 94.4 / 17.0 | 38.1 / 91.0 | 42.9 / 18.0 | 0.3 | 2.6 / 9.4 | 0.286 |

Per-class columns are precision / recall in %. Invalid = API errors + unparseable answers, as % of 300.

**Takeaways**

- **Best open model: Nemotron 3.5 Super VL, 68.7% accuracy / 70.5% macro-F1**, at $6.84 per 1,000 pairs. It is the only open model
  at or above 70% macro-F1, but slow (p50 35 s) and 16 of 300 answers hit the 16k-token cap (counted as wrong).
- **Super VL is tied with every closed model except Claude Opus 5.5** (paired bootstrap on the same 300 pairs, Super VL as reference):

  | Closed model | Acc / F1 | Acc diff vs Super VL (95% CI) | Macro-F1 diff (95% CI) | Verdict | Cost vs Super VL |
  |---|---|---|---|---|---|
  | Claude Opus 5.5 | 75.7 / 75.4 | +7.0 (+2.3 to +11.7) | +4.9 (+0.4 to +9.7) | Claude ahead | 4.6x |
  | Claude Sonnet 5.5 | 70.7 / 71.0 | +2.0 (-3.0 to +7.3) | +0.5 (-4.3 to +5.5) | tied | 1.8x |
  | GPT-6.2 Sol | 71.0 / 70.3 | +2.3 (-2.3 to +7.3) | -0.2 (-4.9 to +4.5) | tied | 2.0x |
  | GPT-6.2 Sol Healthcare | 69.7 / 68.9 | +1.0 (-3.0 to +5.3) | -1.6 (-5.9 to +2.6) | tied | 2.0x |
  | GPT-5.5 | 67.7 / 66.8 | -1.0 (-6.0 to +4.0) | -3.6 (-8.6 to +1.4) | tied | 7.2x |

  The unpaired 95% CIs of Super VL and Claude Opus 5.5 overlap too (accuracy 62.3-74.3 vs 70.0-81.0), but the paired test on the
  same pairs is the more sensitive one and shows Claude's lead is real (about 5-7 points). The healthcare GPT-6.2 configuration does not
  beat the general one on this task.
- The other Nemotrons (Ultra, Nano, Super) and Qwen3.8 sit within 1.3 points of each other at 66-68% (CIs about ±6 points): tied.
  Nemotron 3 Nano matches Ultra at 1/10 of the price.
- Same-family reference for the `gpt-oss-20b` LoRA runs: gpt-oss-120b zero-shot, 59.3% / 57.1%.
- Paired differences: patient-cluster bootstrap of (model - Super VL) on the same 300 pairs, 2000 resamples, seed 20221202.

**Prompt matters: same models on `/eval` (direct-label prompt, `eval/trec/run.ts`, main at 12:12 CET)**

| Model | Criteria prompt (this file) Acc / F1 | `/eval` direct-label prompt Acc / F1 (row id) |
|---|---|---|
| Claude Opus 5.5 | 75.7 / 75.4 | 72.7 / 72.5 (`claude-opus`) |
| Claude Sonnet 5.5 | 70.7 / 71.0 | 71.3 / 70.7 (`claude`) |
| GPT-6.2 Sol | 71.0 / 70.3 | 63.7 / 62.0 (`gpt-sol`) |
| GPT-6.2 Sol Healthcare | 69.7 / 68.9 | 64.7 / 62.5 (`gpt-sol-healthcare`) |
| Nemotron 3.5 Super VL | 68.7 / 70.5 | 70.3 / 70.3 (`super-vl`) |
| Nemotron 3 Ultra | 67.7 / 67.6 | 64.7 / 63.4 (`teacher-ultra`) |
| Nemotron 3 Super | 66.7 / 66.4 | 63.0 / 62.1 (`nemotron-super`); thinking off: **74.0 / 73.5** (`super-nothink`) |
| Nemotron 3.5 Lightning | 60.7 / 64.7 | 63.3 / 62.3 (`nemotron-lightning`) |
| gpt-oss-120b | 59.3 / 57.1 | 62.7 / 61.5 (`gpt-oss-120b`) |

The two prompts agree on Super VL and Claude Sonnet (within 2 points). The criteria-first prompt helps the GPT-6.2 models (+7 points)
and Claude Opus and Ultra (+3), and hurts gpt-oss-120b (-3). The strongest open result on either prompt is `/eval`'s
`super-nothink` row (Super 120B, direct label, thinking off). This file is a second-prompt cross-check, not a replacement for `/eval`.
The training track in `MatchLab-Hack/nemotron-training` uses a third prompt (`trialmatch/core.py`) on the same 300 pairs.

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
6. Cost of this whole run: about $51 (all rows plus small pilots): $12.5 Token Factory baselines, $2 Super VL, $9.4 Claude Opus 5.5,
   $3.7 Claude Sonnet 5.5, $4.1 each GPT-6.2 Sol and Sol Healthcare, $14.9 GPT-5.5.
7. Frontier request settings. Every closed API rejected `temperature` (Claude Opus 5.5: "`temperature` is deprecated for this model";
   Claude Sonnet 5.5, GPT-6.2 Sol, GPT-6.2 Sol Healthcare and GPT-5.5 likewise), so the runner omits it for those rows (recorded as
   `provider_adaptations` in their JSON); every Token Factory model runs at temperature 0. The GPT models need `max_completion_tokens`
   (16000) in place of `max_tokens`. Endpoints: Anthropic's OpenAI-compatible `https://api.anthropic.com/v1/` and OpenAI
   `https://api.openai.com/v1` (Chat Completions), default reasoning settings, same prompt and parser as every other row.
8. Frontier list prices (USD per 1M tokens, standard tier, short context, no caching or batch discount): Claude Opus 5.5 $4 / $20 and
   Claude Sonnet 5.5 $2 / $10 (Anthropic pricing, https://platform.claude.com/docs/en/about-claude/pricing); GPT-6.2 Sol $2 / $10 and
   GPT-6.2 Sol Healthcare $2 / $10 (https://developers.openai.com/api/docs/pricing, flagship and healthcare configuration tables);
   GPT-5.5 $5 / $30 (https://developers.openai.com/api/docs/models/gpt-5.5). Cost = API usage tokens x these prices.
9. App rows: `/eval` (`public/eval/trec.json`) already has Super VL, Claude Opus / Sonnet 5.5 and GPT-6.2 Sol / Sol Healthcare from
   `eval/trec/run.ts` (direct-label prompt), so this file adds no rows there. The criteria-prompt results are in `eval/external/zs-*`
   (external-results format) if the eval owner wants them on the page as well; the loader line is below.

## Frontier rows (comparison only)

```sh
python eval/baselines.py --model nvidia/Nemotron-3.5-Super-VL --workers 48 --max-tokens 16000     # open reference (hero model)
python eval/baselines.py --model claude-opus-5-5 --price 4,20 --workers 16 --max-tokens 16000     # ANTHROPIC_API_KEY in ../.env
python eval/baselines.py --model claude-sonnet-5-5 --price 2,10 --workers 16 --max-tokens 16000
python eval/baselines.py --model gpt-6.2-sol --price 2,10 --workers 12 --max-tokens 16000          # OPENAI_API_KEY in ../.env
python eval/baselines.py --model gpt-6.2-sol-healthcare --price 2,10 --workers 12 --max-tokens 16000
python eval/baselines.py --model gpt-5.5 --price 5,30 --workers 12 --max-tokens 16000
python eval/baselines.py --report
```

Model ids starting `claude-` go to Anthropic's OpenAI-compatible endpoint, ids starting `gpt-` to OpenAI; everything else to Token Factory.
Closed models are labelled "Closed model" in the app's external-results meta.

## Reproduce

```sh
pip install openai
# NEBIUS_API_KEY in the environment, or in ../.env next to the repo (never committed)
python eval/baselines.py --max-tokens 16000                             # all Token Factory baselines incl. Super VL, sequential
python eval/baselines.py --model nvidia/Nemotron-3.5-Super-VL --workers 48 --max-tokens 16000   # hero model
python eval/baselines.py --model nvidia/Nemotron-3_5-Lightning --workers 24 --max-tokens 16000   # one model
python eval/baselines.py --model nvidia/Nemotron-3_5-Lightning --no-thinking --workers 16 --max-tokens 16000   # Lightning+nothink row
python eval/baselines.py --report                                       # markdown table + eval/external/zs-*.jsonl (app format)
python eval/test_baselines.py                                           # scoring self-check
```

The run is resumable: rows already in `eval/baselines/pairs/<model>.jsonl` without an error are reused, failed rows are retried.

## Files

- `eval/baselines/<model>.json`: per-model summary, a superset of `eval_adapter.py --out` (`model, n, accuracy, macro_f1, parse_failures,
  confusion, tokens_in, tokens_out`) plus `per_class`, `invalid`, `latency_ms`, `usd_per_1000_pairs`, `ci95`, prices, regions.
- `eval/baselines/pairs/<model>.jsonl`: one row per pair (gold, prediction, finish reason, tokens, latency, attempts; first 300 characters
  of the answer when it did not parse).
- `eval/external/zs-<model>.jsonl` + `.meta.json`: the same per-pair results in the app's external-results format (`eval/README.md`,
  "Adding external results"). They show on `/eval` once `eval/trec/run.ts` has a row per id. Not wired here, because `run.ts` belongs
  to its owner. A one-line addition to `defs` would load every `zs-*` file:
  ```ts
  ...fs.readdirSync(path.join(ROOT, "eval/external")).filter((f) => f.startsWith("zs-") && f.endsWith(".jsonl")).map((f) => ({ rep: { id: f.slice(0, -6), label: f, kind: "pending" as const, models: [] as string[], note: "" } })),
  ```
  then `npx tsx eval/trec/run.ts --only bm25` and `node scripts/bundle-data.mjs` (label, kind and note come from the meta files).
