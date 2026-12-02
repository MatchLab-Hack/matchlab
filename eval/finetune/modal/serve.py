"""Serve Qwen/Qwen3-8B with vLLM (OpenAI-compatible) on Modal, with optional LoRA adapter.

Deploy:  modal deploy serve.py
Base URL: https://<workspace>--matchlab-ft-qwen3-8b-serve.modal.run/v1
LoRA: put adapter at volume path /current (see upload_adapter.sh), then redeploy.
"""

import json
import os
import subprocess

import modal

MODEL = "Qwen/Qwen3-8B"
ADAPTER_DIR = "/adapters/current"

image = (
    modal.Image.debian_slim(python_version="3.12")
    # vllm 0.15.1: Qwen3 + LoRA supported; --default-chat-template-kwargs exists since 0.14.0
    .uv_pip_install("vllm==0.15.1", "huggingface_hub[hf_xet]")
    .env({"HF_XET_HIGH_PERFORMANCE": "1"})
)

hf_cache = modal.Volume.from_name("matchlab-ft-hf-cache", create_if_missing=True)
adapters = modal.Volume.from_name("matchlab-ft-adapters", create_if_missing=True)

app = modal.App("matchlab-ft-qwen3-8b")


@app.function(
    image=image,
    gpu="L40S",
    scaledown_window=600,
    timeout=3600,
    max_containers=1,
    volumes={"/root/.cache/huggingface": hf_cache, "/adapters": adapters},
)
@modal.concurrent(max_inputs=64)
@modal.web_server(port=8000, startup_timeout=900)
def serve():
    cmd = [
        "vllm", "serve", MODEL,
        "--host", "0.0.0.0", "--port", "8000",
        "--served-model-name", "qwen3-8b",
        "--max-model-len", "8192",
        "--enable-lora", "--max-lora-rank", "64", "--max-loras", "4",
        "--gpu-memory-utilization", "0.90",
        "--default-chat-template-kwargs", json.dumps({"enable_thinking": False}),
    ]
    # every /adapters/<name>/ with adapter_config.json is served as model "<name>"
    mods = [f"{d}=/adapters/{d}" for d in sorted(os.listdir("/adapters")) if os.path.exists(f"/adapters/{d}/adapter_config.json")]
    if mods:
        cmd += ["--lora-modules", *mods]
        print("LoRA adapters:", mods)
    else:
        print("No adapters in /adapters; serving base model only")
    print("Launching:", " ".join(cmd))
    subprocess.Popen(cmd)
