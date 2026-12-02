"""LoRA SFT of Qwen/Qwen3-8B on Modal (same recipe as the Token Factory job): r16/a32/drop .05, all linear layers,
lr 1e-4, warmup 5%, linear decay, effective batch 16, 2 epochs, loss on the answer tokens only.
Writes one adapter per epoch to volume matchlab-ft-adapters at /<tag>-ep<N>.  Run: modal run --detach train.py"""
import json, math, os, random, time
import modal

MODEL = "Qwen/Qwen3-8B"
GPU = os.environ.get("FT_GPU", "B200")
image = (
    modal.Image.debian_slim(python_version="3.12")
    .uv_pip_install("vllm==0.15.1", "huggingface_hub[hf_xet]")
    .env({"HF_XET_HIGH_PERFORMANCE": "1"})
    .uv_pip_install("peft==0.17.1")
    .env({"PYTORCH_CUDA_ALLOC_CONF": "expandable_segments:True"})
    .add_local_file("sft2_train.jsonl", "/data/train.jsonl")
    .add_local_file("sft2_val.jsonl", "/data/val.jsonl")
)
hf_cache = modal.Volume.from_name("matchlab-ft-hf-cache", create_if_missing=True)
adapters = modal.Volume.from_name("matchlab-ft-adapters", create_if_missing=True)
app = modal.App("matchlab-ft-train")


@app.function(image=image, gpu=GPU, timeout=3600, volumes={"/root/.cache/huggingface": hf_cache, "/adapters": adapters})
def train(tag: str = "rs", epochs: int = 2, lr: float = 1e-4, micro: int = 2, eff: int = 16):
    import torch
    import torch.nn.functional as F
    from peft import LoraConfig, get_peft_model
    from transformers import AutoModelForCausalLM, AutoTokenizer, get_linear_schedule_with_warmup

    torch.manual_seed(42); random.seed(42)
    tok = AutoTokenizer.from_pretrained(MODEL)

    def enc(line):
        m = json.loads(line)["messages"]
        p = tok.apply_chat_template(m[:2], tokenize=False, add_generation_prompt=True, enable_thinking=False)
        pi = tok(p, add_special_tokens=False)["input_ids"]
        ci = tok(m[2]["content"] + "<|im_end|>\n", add_special_tokens=False)["input_ids"]
        return pi + ci, [-100] * len(pi) + ci

    rows = [enc(l) for l in open("/data/train.jsonl", encoding="utf-8")]
    val = [enc(l) for l in open("/data/val.jsonl", encoding="utf-8")]
    print("train", len(rows), "val", len(val), "max len", max(len(r[0]) for r in rows), "tokens/epoch", sum(len(r[0]) for r in rows), flush=True)
    print("sample prompt tail:", repr(tok.decode(rows[0][0][-60:])), flush=True)

    model = AutoModelForCausalLM.from_pretrained(MODEL, torch_dtype=torch.bfloat16, attn_implementation="sdpa").cuda()
    model.gradient_checkpointing_enable(); model.enable_input_require_grads()  # OOM without it on 3.9k-token batches
    model = get_peft_model(model, LoraConfig(r=16, lora_alpha=32, lora_dropout=0.05, task_type="CAUSAL_LM",
                                             target_modules=["q_proj", "k_proj", "v_proj", "o_proj", "gate_proj", "up_proj", "down_proj"]))
    model.print_trainable_parameters()
    opt = torch.optim.AdamW([p for p in model.parameters() if p.requires_grad], lr=lr, weight_decay=0.0)
    spe = math.ceil(len(rows) / eff); total = spe * epochs
    sched = get_linear_schedule_with_warmup(opt, max(1, int(0.05 * total)), total)

    def batch_loss(items, denom):
        L = max(len(x[0]) for x in items)
        ids = torch.full((len(items), L), tok.pad_token_id, dtype=torch.long)
        lab = torch.full((len(items), L), -100, dtype=torch.long)
        am = torch.zeros((len(items), L), dtype=torch.long)
        for j, (a, b) in enumerate(items):
            ids[j, :len(a)] = torch.tensor(a); lab[j, :len(b)] = torch.tensor(b); am[j, :len(a)] = 1
        ids, lab, am = ids.cuda(), lab.cuda(), am.cuda()
        tgt = lab[:, 1:]; keep = tgt != -100  # score only answer-token positions (saves the full-vocab float logits)
        logits = model(input_ids=ids, attention_mask=am).logits[:, :-1][keep].float()
        return F.cross_entropy(logits, tgt[keep], reduction="sum") / denom

    def evaluate():
        model.eval(); tot = n = 0
        with torch.no_grad():
            for i in range(0, len(val), micro):
                it = val[i:i + micro]; k = sum(sum(1 for t in b if t != -100) for _, b in it)
                tot += batch_loss(it, 1).item(); n += k
        model.train(); return tot / n

    print("val loss before", round(evaluate(), 4), flush=True)
    t0 = time.time(); step = 0
    for ep in range(epochs):
        order = list(range(len(rows))); random.shuffle(order)
        for s in range(spe):
            b = [rows[i] for i in order[s * eff:(s + 1) * eff]]
            denom = sum(sum(1 for t in y if t != -100) for _, y in b)
            b.sort(key=lambda r: len(r[0])); acc = 0.0
            for i in range(0, len(b), micro):
                loss = batch_loss(b[i:i + micro], denom); loss.backward(); acc += loss.item()
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step(); sched.step(); opt.zero_grad(); step += 1
            if step % 10 == 0 or step == 1:
                print(f"ep {ep + 1} step {step}/{total} loss {acc:.4f} {time.time() - t0:.0f}s", flush=True)
        vl = evaluate()
        out = f"/adapters/{tag}-ep{ep + 1}"
        model.save_pretrained(out); adapters.commit()
        print(f"SAVED {out} epoch {ep + 1} val_loss {vl:.4f} elapsed {time.time() - t0:.0f}s", flush=True)
    return "done"


@app.local_entrypoint()
def main(tag: str = "rs", epochs: int = 2):
    print(train.remote(tag=tag, epochs=epochs))
