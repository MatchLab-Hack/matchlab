"""Serve the TrialMatch specialist on Modal: vLLM, NVIDIA Qwen3-Nemotron-32B-RLBFF + our LoRA, OpenAI-compatible.

NOTHING here runs by itself. Ansor approves every command that starts containers (see serve/README.md, route 3):

  modal secret create trialmatch-vllm VLLM_API_KEY=<random>       # clients send it as the Bearer token
  modal run serve/modal_app.py::upload                             # adapter + serving.json -> Volume (no GPU)
  modal run serve/modal_app.py::download_weights                   # base weights -> Volume on CPU (~$0.05)
  modal deploy serve/modal_app.py                                  # 1x H100 on demand, scales to zero
  modal run serve/modal_app.py::smoke                              # one request; prints the label + confidence

Base weights must match training. The job trains on the Qwen/Qwen3-32B architecture but starts from NVIDIA's
weights via from_checkpoint, so the adapter is a delta on Qwen3-Nemotron-32B-RLBFF and is served on exactly those
weights. If the job ran with --plain-qwen (train_job.json has from_checkpoint = null), `upload` records plain
Qwen/Qwen3-32B instead. The choice travels with the adapter in /adapters/serving.json on the Volume.

Model names on the server: "trialmatch" = base + LoRA (use this), "base" = the base alone (for A/B).
Logprobs: vLLM returns them on request (logprobs=true, top_logprobs<=20); label_confidence() below turns them into
P(label). APIs follow Modal 1.7 (`App.server`, checked with inspect on modal 1.7.0) and Modal's vLLM example
(https://modal.com/docs/examples/vllm_inference, vllm 0.21.0); vLLM LoRA flags:
https://docs.vllm.ai/en/latest/features/lora.html . Only `python -m py_compile` has been run on this file.
"""
import json
import math
import sys
from pathlib import Path

import modal

ROOT = Path(__file__).resolve().parents[1]
NEMOTRON = ("nvidia/Qwen3-Nemotron-32B-RLBFF", "9e794640bdb13ee1424f418b317fd10ac93683e4")
QWEN = ("Qwen/Qwen3-32B", "9216db5781bf21249d130ec9da846c4624c16137")
LORA_NAME = "trialmatch"
MAX_LORA_RANK = 16  # training rank (r16, alpha 32); vLLM accepts 8/16/32/64/...; must be >= the adapter's r
MAX_MODEL_LEN = 16384  # wave 1+2 train at context_length 16384; KV for 16K on Qwen3-32B is ~4 GB, fits beside BF16 weights on 80 GB
GPU = "H100"  # 80 GB: bf16 weights ~66 GB + KV cache for ~30k tokens. If OOM: FP8 = True, or GPU = "H200".
FP8 = False  # on-the-fly fp8 weights (halves memory, small quality risk); LoRA still applies in bf16
FAST_BOOT = True  # --enforce-eager: faster cold start (no CUDA-graph capture), somewhat slower decoding
PORT = 8000
MINUTES = 60
LABELS = ("eligible", "excluded", "not_relevant")

app = modal.App("trialmatch-specialist")
hf_cache = modal.Volume.from_name("huggingface-cache", create_if_missing=True)
vllm_cache = modal.Volume.from_name("vllm-cache", create_if_missing=True)
lora_vol = modal.Volume.from_name("trialmatch-lora", create_if_missing=True)
VOLUMES = {"/root/.cache/huggingface": hf_cache, "/root/.cache/vllm": vllm_cache, "/adapters": lora_vol}

image = (
    modal.Image.from_registry("nvidia/cuda:12.9.0-devel-ubuntu22.04", add_python="3.12")
    .entrypoint([])
    .uv_pip_install("vllm==0.21.0", "huggingface-hub[hf_xet]")
    .env({"HF_XET_HIGH_PERFORMANCE": "1", "VLLM_LOG_STATS_INTERVAL": "10"})
)


# ------------------------------------------------------------------ pure helpers (tested offline in tests/test_serve.py)
def base_for(from_checkpoint):
    """(repo, revision) the adapter must be served on, from train_job.json's from_checkpoint field."""
    if not from_checkpoint:
        return QWEN
    repo = from_checkpoint.get("repo") if isinstance(from_checkpoint, dict) else str(from_checkpoint)
    if repo == NEMOTRON[0]:
        return NEMOTRON
    if repo == QWEN[0]:
        return QWEN
    raise ValueError(f"unknown start weights {repo!r}: add its repo and revision to serve/modal_app.py")


def serving_config(job_record, adapter_cfg=None):
    """What `upload` writes to /adapters/serving.json: base weights + adapter facts for the server."""
    repo, rev = base_for(job_record.get("from_checkpoint"))
    cfg = {"base_model": repo, "revision": rev, "lora_name": LORA_NAME, "adapter_path": f"/adapters/{LORA_NAME}",
           "job_id": job_record.get("job_id"), "trained_on": job_record.get("model")}
    if adapter_cfg:
        r = adapter_cfg.get("r")
        if r and r > MAX_LORA_RANK:
            raise ValueError(f"adapter rank {r} > MAX_LORA_RANK {MAX_LORA_RANK}; raise MAX_LORA_RANK")
        cfg["adapter_r"] = r
        cfg["adapter_base_model_name_or_path"] = adapter_cfg.get("base_model_name_or_path")
    return cfg


def vllm_command(cfg, port=PORT, fast_boot=FAST_BOOT, fp8=FP8):
    """The `vllm serve` command line for a serving config."""
    cmd = ["vllm", "serve", cfg["base_model"], "--revision", cfg["revision"], "--served-model-name", "base",
           "--host", "0.0.0.0", "--port", str(port),
           "--max-model-len", str(MAX_MODEL_LEN), "--gpu-memory-utilization", "0.92",
           "--enable-lora", "--max-lora-rank", str(MAX_LORA_RANK), "--max-loras", str(1 + len(cfg.get("extra_loras") or {})),
           "--max-logprobs", "20", "--enable-prefix-caching", "--uvicorn-log-level", "warning"]
    if cfg.get("adapter_path"):  # no adapter uploaded yet: serve "base" only (LoRA support stays on)
        cmd += ["--lora-modules", f"{cfg['lora_name']}={cfg['adapter_path']}"]
        cmd += [f"{name}={path}" for name, path in (cfg.get("extra_loras") or {}).items()]  # e.g. A/B two waves
    cmd.append("--enforce-eager" if fast_boot else "--no-enforce-eager")
    if fp8:
        cmd += ["--quantization", "fp8"]
    return cmd


def label_confidence(logprobs_content):
    """P(label) from chat-completion logprobs (choices[0].logprobs.content: token, logprob, top_logprobs).

    Finds the token where the value after the last "label": starts and spreads its top alternatives over the three
    labels by prefix ("el"->eligible, "ex"->excluded, "not"->not_relevant). Returns {"label", "p", "dist"} or None.
    Ask for logprobs=True, top_logprobs=5 (vLLM allows up to --max-logprobs 20).
    """
    import re

    toks = [t if isinstance(t, dict) else t.model_dump() for t in (logprobs_content or [])]
    text, spans = "", []
    for t in toks:
        spans.append((len(text), len(text) + len(t["token"])))
        text += t["token"]
    m = None
    for m in re.finditer(r'"label"\s*:\s*"', text):
        pass
    if m is None:
        return None
    pos = m.end()  # first character of the label value
    i = next((k for k, (a, b) in enumerate(spans) if a <= pos < b), None)
    if i is None:
        return None
    t = toks[i]
    alts = t.get("top_logprobs") or [t]

    def which(tok):
        s = tok.rsplit('"', 1)[-1].strip().lower()
        hits = [L for L in LABELS if s and (L.startswith(s) or s.startswith(L))]
        return hits[0] if len(hits) == 1 else None

    dist = {L: 0.0 for L in LABELS}
    for a in alts:
        L = which(a["token"])
        if L:
            dist[L] += math.exp(a["logprob"])
    total = sum(dist.values())
    if total <= 0:
        return None
    dist = {L: round(p / total, 4) for L, p in dist.items()}
    chosen = which(t["token"]) or max(dist, key=dist.get)
    return {"label": chosen, "p": dist[chosen], "dist": dist}


# ------------------------------------------------------------------ Modal functions
@app.server(
    image=image, gpu=GPU, volumes=VOLUMES, port=PORT,
    secrets=[modal.Secret.from_name("trialmatch-vllm")],  # VLLM_API_KEY: vLLM then requires it as Bearer token
    min_containers=0,  # scale to zero: no GPU bill while idle
    scaledown_window=10 * MINUTES,  # stay warm 10 min after the last request (each restart = cold start)
    startup_timeout=30 * MINUTES,  # first start downloads ~66 GB unless download_weights ran first
    target_concurrency=16, max_containers=1,  # one H100 at most: caps spend at ~$4.29/h
    unauthenticated=True,  # Modal's proxy is open; vLLM's --api-key (VLLM_API_KEY) is the lock
)
class Specialist:
    @modal.enter()
    def start(self):
        import subprocess

        cfg_path = Path("/adapters/serving.json")
        if cfg_path.exists():
            cfg = json.loads(cfg_path.read_text())
            if cfg.get("adapter_path") and not Path(cfg["adapter_path"], "adapter_config.json").exists():
                print("serving.json names", cfg["adapter_path"], "but it holds no adapter: serving base only", flush=True)
                cfg["adapter_path"] = None
        else:  # no adapter uploaded yet: plain Nemotron base under the name "base"
            print("no /adapters/serving.json: serving the base model only", flush=True)
            cfg = {"base_model": NEMOTRON[0], "revision": NEMOTRON[1], "lora_name": LORA_NAME, "adapter_path": None}
        cmd = vllm_command(cfg)
        print("starting:", " ".join(cmd), flush=True)
        self.process = subprocess.Popen(cmd)

    @modal.exit()
    def stop(self):
        self.process.terminate()


@app.function(image=image, volumes=VOLUMES, timeout=60 * MINUTES, cpu=4, memory=8192)
def fetch_weights(repo: str, revision: str):
    from huggingface_hub import snapshot_download

    path = snapshot_download(repo, revision=revision, ignore_patterns=["*.pt", "*.bin", "original/*"])
    hf_cache.commit()
    return path


@app.local_entrypoint()
def download_weights():
    """Pre-cache the base weights named in serving.json (CPU only) so the first GPU start does not pay for it."""
    import io

    buf = io.BytesIO()
    for chunk in lora_vol.read_file("serving.json"):
        buf.write(chunk)
    cfg = json.loads(buf.getvalue())
    print("caching", cfg["base_model"], cfg["revision"], "->", fetch_weights.remote(cfg["base_model"], cfg["revision"]))


@app.local_entrypoint()
def upload(job_id: str = ""):
    """Copy data/checkpoints/<job_id>/ (from scripts/download_checkpoint.py --download) + serving.json to the Volume."""
    sys.path.insert(0, str(ROOT))
    from scripts.download_checkpoint import checkpoint_dir, find_adapter, job_record, verify_adapter

    rec = job_record() or {}
    job_id = job_id or rec.get("job_id")
    if not job_id:
        sys.exit("no job id: pass --job-id or create data/runs/train_job.json")
    if rec.get("job_id") != job_id:  # several jobs: find the record for this one among data/runs/train_job*.json
        recs = [json.loads(f.read_text()) for f in sorted((ROOT / "data/runs").glob("train_job*.json"))]
        rec = next((r for r in recs if r.get("job_id") == job_id), None)
        if rec is None:
            sys.exit(f"no data/runs/train_job*.json for {job_id}: cannot tell the start weights")
    folder = checkpoint_dir(ROOT, job_id)
    ok, info, problems = verify_adapter(folder)
    if not ok:
        sys.exit(f"{folder} is not a usable adapter: {problems}; run scripts/download_checkpoint.py --download")
    adir = find_adapter(folder)
    cfg = serving_config(rec, json.loads((adir / "adapter_config.json").read_text()))
    print("serving config:", json.dumps(cfg))
    with lora_vol.batch_upload(force=True) as batch:
        for f in sorted(adir.iterdir()):
            if f.is_file() and f.name.startswith(("adapter_", "tokenizer", "special_tokens", "chat_template")):
                batch.put_file(f, f"/{LORA_NAME}/{f.name}")
        batch.put_file(io_bytes(json.dumps(cfg, indent=1)), "/serving.json")
    print(f"uploaded {adir} -> volume trialmatch-lora:/{LORA_NAME}")


@app.local_entrypoint()
def set_base(base: str = "nemotron"):
    """Serve a base model alone (no adapter) as "base": --base nemotron | qwen. Overwrites serving.json.

    Takes effect at the next container start: `modal app stop trialmatch-specialist -y` then `modal deploy` again.
    """
    repo, rev = {"nemotron": NEMOTRON, "qwen": QWEN}[base]
    cfg = {"base_model": repo, "revision": rev, "lora_name": LORA_NAME, "adapter_path": None}
    with lora_vol.batch_upload(force=True) as batch:
        batch.put_file(io_bytes(json.dumps(cfg, indent=1)), "/serving.json")
    print("serving.json ->", json.dumps(cfg))


@app.local_entrypoint()
def use_adapter(path: str = "/adapters/modal-wave1", base: str = "qwen", tag: str = "modal-wave1", extra: str = ""):
    """Serve an adapter that is already on the Volume (e.g. trained on Modal by scripts/modal_train.py) as "trialmatch".

    Writes serving.json only; the adapter files stay where they are. Takes effect at the next container start.
    """
    repo, rev = {"nemotron": NEMOTRON, "qwen": QWEN}[base]
    rel = path.removeprefix("/adapters").lstrip("/")
    files = {e.path for e in lora_vol.listdir(rel)}
    if not any(f.endswith("adapter_config.json") for f in files):
        raise SystemExit(f"no adapter_config.json under {path} on volume trialmatch-lora (found {sorted(files)[:8]})")
    cfg = {"base_model": repo, "revision": rev, "lora_name": LORA_NAME, "adapter_path": path, "job_id": tag,
           "trained_on": repo}
    if extra:  # "name=/adapters/x,name2=/adapters/y": served next to "trialmatch" for side-by-side scoring
        cfg["extra_loras"] = dict(kv.split("=", 1) for kv in extra.split(","))
    with lora_vol.batch_upload(force=True) as batch:
        batch.put_file(io_bytes(json.dumps(cfg, indent=1)), "/serving.json")
    print("serving.json ->", json.dumps(cfg))


def io_bytes(s):
    import io

    return io.BytesIO(s.encode())


@app.local_entrypoint()
def smoke(pair_index: int = 0):
    """One real request through the deployed server: prints the label, P(label) and the latency."""
    import os
    import time

    from openai import OpenAI

    sys.path.insert(0, str(ROOT))
    from trialmatch.core import STUDENT_SYSTEM, user_message

    url = Specialist.get_url()
    key = os.environ.get("VLLM_API_KEY") or sys.exit("export VLLM_API_KEY (same value as the trialmatch-vllm secret)")
    client = OpenAI(base_url=f"{url}/v1", api_key=key, timeout=30 * MINUTES)
    topics = json.loads((ROOT / "data/topics.json").read_text())["2022"]
    note = list(topics.values())[pair_index]
    trial = {"nct_id": "NCT-SMOKE", "title": "Smoke test", "conditions": [], "sex": "ALL", "min_age": "18 Years",
             "max_age": "N/A", "healthy_volunteers": "No", "inclusion": ["Age 18 or older"], "exclusion": ["Pregnancy"]}
    t0 = time.time()
    r = client.chat.completions.create(
        model=LORA_NAME, temperature=0, max_tokens=1024, logprobs=True, top_logprobs=5,
        messages=[{"role": "system", "content": STUDENT_SYSTEM}, {"role": "user", "content": user_message(note, trial)}],
        extra_body={"chat_template_kwargs": {"enable_thinking": False}})
    print(f"{time.time() - t0:.1f} s  (includes cold start if the server was idle)")
    print(r.choices[0].message.content)
    print("confidence:", label_confidence(r.choices[0].logprobs.content))
