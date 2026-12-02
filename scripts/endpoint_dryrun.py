"""Build and print (never send, by default) the Token Factory request that would serve our fine-tuned model.

  python scripts/endpoint_dryrun.py                                   # dedicated endpoint, Qwen3-32B, 1x H100, eu-north1
  python scripts/endpoint_dryrun.py --custom-weights-id <id from Nebius Support>
  python scripts/endpoint_dryrun.py --route serverless-lora           # per-token "Qwen3-32B-LoRa" route (see below)
  python scripts/endpoint_dryrun.py --check-templates                 # read-only GET: re-check model/GPU/region combos

THIS SCRIPT DOES NOT CREATE ANYTHING unless `--go` is passed AND the environment has CONFIRM_ENDPOINT=yes. Creating an
endpoint needs Ansor's approval: a dedicated endpoint bills $4.70 per GPU-hour from the moment it is ready
(min_replicas >= 1, no scale to zero), i.e. $112.80 per day for 1x H100.

Route 1, dedicated endpoint (shape CONFIRMED, 2026-12-02):
  POST https://api.tokenfactory.nebius.com/v0/dedicated_endpoints, body DedicatedEndpointCreateRequest
  - docs: https://docs.tokenfactory.nebius.com/ai-models-inference/dedicated-endpoints/deploy-api
  - schema: https://docs.tokenfactory.nebius.com/api-reference/dedicated-endpoints/create-dedicated-endpoint
    (OpenAPI 20261201-b86ccf7f6): name, model_name, flavor_name, gpu_type, region, gpu_count, scaling{min,max}_replicas
    required; optional description, routing_key ("dedicated/..."), custom_weights_id, reservation_policy.
  - GET /v0/dedicated_endpoints/templates (run read-only on 2026-12-02): Qwen/Qwen3-32B flavor "base" (fp8,
    base_model_slug Qwen/Qwen3-32B-FP8) on gpu-h100-sxm is allowed in eu-north1 with 1/2/4/8 GPUs.
  NOT CONFIRMED: how to obtain a custom_weights_id. No public endpoint creates one; custom weights are beta and
  enabled by Nebius Support (https://docs.tokenfactory.nebius.com/ai-models-inference/dedicated-endpoints/custom-weights).
  Also unknown: whether they accept a LoRA adapter or need merged weights. Our adapter is a delta on
  Qwen3-Nemotron-32B-RLBFF, so the safe ask is MERGED weights (adapter folded into the Nemotron weights; Nebius merge
  script: https://docs.tokenfactory.nebius.com/post-training/merge-moe-lora-weights).

Route 2, per-token "Qwen3-32B-LoRa" ($0.10 / $0.30 per 1M tokens in the console; shape NOT CONFIRMED):
  POST https://api.tokenfactory.nebius.com/v0/models {"source": "<job_id>:<checkpoint_id>", "base_model": ..., "name": ...}
  Source: a community guide (github.com/arindam200/nebius-skills, nebius-deploy-lora), from a Nebius docs page that is
  gone now (post-training/deploy-custom-model returns 404). The path is not in today's OpenAPI spec, but GET /v0/models
  answers 405 (method not allowed) rather than 404, so a POST route may still exist. CAUTION: this applies the adapter
  to Nebius's own Qwen3-32B weights, not to the Nemotron weights it was trained on; only a --plain-qwen run matches.

Exit codes: 0 dry run printed, 1 --go refused, 2 bad arguments.
"""
import argparse
import json
import os
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CONTROL = "https://api.tokenfactory.nebius.com"
PRICE_PER_GPU_HOUR = 4.70
PLACEHOLDER = "<custom_weights_id from Nebius Support>"
# GET /v0/dedicated_endpoints/templates, 2026-12-02, Qwen/Qwen3-32B
TEMPLATES = {("Qwen/Qwen3-32B", "base"): {"gpu-h100-sxm": {"eu-north1": (1, 2, 4, 8)},
                                          "gpu-h200-sxm": {"us-central1": (1, 2, 4, 8)}},
             ("Qwen/Qwen3-32B", "fast"): {"gpu-h100-sxm": {"eu-north1": (4, 8)},
                                          "gpu-h200-sxm": {"us-central1": (4, 8)}}}
APPROVAL = "needs Ansor's approval: creating an endpoint spends money"


def load_env(root=ROOT):
    env = Path(root) / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def build_dedicated(custom_weights_id=None, name="trialmatch-specialist", model="Qwen/Qwen3-32B", flavor="base",
                    gpu_type="gpu-h100-sxm", gpu_count=1, region="eu-north1", min_replicas=1, max_replicas=1):
    body = {"name": name, "description": "TrialMatch specialist: Qwen3-Nemotron-32B-RLBFF + LoRA (merged)",
            "model_name": model, "flavor_name": flavor, "gpu_type": gpu_type, "gpu_count": gpu_count,
            "region": region, "custom_weights_id": custom_weights_id or PLACEHOLDER,
            "scaling": {"min_replicas": min_replicas, "max_replicas": max_replicas}}
    return {"method": "POST", "url": f"{CONTROL}/v0/dedicated_endpoints", "json": body}


def build_serverless_lora(job_id, checkpoint_id, base_model="Qwen/Qwen3-32B", name="trialmatch-lora"):
    body = {"source": f"{job_id}:{checkpoint_id}", "base_model": base_model, "name": name,
            "description": "TrialMatch specialist LoRA"}
    return {"method": "POST", "url": f"{CONTROL}/v0/models", "json": body}


def validate_dedicated(body):
    """Problems with a dedicated-endpoint body, checked against the template snapshot and the schema."""
    problems = []
    combos = TEMPLATES.get((body["model_name"], body["flavor_name"]))
    if combos is None:
        problems.append(f"no template for {body['model_name']} / {body['flavor_name']} in the snapshot")
    else:
        counts = combos.get(body["gpu_type"], {}).get(body["region"])
        if counts is None:
            problems.append(f"{body['gpu_type']} is not offered in {body['region']} for this model")
        elif body["gpu_count"] not in counts:
            problems.append(f"gpu_count {body['gpu_count']} not allowed (allowed: {list(counts)})")
    s = body["scaling"]
    if s["min_replicas"] < 1 or s["max_replicas"] < s["min_replicas"]:
        problems.append("scaling: need 1 <= min_replicas <= max_replicas (schema minimum is 1: no scale to zero)")
    if not body.get("custom_weights_id") or body["custom_weights_id"] == PLACEHOLDER:
        problems.append("custom_weights_id missing: without it the endpoint serves plain Qwen3-32B, not our model")
    return problems


def cost(gpu_count, replicas):
    per_hour = PRICE_PER_GPU_HOUR * gpu_count * replicas
    return f"${per_hour:.2f}/hour while ready = ${per_hour * 24:.2f}/day ({gpu_count} GPU x {replicas} replica(s) x ${PRICE_PER_GPU_HOUR}/GPU-h)"


def gate(go, env):
    """(allowed, reason). --go alone is never enough: CONFIRM_ENDPOINT=yes must be set too."""
    if not go:
        return False, "dry run (pass --go with CONFIRM_ENDPOINT=yes to send)"
    if env.get("CONFIRM_ENDPOINT") != "yes":
        return False, "REFUSED: --go needs CONFIRM_ENDPOINT=yes in the environment"
    return True, "sending"


def curl(req):
    return (f"curl -sS -X {req['method']} '{req['url']}' \\\n  -H \"Authorization: Bearer $NEBIUS_API_KEY\" "
            f"-H 'Content-Type: application/json' \\\n  -d '{json.dumps(req['json'])}'")


def send(req, api_key):
    r = urllib.request.Request(req["url"], method=req["method"], data=json.dumps(req["json"]).encode(),
                               headers={"Authorization": f"Bearer {api_key}", "Content-Type": "application/json"})
    with urllib.request.urlopen(r, timeout=60) as resp:
        return json.loads(resp.read() or b"{}")


def get_templates(api_key):
    r = urllib.request.Request(f"{CONTROL}/v0/dedicated_endpoints/templates", headers={"Authorization": f"Bearer {api_key}"})
    with urllib.request.urlopen(r, timeout=30) as resp:
        return json.loads(resp.read())


def main(argv=None, env=None, sender=send):
    env = os.environ if env is None else env
    ap = argparse.ArgumentParser()
    ap.add_argument("--route", choices=["dedicated", "serverless-lora"], default="dedicated")
    ap.add_argument("--custom-weights-id")
    ap.add_argument("--gpu-count", type=int, default=1)
    ap.add_argument("--region", default="eu-north1")
    ap.add_argument("--max-replicas", type=int, default=1)
    ap.add_argument("--job-id", help="serverless-lora: default from data/runs/train_job.json")
    ap.add_argument("--checkpoint-id", help="serverless-lora: the final checkpoint (scripts/download_checkpoint.py)")
    ap.add_argument("--check-templates", action="store_true", help="read-only GET of the live templates")
    ap.add_argument("--go", action="store_true", help="send the create request (also needs CONFIRM_ENDPOINT=yes)")
    a = ap.parse_args(argv)

    if a.route == "dedicated":
        req = build_dedicated(a.custom_weights_id, gpu_count=a.gpu_count, region=a.region, max_replicas=a.max_replicas)
        problems = validate_dedicated(req["json"])
        price = cost(a.gpu_count, 1) + (f"; up to x{a.max_replicas} when scaled out" if a.max_replicas > 1 else "")
        shape = "CONFIRMED (docs + OpenAPI 20261201-b86ccf7f6); custom_weights_id source NOT confirmed (Nebius Support)"
    else:
        rec_path = ROOT / "data/runs/train_job.json"
        rec = json.loads(rec_path.read_text()) if rec_path.exists() else {}
        job_id = a.job_id or rec.get("job_id") or "<job_id>"
        req = build_serverless_lora(job_id, a.checkpoint_id or "<checkpoint_id>")
        problems = [p for p in (
            "job id missing" if job_id.startswith("<") else None,
            "checkpoint id missing" if not a.checkpoint_id else None,
            "warn: base mismatch: the adapter was trained on Qwen3-Nemotron-32B-RLBFF weights; this route applies it to "
            "Nebius's Qwen3-32B (expect worse labels; fine for a --plain-qwen run)" if (rec.get("from_checkpoint") or not rec) else None) if p]
        price = "$0.10 / 1M input, $0.30 / 1M output tokens (console price for Qwen3-32B-LoRa; no hourly charge)"
        shape = "NOT CONFIRMED (community guide; route absent from today's OpenAPI spec)"

    print(f"route: {a.route}\nAPI shape: {shape}\ncost: {price}\n")
    print(json.dumps(req, indent=1))
    print("\nequivalent curl (not run):\n" + curl(req))
    for p in problems:
        print("  problem:", p)

    if a.check_templates:
        load_env()
        tpl = get_templates(env.get("NEBIUS_API_KEY") or os.environ.get("NEBIUS_API_KEY", ""))
        for m in tpl.get("data", []):
            if m.get("name") == req["json"].get("model_name", req["json"].get("base_model")):
                print("live template:", json.dumps(m.get("flavors"), indent=1))

    allowed, reason = gate(a.go, env)
    print(f"\n{APPROVAL}\n{reason}")
    if not allowed:
        return 1 if a.go else 0
    if [p for p in problems if not p.startswith("warn:")]:
        print("REFUSED: fix the problems above first")
        return 1
    load_env()
    out = sender(req, env.get("NEBIUS_API_KEY") or os.environ["NEBIUS_API_KEY"])
    print(json.dumps(out, indent=1))
    if a.route == "dedicated":
        ep = out.get("endpoint", {})
        print(f"\nendpoint_id {ep.get('id')} routing_key {ep.get('routing_key')}; billing starts when status is ready.\n"
              f"DELETE it when done: curl -sS -X DELETE '{CONTROL}/v0/dedicated_endpoints/{ep.get('id')}' "
              "-H \"Authorization: Bearer $NEBIUS_API_KEY\"")
    return 0


if __name__ == "__main__":
    sys.exit(main())
