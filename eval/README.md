# Eval (TREC CT)

Runner: `eval/trec/run.ts`. Re-run: `node scripts/bundle-data.mjs && NEBIUS_API_KEY=... npx tsx eval/trec/run.ts --recalibrate --concurrency 5`.
Outputs go to `public/eval/` (`trec.json`, `trec-summary.csv`, `trec-pairs.csv|jsonl`, `calibration.json`) and are bundled into `/eval` by `scripts/bundle-data.mjs`.

## Adding external results

Drop two files into `eval/external/` (the id must match a row id in the runner, currently `student-ft`), then re-run `npx tsx eval/trec/run.ts --only bm25` (any quick config; cached results are reused) and `node scripts/bundle-data.mjs`.

`eval/external/student-ft.jsonl`: one JSON object per line, one line per TREC CT 2022 test pair (300 pairs from `data/pairs.jsonl`):
```json
{"patientId":"1","nctId":"NCT00702650","pred":2,"latencyMs":1234,"costUsd":0.0004,"inputTokens":3100,"outputTokens":180}
```
- `pred`: 0 = not relevant, 1 = excluded, 2 = eligible, -1 = error.
- `patientId` and `nctId` as in `data/pairs.jsonl`. The ground-truth label is taken from there, do not send it.
- `latencyMs`, `costUsd`, token counts are optional (0 if unknown). Missing pairs count as errors.

`eval/external/student-ft.meta.json` (optional): `{"label":"Student: ... fine-tuned","kind":"open-model","models":["..."],"note":"..."}`.

Until the file exists the row shows as pending.
