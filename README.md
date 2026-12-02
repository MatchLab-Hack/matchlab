# MatchLab

Agents: start with AGENTS.md.
Teammates: open TEAM-TASKS.md and paste your Run this prompt into your agent.

Matches patient summaries to clinical trials with criterion-by-criterion reasoning on open NVIDIA Nemotron models (Nebius Token Factory).
See `VISION.md` for the product, scoring criteria and ownership.

Production: https://matchlab-app.pages.dev. Vercel mirror: https://matchlab-health.vercel.app (`/`, `/batch`, `/eval`, `/models`)

## Layout
- `engine/` - pipeline. `matchPatient(note, opts?) => MatchResult` (`engine/index.ts`). Retrieval, pre-filter, criterion check, PII scrubber, cost tracking, LLM client, model registry.
- `app/` - Next.js UI (App Router): single flow `/`, batch `/batch`, `/models`, `/eval`, API routes.
- `eval/` - benchmark runner (owned by the eval builder).
- `data/` - TREC CT 2022 patients and pairs, TREC CT 2021 calibration split, 449 cached trials.
- `pitch/` - captain's material.
- `lib/` - compatibility re-exports of `engine/` for eval code.

## Shared test set
`data/test/trec2022_300.jsonl`: 300 TREC CT 2022 patient-trial pairs, labels 0 not_relevant / 1 excluded / 2 eligible. Never train on it (see `data/test/README.md`).
```python
import json
rows = [json.loads(l) for l in open("data/test/trec2022_300.jsonl")]
print(len(rows), rows[0]["label_name"], rows[0]["nct_id"])
```
```ts
import fs from "fs";
const rows = fs.readFileSync("data/test/trec2022_300.jsonl", "utf8").trim().split("\n").map((l) => JSON.parse(l));
console.log(rows.length, rows[0].label_name, rows[0].nct_id);
```
Training lives in https://github.com/MatchLab-Hack/nemotron-training (see `training/README.md`).

## Run
```
npm install
cp .env.example .env.local    # optional; without NEBIUS_API_KEY the app runs in stub mode
npm run dev
npm test
npm run build
```

## Env vars (never commit keys; `.env*` is gitignored)
- `NEBIUS_API_KEY` - Token Factory key. Missing = stub mode (deterministic canned outputs, visible badge).
- `NEBIUS_BASE_URL` - default `https://api.tokenfactory.nebius.com/v1/`.
- `ANTHROPIC_API_KEY` - optional closed baseline for the eval (OpenAI-compatible endpoint, `ANTHROPIC_BASE_URL` to override).
- `OPENAI_API_KEY`, `OPENAI_BASE_URL` - optional.

## Models (see `/models`)
Retrieval `Qwen/Qwen3-Embedding-8B`, pre-filter `nvidia/Nemotron-3_5-Lightning`, criterion check `nvidia/nemotron-3-super-120b-a12b`.
Fallbacks: Lightning -> Nemotron 3 Nano 30B A3B; Super -> Nemotron 3 Ultra 550B -> gpt-oss-120b (labelled in the UI).
Comparison only: gpt-oss-120b, Claude.
Ids and prices in `engine/models.ts` are placeholders until verified against the Token Factory catalog (TODO).

## Reliability and privacy
Temperature 0, seed 0, json_schema output (json_object fallback), zod validation with one retry, 2 attempts per model then fallback chain, in-memory response cache, per-call timeouts.
PII scrubber runs before every model call (including embeddings). Nothing is stored.

## Deploy
Production: https://matchlab-app.pages.dev (Cloudflare Pages proxy `deploy/pages-proxy/`, service-bound to the OpenNext worker `eligo`; deploy the proxy with `npm run deploy:pages`, the worker with `npm run deploy:cf`). Vercel mirror: https://matchlab-health.vercel.app.
```
npm run deploy:cf      # opennextjs-cloudflare build + deploy
npm run preview:cf     # local workerd preview
```
Secrets later (do not commit): `npx wrangler secret put NEBIUS_API_KEY` (same for `OPENAI_API_KEY`), then no redeploy needed.
Data (`data/`, `public/eval/latest.json`) is bundled at build time by `scripts/bundle-data.mjs` (runs via `predev`/`prebuild`/`pretest`, output `lib/generated/` is git-ignored), so Workers need no fs. Changing data means redeploying. `ELIGO_DATA_DIR` still opts into live fs reads on Node.

Vercel (parallel):
```
vercel deploy --prod
```
Set secrets later with `vercel env add NEBIUS_API_KEY production`, then redeploy.

## Eval (TREC CT, model advantage)
Re-run for real numbers (needs `NEBIUS_API_KEY`; add `ANTHROPIC_API_KEY` for the Claude row, `ANTHROPIC_MODEL` to override `claude-sonnet-5-5`):
```
node scripts/bundle-data.mjs && npx tsx eval/trec/run.ts --recalibrate --concurrency 5
```
Without a key it runs in stub mode (deterministic fake outputs, flagged on `/eval`). Flags: `--limit-patients N` (smoke), `--only bm25,cascade`, `--concurrency 6`, `--out public/eval`.
Calibration runs on TREC CT 2021 only (150 pairs), its wall clock is recorded in `public/eval/calibration.json`, the frozen settings are then tested once on TREC CT 2022 (300 pairs). Stub calibration is never reused for real runs. Results are cached in `eval/results/trec-cache.jsonl` by stage, model, pair, prompt hash and stub flag.
Outputs in `public/eval/`: `trec.json` (report), `trec-summary.csv`, `trec-pairs.csv|jsonl` (raw per-pair), `calibration.json`. Code: `eval/trec/`, page `app/eval/page.tsx`, data `data/` (+ `eval/datasets/trialgpt.json`).
