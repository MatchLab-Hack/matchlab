#!/usr/bin/env python3
"""Upload train/val and create a LoRA SFT job on Nebius Token Factory (OpenAI-compatible API).

  python start_job.py --run T1 --dry-run          # no key needed: validates files, tokens, cost estimate
  NEBIUS_API_KEY=... python start_job.py --run T1 # uploads + creates the job, prints the job id

Docs used (checked 2026-12-02):
  https://docs.tokenfactory.nebius.com/post-training/how-to-fine-tune   (POST /v1/files, /v1/fine_tuning/jobs)
  https://docs.tokenfactory.nebius.com/post-training/models             (base model ids)

Hyperparameters (all nested under "hyperparameters"; names verbatim from the docs):
  lora=true, lora_r=16 (range 8-128), lora_alpha=32 (>=8), lora_dropout=0.05,
  n_epochs=2 (1-20), batch_size=16 (typical 8-32), learning_rate=5e-5 (docs: typical 1e-6..5e-5, default 1e-5 is a
  full-FT default; 5e-5 is the top of the documented typical range and fine for rank-16 LoRA; raise to 1e-4 if
  the loss is flat), warmup_ratio=0.05, weight_decay=0, packing=true, max_grad_norm=1, context_length=8192 (default).
"""
import argparse, json, os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matchlab_common import count_tokens, msgs_tokens, read_jsonl  # noqa

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # training/
BASE_URL = "https://api.tokenfactory.nebius.com/v1/"
MODELS = {  # alias -> exact id from the official "Models for fine-tuning" page, LoRA supported
    "qwen3-8b": "Qwen/Qwen3-8B",
    "qwen3-4b": "Qwen/Qwen3-4B",
    "qwen3-14b": "Qwen/Qwen3-14B",
    "llama3.1-8b": "meta-llama/Meta-Llama-3.1-8B-Instruct",
    "gpt-oss-20b": "unsloth/gpt-oss-20b-BF16",
}
# Training price is NOT public (docs, pricing page and API expose none; the console shows an estimate before
# launch). These are ASSUMED USD per 1M trained tokens, only to bound the bill. Replace with the console number.
ASSUMED_PRICE_PER_MTOK = {"low": 0.5, "mid": 1.5, "high": 4.0}


def validate(path, ctx):
    rows = read_jsonl(path)
    toks, asst, bad, over = 0, 0, 0, 0
    for i, r in enumerate(rows):
        m = r.get("messages")
        ok = isinstance(m, list) and len(m) >= 2 and m[-1]["role"] == "assistant" and all(
            x["role"] in ("system", "user", "assistant") and isinstance(x["content"], str) and x["content"].strip() for x in m)
        if not ok:
            bad += 1
            continue
        t = msgs_tokens(m)
        toks += t
        asst += count_tokens(m[-1]["content"])
        over += t > ctx
    return {"n": len(rows), "bad": bad, "over_ctx": over, "tokens": toks, "assistant_tokens": asst}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="T1", help="folder under data/hh-train (T1, T2, T3) or a path")
    ap.add_argument("--model", default="gpt-oss-20b", help="alias %s or an exact model id" % list(MODELS))
    ap.add_argument("--epochs", type=int, default=2)
    ap.add_argument("--lr", type=float, default=5e-5)
    ap.add_argument("--rank", type=int, default=16)
    ap.add_argument("--alpha", type=int, default=32)
    ap.add_argument("--dropout", type=float, default=0.05)
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--context-length", type=int, default=8192)
    ap.add_argument("--suffix", default=None)
    ap.add_argument("--seed", type=int, default=42)
    ap.add_argument("--wandb-project", default=None, help="optional; needs WANDB_API_KEY in env")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()

    d = a.run if os.path.isdir(a.run) else os.path.join(HERE, a.run)
    tr, va = os.path.join(d, "train.jsonl"), os.path.join(d, "val.jsonl")
    model = MODELS.get(a.model, a.model)
    suffix = a.suffix or f"matchlab-{os.path.basename(d).lower()}"
    hp = {"batch_size": a.batch_size, "learning_rate": a.lr, "n_epochs": a.epochs, "warmup_ratio": 0.05,
          "weight_decay": 0.0, "lora": True, "lora_r": a.rank, "lora_alpha": a.alpha, "lora_dropout": a.dropout,
          "packing": True, "max_grad_norm": 1.0, "context_length": a.context_length}

    vt, vv = validate(tr, a.context_length), validate(va, a.context_length)
    steps = -(-vt["n"] // a.batch_size) * a.epochs
    trained = vt["tokens"] * a.epochs
    print(f"run={d}\nmodel={model}\nhyperparameters={json.dumps(hp)}")
    print(f"train: {vt}\nval:   {vv}")
    print(f"~{steps} optimizer steps; ~{trained/1e6:.1f}M trained tokens (train x {a.epochs} epochs, o200k proxy, +-15%); "
          f"val pass adds ~{vv['tokens']/1e6:.2f}M per eval")
    print("COST ESTIMATE (ASSUMED price, not documented; Token Factory shows the real estimate in the console before launch):")
    for k, p in ASSUMED_PRICE_PER_MTOK.items():
        print(f"  {k:4s} ${p:.2f}/M tok -> ${trained/1e6*p:,.2f}")
    if vt["bad"] or vv["bad"] or vt["over_ctx"] or vv["over_ctx"] or not vt["n"]:
        print("VALIDATION FAILED (bad rows or rows above context_length)", file=sys.stderr)
        sys.exit(2)
    if a.dry_run:
        print("dry-run OK, nothing uploaded.")
        return

    key = os.environ.get("NEBIUS_API_KEY")
    if not key:
        sys.exit("NEBIUS_API_KEY not set")
    from openai import OpenAI
    client = OpenAI(base_url=BASE_URL, api_key=key)
    f_tr = client.files.create(file=open(tr, "rb"), purpose="fine-tune")
    f_va = client.files.create(file=open(va, "rb"), purpose="fine-tune")
    print("files:", f_tr.id, f_va.id)
    body = {"model": model, "training_file": f_tr.id, "validation_file": f_va.id, "suffix": suffix[:40],
            "hyperparameters": hp, "seed": a.seed}
    if a.wandb_project:
        body["integrations"] = [{"type": "wandb", "wandb": {"project": a.wandb_project, "name": suffix,
                                                           "api_key": os.environ["WANDB_API_KEY"]}}]
    job = client.fine_tuning.jobs.create(**body)
    print(f"JOB ID: {job.id}  status={job.status}")
    json.dump({"job_id": job.id, "model": model, "files": [f_tr.id, f_va.id], "request": {k: v for k, v in body.items() if k != "integrations"}},
              open(os.path.join(d, "job.json"), "w"), indent=1)
    print(f"saved {os.path.join(d, 'job.json')}; next: python watch_job.py --run {os.path.basename(d)}")


if __name__ == "__main__":
    main()
