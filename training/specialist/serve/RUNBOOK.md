# Modal runbook: serve and score the TrialMatch LoRA

Run from the repo root. `M=.venv/bin/modal`. Workspace/profile `thewingthewong`. App `trialmatch-specialist`,
1x H100, scales to zero after 10 idle minutes, at most one container (about $4.29/h while up).

The secret `trialmatch-vllm` (VLLM_API_KEY) exists. The same key lives only in `data/serve_secrets.env` (gitignored).
Load it into the shell without printing it: `set -a; . data/serve_secrets.env; set +a`.

## 0. Once: base weights into the Volume (CPU only, ~65.5 GB, about $0.05)

```bash
$M run serve/modal_app.py::fetch_weights --repo nvidia/Qwen3-Nemotron-32B-RLBFF --revision 9e794640bdb13ee1424f418b317fd10ac93683e4
```

For a LoRA trained on plain Qwen3-32B (`from_checkpoint: null`), also cache
`--repo Qwen/Qwen3-32B --revision 9216db5781bf21249d130ec9da846c4624c16137`. Skips files already cached, so it is safe to re-run. Without it the first GPU start downloads the weights itself.

## a. Upload the LoRA adapter

```bash
.venv/bin/python scripts/download_checkpoint.py --download     # final checkpoint -> data/checkpoints/<job_id>/ (job must be succeeded)
$M run serve/modal_app.py::upload --job-id <job_id>            # adapter files + serving.json -> Volume trialmatch-lora
```

`upload` finds the job's record among `data/runs/train_job*.json` and reads `from_checkpoint` to pick the base
weights (Nemotron-RLBFF, or plain Qwen3-32B when it is null).
The server reads `serving.json` only when a container starts: if one is running, stop the app (d) and deploy again.
With no adapter on the Volume the server still starts and serves only `base` (Nemotron by default). To serve a base
alone: `$M run serve/modal_app.py::set_base --base qwen` (or `nemotron`); this replaces serving.json, so run
`upload` again afterwards to serve the adapter.

## b. Deploy

```bash
$M deploy serve/modal_app.py
```

URL: `https://thewingthewong--trialmatch-specialist-specialist.us-east.modal.direct` (deploy prints it). Deploying
starts nothing. The first request starts the H100, but this URL answers **503 while the server is cold**, so warm it
first and only then score: retry one small request every 30 s until it returns 200. Measured 2026-12-02 on plain
Qwen3-32B with the weights already in the Volume: ready after about 3 min (weights load in 45 s, 61.3 GiB).

## c. Score

```bash
set -a; . data/serve_secrets.env; set +a
URL=https://thewingthewong--trialmatch-specialist-specialist.us-east.modal.direct
.venv/bin/python scripts/run_model.py --testset matchlab300 --system student --thinking off \
  --base-url $URL/v1 --api-key-env VLLM_API_KEY --model trialmatch --tag nemo32_lora --budget 5 --concurrency 16
.venv/bin/python scripts/run_model.py --split dev --system student --thinking off \
  --base-url $URL/v1 --api-key-env VLLM_API_KEY --model trialmatch --tag nemo32_lora --budget 5 --concurrency 16
```

`--model base` scores the untrained base on the same server. `--thinking off` sends `enable_thinking: false`; the
Nemotron chat template then inserts an empty `<think></think>` block, so the answer is the JSON directly.
The Meter prices these models at its default rate; the real cost is GPU time. Measured: both runs in parallel
(464 pairs) took 9.5 min, about 0.8 pairs/s overall; the untrained-base run cost about $0.85 of H100 time.

## d. Stop

```bash
$M app stop trialmatch-specialist -y     # containers gone, GPU billing stops; weights stay in the Volume
$M app list                              # check: state "stopped"
```

To serve again later, run (b) again.
