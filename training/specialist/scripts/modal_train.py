"""Backup trainer: the same LoRA SFT as the Token Factory job, on Modal GPUs.

Why: Token Factory job ftjob-a076e73c sat at 0 steps for 25+ minutes after "Training started".
This trains Qwen/Qwen3-32B on the identical wave-1 files (data/sft_wave1/, downloaded from the
Token Factory file ids) with the same hyperparameters: LoRA r16 / alpha 32 / dropout 0.05 on all
linear layers, lr 1e-4, warmup 5%, 1 epoch, effective batch 16, loss on the assistant answer only.

The prompt is built exactly like serving with thinking off (Qwen3 chat template,
enable_thinking=False), so the adapter matches serve/modal_app.py + the specialist client.

Run (detached, ~25-40 min on 4x H200):
  modal run --detach scripts/modal_train.py                                   # wave 1 (default)
  WAVE=wave2 modal run --detach scripts/modal_train.py                        # wave 2: data/sft_wave2 -> /adapters/modal-wave2
Output: Volume "trialmatch-lora" at /adapters/modal-<wave>/ (adapter + metrics.json).
"""
import json
import os
import subprocess
from pathlib import Path

import modal

N_GPU = 4
GPU = f"H200:{N_GPU}"
BASE = "Qwen/Qwen3-32B"
WAVE = os.environ.get("WAVE", "wave1")  # read locally at `modal run`; passed to the container explicitly
OUT = f"/adapters/modal-{WAVE}"
MINUTES = 60

hf_cache = modal.Volume.from_name("huggingface-cache", create_if_missing=True)
lora_vol = modal.Volume.from_name("trialmatch-lora", create_if_missing=True)
VOLUMES = {"/root/.cache/huggingface": hf_cache, "/adapters": lora_vol}

ROOT = Path(__file__).resolve().parent.parent
image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install("torch==2.8.0", "transformers==4.57.1", "peft==0.17.1", "accelerate==1.10.1",
                    "huggingface-hub[hf_xet]")
    .env({"HF_HUB_OFFLINE": "1", "TOKENIZERS_PARALLELISM": "false", "PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"})
    .add_local_file(ROOT / f"data/sft_{WAVE}/train.jsonl", "/data/train.jsonl")
    .add_local_file(ROOT / f"data/sft_{WAVE}/val.jsonl", "/data/val.jsonl")
    .add_local_file(Path(__file__), "/train/modal_train.py")
)
app = modal.App("trialmatch-train" if WAVE == "wave1" else f"trialmatch-train-{WAVE}", image=image)

# ---------------------------------------------------------------- worker (runs under torchrun)
WORKER = r'''
import json, os, time, math, torch
from transformers import AutoTokenizer, AutoModelForCausalLM, Trainer, TrainingArguments, DataCollatorForSeq2Seq
from peft import LoraConfig, get_peft_model

BASE, OUT = os.environ["BASE"], os.environ["OUT"]
rank = int(os.environ.get("LOCAL_RANK", 0)); world = int(os.environ.get("WORLD_SIZE", 1))
tok = AutoTokenizer.from_pretrained(BASE)
tok.pad_token = tok.pad_token or "<|endoftext|>"
END = "<|im_end|>"

def encode(row, max_len=8192):
    msgs = row["messages"]
    prompt = tok.apply_chat_template(msgs[:-1], tokenize=False, add_generation_prompt=True, enable_thinking=False)
    target = msgs[-1]["content"] + END
    p = tok(prompt, add_special_tokens=False)["input_ids"]
    t = tok(target, add_special_tokens=False)["input_ids"]
    ids = (p + t)[:max_len]
    labels = ([-100] * len(p) + t)[:max_len]
    return {"input_ids": ids, "attention_mask": [1] * len(ids), "labels": labels}

def load(path):
    return [encode(json.loads(l)) for l in open(path) if l.strip()]

train, val = load("/data/train.jsonl"), load("/data/val.jsonl")
if rank == 0:
    print(f"rows train={len(train)} val={len(val)} tokens train={sum(len(r['input_ids']) for r in train)}", flush=True)

model = AutoModelForCausalLM.from_pretrained(BASE, torch_dtype=torch.bfloat16, device_map={"": rank},
                                             attn_implementation="sdpa")
model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
model.enable_input_require_grads()
model.config.use_cache = False
model = get_peft_model(model, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, bias="none", task_type="CAUSAL_LM",
    target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
if rank == 0:
    model.print_trainable_parameters()

per_dev = 2
accum = max(1, 16 // (per_dev * world))
args = TrainingArguments(
    output_dir="/tmp/run", num_train_epochs=1, per_device_train_batch_size=per_dev, per_device_eval_batch_size=per_dev,
    gradient_accumulation_steps=accum, learning_rate=1e-4, warmup_ratio=0.05, lr_scheduler_type="linear",
    weight_decay=0.0, max_grad_norm=1.0, bf16=True, logging_steps=5, eval_strategy="no", save_strategy="no",
    group_by_length=True, report_to="none", ddp_find_unused_parameters=False, dataloader_num_workers=2,
    gradient_checkpointing=False,  # already enabled on the model with use_reentrant=False
    remove_unused_columns=False, seed=0)
collator = DataCollatorForSeq2Seq(tok, padding=True, label_pad_token_id=-100, pad_to_multiple_of=8)
trainer = Trainer(model=model, args=args, train_dataset=train, eval_dataset=val, data_collator=collator)
t0 = time.time()
res = trainer.train()
ev = trainer.evaluate()
if rank == 0:
    model.save_pretrained(OUT)
    tok.save_pretrained(OUT)
    m = {"base": BASE, "rows": len(train), "train_loss": res.training_loss, "eval_loss": ev.get("eval_loss"),
         "steps": res.global_step, "minutes": round((time.time() - t0) / 60, 1), "gpus": world,
         "per_device": per_dev, "grad_accum": accum, "lora": {"r": 16, "alpha": 32, "dropout": 0.05},
         "lr": 1e-4, "epochs": 1, "log_history": trainer.state.log_history}
    json.dump(m, open(os.path.join(OUT, "metrics.json"), "w"), indent=1)
    print("DONE", json.dumps({k: v for k, v in m.items() if k != "log_history"}), flush=True)
'''


@app.function(gpu=GPU, volumes=VOLUMES, timeout=90 * MINUTES, memory=262144, cpu=16)
def train(out: str = OUT):
    Path("/train/worker.py").write_text(WORKER)
    env = dict(os.environ, BASE=BASE, OUT=out)
    cmd = ["torchrun", f"--nproc_per_node={N_GPU}", "/train/worker.py"]
    rc = subprocess.run(cmd, env=env).returncode
    lora_vol.commit()
    if rc != 0:
        raise RuntimeError(f"torchrun exit {rc}")
    return json.load(open(f"{out}/metrics.json"))


@app.local_entrypoint()
def main():
    m = train.remote(OUT)
    print({k: v for k, v in m.items() if k != "log_history"})
