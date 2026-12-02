# External rows and a 4th voter on the /eval benchmark

Eval only, Token Factory answers. Two scripts; run from the repo root.

## 1. Add a row to the board: `to-bench.ts`

```bash
npx tsx eval/finetune/to-bench.ts <answers.jsonl> <rowId> <meta.json>
```

- `answers.jsonl`: the 300 TREC 2022 pairs of `data/pairs.jsonl` in the `eval/README.md` "Adding external results" format,
  one line per pair: `{"patientId":"1","nctId":"NCT...","pred":2,"latencyMs":1234,"costUsd":0.0004,"inputTokens":3100,"outputTokens":180,"content":"...","error":null}`.
  `pred`: 0 not relevant, 1 excluded, 2 eligible, -1 invalid. Labels come from the dataset. Missing pairs count as wrong (row marked partial).
- `meta.json`: `{"label": "...", "group": "system", "config": "...", "models": ["..."], "note": "...", "provenance": "optional"}`.
- Writes `public/eval/raw/<rowId>.jsonl` through `eval/bench/import.ts external` and inserts (or replaces in place) the row in
  `public/eval/bench.json`, with the metrics of `eval/bench/run.ts`: accuracy and macro-F1 with the patient-cluster bootstrap CI,
  per class, confusion, invalid counts, cost total / per patient / per 1,000 pairs (sum of `costUsd`), latency p50/p95, tokens.
- Checked: a copy of `public/eval/raw/super-120b-nothink.jsonl` in this format gives all 14 metric fields identical to that row.
- Like the ensemble row, an appended row is dropped when `bench.json` is rebuilt with `npm run bench -- --report`; re-run this script then.

## 2. Voting ensemble with a 4th voter: `ensemble4.ts`

Plurality vote; invalid or missing answers abstain; a tie goes to the earliest member in `--member` order that voted for a tied class
(same rule as `eval/ensemble/ensemble.ts`). Answer files: `eval/bench` raw files or the external format above.

```bash
# TREC 2021 calibration only: prints the vote and each member (accuracy / macro-F1, 95% CI), freezes members + files into the rule json
npx tsx eval/finetune/ensemble4.ts --member super-120b-nothink public/eval/raw-calib/super-120b-nothink.jsonl public/eval/raw/super-120b-nothink.jsonl --member nano eval/ensemble/calib/nano.jsonl public/eval/raw/nano.jsonl --member super-vl-nothink public/eval/raw-calib/super-vl-nothink.jsonl public/eval/raw/super-vl-nothink.jsonl --member <4th> <its-2021.jsonl> <its-2022.jsonl>

# commit eval/finetune/ensemble4-rule.json, then score TREC 2022 once
npx tsx eval/finetune/ensemble4.ts --score-2022
```

- The rule file (`--rule <path>`, default `eval/finetune/ensemble4-rule.json`) is written only when every member answered all
  150 calibration pairs, and never overwritten. `--score-2022` refuses without it and reads members and files only from it.
- Members above are the frozen 3-model ensemble in its tie-break order (`eval/ensemble/rule.json`, 2021 macro-F1 rank).
  The 4th voter's place in the order is its tie-break priority; put it where its 2021 macro-F1 ranks.
- Checked: those 3 members alone reproduce `eval/ensemble/rule.json` (2021 macro-F1 0.6396) and `eval/ensemble/results-2022.json`
  (2022 accuracy 0.7467, macro-F1 0.7461).
- CI: `eval/bench/stats.ts`, 1000 patient-cluster resamples, seed 20221202.

## Windows notes

`engine/trials.ts` (loaded through `eval/bench`) needs `lib/generated/data.json` (gitignored). `scripts/bundle-data.mjs` builds a
broken path on Windows; run a copy with `root = process.cwd()` from the repo root. `node_modules` can be a junction to a sibling clone.
