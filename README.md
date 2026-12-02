# health-hack

Hackathon scaffold: Next.js (App Router, TypeScript, Tailwind) + OpenAI-compatible client for Nebius Token Factory + eval harness.

Production: https://health-hack-ten.vercel.app (pages: `/`, `/eval`, `/models`)

## Run
```
npm install
cp .env.example .env.local   # optional; without NEBIUS_API_KEY the app runs in stub mode
npm run dev
npm test
npm run build
```

## Env vars
- `NEBIUS_API_KEY` - Token Factory key. Missing = stub mode (canned deterministic responses, "stub mode" badge in the header).
- `NEBIUS_BASE_URL` - default `https://api.tokenfactory.nebius.com/v1/` (endpoint verified reachable, returns 401 without key; confirm against Nebius docs when the key arrives).
- `OPENAI_API_KEY`, `OPENAI_BASE_URL` - optional closed baseline (`gpt-4o-mini`), disclosed as closed on `/models`.

Keys are read server-side only (`lib/llm.ts`, `app/api/run/route.ts`).

## Code map
- `lib/models.ts` - model registry (id, provider, role, modality, price per 1M tokens). Model ids and prices are placeholders (TODO, marked `*` on `/models`) until the catalog report lands.
- `lib/llm.ts` - `chat()`, `chatJSON(schema)` (zod, one retry), `vision()` (image or PDF as base64 data URL). All return `{output, usage, latencyMs, costUsd, model}`.
- `app/api/run/route.ts` - POST `{text?, fileDataUrl?, model?}`.
- `eval/` - harness; tasks in `eval/tasks/` (prompt builder, scorer, rule-based baseline).

## Eval
```
npm run eval -- --dataset eval/datasets/sample-labs.jsonl --models none,meta-llama/Llama-3.3-70B-Instruct,gpt-4o-mini --runs 3
```
Optional: `--task lab-extract --concurrency 4 --timeout 60000`.
Dataset rows: `{id, input: {text?, imagePath?}, expected}`. Model `none` runs the rule-based baseline.
Writes `eval/results/<timestamp>.csv|.md` (git-ignored) and `public/eval/latest.json`, which `/eval` renders (stable eval-sheet link). In stub mode the report is flagged as not real. Commit `public/eval/latest.json` after a real run, then redeploy.

## Deploy
```
vercel deploy --prod
```
Set secrets later with `vercel env add NEBIUS_API_KEY production`, then redeploy.
