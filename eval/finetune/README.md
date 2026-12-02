# Fine-tuned Qwen3-8B LoRA on the /eval benchmark

Eval only. Runs the shared Protocol A of `eval/bench` (product verdict prompt, temperature 0, thinking off via
`chat_template_kwargs.enable_thinking=false`, label regex, no retry on a bad answer, no fallback model) against the
LoRA served by vLLM on Modal (`ft-serve/serve.py`, served name `matchlab-ft`). Prompt, request, parser and scorer are
imported from `eval/bench`; nothing outside this folder changes until `to-bench.ts` writes the board row.

## Commands (repo root, Git Bash)

Endpoint: `FT_URL` is the vLLM base URL and must end with `/v1/`. With `FT_URL` set, `bench.sh` sends
`NEBIUS_API_KEY=dummy` (or `FT_API_KEY`), so the Token Factory key never goes to Modal, and caps `max_tokens` at 2048
(`FT_MAX_TOKENS`) because vLLM runs with `--max-model-len 8192`.

```bash
export FT_URL=https://<ws>--matchlab-ft-qwen3-8b-serve.modal.run/v1/

# 1. TREC 2021 calibration split (150 pairs, 30 held-out patients): check the adapter, input for the 4th-voter rule
eval/finetune/bench.sh matchlab-ft trec2021 ft-2021

# 2. freeze: write eval/finetune/FROZEN.json and commit it (trec2022 refuses to run without it, or for another model)
#    {"model": "matchlab-ft", "baseModel": "Qwen/Qwen3-8B", "checkpoint": "<checkpoint>", "jobId": "<job id>", "frozenAt": "<ISO time>"}

# 3. 4th-voter rule, chosen on 2021 only -> eval/finetune/ensemble4-rule.json (commit it before step 5)
npx tsx eval/finetune/ensemble4.ts --calib ft-2021

# 4. TREC 2022 test set, once (300 pairs, 50 patients)
eval/finetune/bench.sh matchlab-ft trec2022 ft-2022

# 5. score the frozen 4-voter rule on 2022
npx tsx eval/finetune/ensemble4.ts --score-2022 --test ft-2022

# 6. board row: public/eval/bench.json row "ft-qwen3-8b-rationale" + public/eval/raw/ft-qwen3-8b-rationale.jsonl
FT_JOB_ID=<job id> FT_GPU_USD_PER_HOUR=3.95 npx tsx eval/finetune/to-bench.ts ft-2022
```

Smoke test of the plumbing (Token Factory, 3 calibration pairs, `FT_URL` unset, key read from `../.env` without printing):

```bash
unset FT_URL; export NEBIUS_API_KEY="$(grep -m1 '^NEBIUS_API_KEY=' ../.env | cut -d= -f2- | tr -d '\r"')"; eval/finetune/bench.sh nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B trec2021 test-nano --limit 3
```

Options after the three arguments: `--limit N` (first N pairs), `--concurrency N` (default 16).

## Outputs

- `results/<tag>.jsonl`: one `eval/bench` Answer per pair (label, prediction, full answer text, latency, tokens), plus `model`.
  Re-running the same tag resumes: pairs with a valid answer are skipped.
- `results/<tag>.json`: accuracy and macro-F1 with 95% patient-cluster bootstrap CI (1000 resamples, seed 20221202, as
  `eval/bench`), invalid counts, latency p50/p95, tokens, and the wall clock summed over runs (the cost basis).
- `to-bench.ts`: cost per pair = `FT_GPU_USD_PER_HOUR` (default 3.95, H100) x wall-clock hours / 300; per patient = per pair x 6.
  Like the ensemble row, the appended row is dropped if `bench.json` is later rebuilt with `npm run bench -- --report`; re-run `to-bench.ts`.
- `ensemble4.ts`: members = the frozen 3-model ensemble (`eval/ensemble/rule.json`) + the adapter. Candidates, fixed in advance:
  `plurality4` (tie-break by 2021 single-model macro-F1 rank) and `weighted4` (weight = 2021 macro-F1). Best 2021 macro-F1 wins.
  The rule file is written only when the adapter answered all 150 calibration pairs. The 3-vote reference reproduces
  `rule.json` (2021 macro-F1 0.6396).

## Windows notes

`engine/trials.ts` needs `lib/generated/data.json` (gitignored). `scripts/bundle-data.mjs` builds a broken path on Windows;
run a copy with `root = process.cwd()` from the repo root. `node_modules` can be a junction to a sibling clone.
