# Serving the TrialMatch specialist

Nothing here is deployed. Every command that creates an endpoint or starts a GPU needs Ansor's go.

## Step 0: get the adapter (free, read-only)

```bash
python scripts/download_checkpoint.py              # list the job's checkpoints and files (job id from data/runs/train_job.json)
python scripts/download_checkpoint.py --download   # final checkpoint -> data/checkpoints/<job_id>/, checks it is a PEFT LoRA
```

It refuses to download until the job is `succeeded`, then checks for `adapter_config.json` and `adapter_model.safetensors`
(rank 16, readable safetensors header) and writes `manifest.json` next to them. `data/checkpoints/` gets its own
`.gitignore`, so the weights never reach git.

## Which base weights the adapter belongs on

The job names `Qwen/Qwen3-32B` as its model (the architecture Token Factory trains) but starts from
`nvidia/Qwen3-Nemotron-32B-RLBFF` through `from_checkpoint`. The LoRA is a delta on **the Nemotron weights**, so it
must be applied to exactly those weights. On plain Qwen3-32B it loads without error but gives worse answers, with no
warning.

- `data/runs/train_job.json` has `"from_checkpoint": {"type": "hf", "repo": "nvidia/Qwen3-Nemotron-32B-RLBFF"}`
  -> serve on Qwen3-Nemotron-32B-RLBFF (the default).
- `"from_checkpoint": null` (job launched with `--plain-qwen`) -> serve on plain `Qwen/Qwen3-32B`.

`serve/modal_app.py::upload` reads this field and writes the choice into `serving.json` next to the adapter, so the
server cannot pick the wrong base.

## The three routes, in order of preference

| # | Route | Status | Cost | Cold start |
|---|---|---|---|---|
| 1 | Token Factory **dedicated endpoint** with custom weights | Request shape confirmed; custom weights are beta and need Nebius Support (request pending) | **$4.70/GPU-hour**, 1x H100 = $4.70/h = $112.80/day while ready. No scale to zero (`min_replicas >= 1`); delete it to stop billing | Provisioning "several minutes" (docs); not billed until ready |
| 2 | Token Factory **per-token "Qwen3-32B-LoRa"** | Price in the console, API not in today's docs | **$0.10 / 1M input, $0.30 / 1M output**, no hourly charge. Full matchlab300 run (~300 pairs x ~2.5k tokens) is about $0.10 | None expected (serverless) |
| 3 | **Modal**, vLLM on 1x H100, scales to zero | Code ready (`serve/modal_app.py`), compiles, never deployed | about **$4.29/h** (H100 $0.001192/s) only while a container is up, plus 10 min idle before scale-down | First start 5-15 min (66 GB weights, faster after `download_weights`); later starts 2-4 min |

### Route 1: dedicated endpoint with custom weights

```bash
python scripts/endpoint_dryrun.py                                    # prints the request, sends nothing
python scripts/endpoint_dryrun.py --check-templates                  # read-only: live model/GPU/region combinations
python scripts/endpoint_dryrun.py --custom-weights-id <id>           # once Nebius Support gives us an id
CONFIRM_ENDPOINT=yes python scripts/endpoint_dryrun.py --custom-weights-id <id> --go   # CREATES IT: Ansor only
```

- The request is `POST https://api.tokenfactory.nebius.com/v0/dedicated_endpoints` with `model_name: Qwen/Qwen3-32B`,
  `flavor_name: base`, `gpu_type: gpu-h100-sxm`, `gpu_count: 1`, `region: eu-north1`, `scaling {1, 1}`, and
  `custom_weights_id`. Checked against the
  [create-endpoint schema](https://docs.tokenfactory.nebius.com/api-reference/dedicated-endpoints/create-dedicated-endpoint)
  and a read-only templates call on 2026-12-02 (the `base` flavor is fp8; H100 is offered only in eu-north1).
- No public API creates a `custom_weights_id`. Ask Nebius Support
  ([custom weights](https://docs.tokenfactory.nebius.com/ai-models-inference/dedicated-endpoints/custom-weights)) and
  give them **merged** weights: the adapter folded into Qwen3-Nemotron-32B-RLBFF (Nebius merge script:
  [merge LoRA weights](https://docs.tokenfactory.nebius.com/post-training/merge-moe-lora-weights)). Ask them whether
  a LoRA on custom base weights is accepted, and whether the fp8 `base` flavor re-quantizes our bf16 weights.
- Inference uses the returned `routing_key` as `model` (OpenAI-compatible `/v1`):
  `python scripts/run_model.py --testset matchlab300 --system student --thinking off --model <routing_key>`.
- Stop billing: `curl -X DELETE https://api.tokenfactory.nebius.com/v0/dedicated_endpoints/<endpoint_id> -H "Authorization: Bearer $NEBIUS_API_KEY"`.

### Route 2: per-token "Qwen3-32B-LoRa"

```bash
python scripts/endpoint_dryrun.py --route serverless-lora --checkpoint-id <final checkpoint id>   # prints, sends nothing
```

- The likely call is `POST /v0/models {"source": "<job_id>:<checkpoint_id>", "base_model": "Qwen/Qwen3-32B", "name": ...}`.
  The deployed model is then named `Qwen/Qwen3-32B-LoRa:<name>-<suffix>`. This shape comes from a community guide
  (github.com/arindam200/nebius-skills, `nebius-deploy-lora`) that copied a Nebius docs page that now returns 404.
  `GET /v0/models` answers 405 (path exists, method not allowed), so the POST may still work. **Not confirmed.**
- **Base mismatch:** this route puts the adapter on Nebius's own Qwen3-32B weights, not the Nemotron weights it was
  trained on. For the Nemotron run, expect worse labels than training suggests. It is a clean match only for a
  `--plain-qwen` run. Score it on matchlab300 before trusting it.

### Route 3: Modal (vLLM)

```bash
pip install modal && modal setup                                       # once, browser login
modal secret create trialmatch-vllm VLLM_API_KEY=$(openssl rand -hex 24)  # the server's bearer token; keep it in .env as VLLM_API_KEY
modal run serve/modal_app.py::upload                                   # adapter + serving.json -> Volume "trialmatch-lora" (no GPU)
modal run serve/modal_app.py::download_weights                         # base weights -> Volume on CPU, about $0.05, saves GPU minutes
modal deploy serve/modal_app.py                                        # Ansor only: creates the scale-to-zero H100 server
VLLM_API_KEY=... modal run serve/modal_app.py::smoke                   # one request: label, P(label), latency
```

- vLLM 0.21 serves `Qwen3-Nemotron-32B-RLBFF` (pinned revision) with `--enable-lora --max-lora-rank 16
  --max-model-len 16384 --max-logprobs 20`. Model names: `trialmatch` (base + LoRA) and `base` (A/B baseline).
- 1x H100, `min_containers=0`, `max_containers=1` (spend capped at one GPU), `scaledown_window` 10 min. bf16 weights
  are about 66 GB of the 80 GB; if it runs out of memory set `FP8 = True` or `GPU = "H200"` in the file.
- `FAST_BOOT = True` (`--enforce-eager`) trades some decode speed for a faster cold start. While the server is cold,
  requests wait (Modal holds them until `startup_timeout`, 30 min). Send one warm-up request before a demo.
- Score it with the same harness. `run_model.py` sends `NEBIUS_API_KEY` as the bearer token, so override it:
  `NEBIUS_API_KEY=$VLLM_API_KEY python scripts/run_model.py --testset matchlab300 --system student --thinking off --base-url https://<workspace>--trialmatch-specialist-specialist.modal.run/v1 --model trialmatch`
  (`modal deploy` prints the exact URL).

## Label confidence from logprobs

All three routes are OpenAI-compatible. Ask for `logprobs=True, top_logprobs=5` and pass
`response.choices[0].logprobs.content` to `serve.modal_app.label_confidence()`. It finds the first token of the
`"label"` value and returns `{"label", "p", "dist"}` over eligible / excluded / not_relevant. Whether Token Factory
returns logprobs for routes 1 and 2 is not confirmed yet; vLLM (route 3) does.
