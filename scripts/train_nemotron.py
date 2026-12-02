"""Launch the real LoRA fine-tune of NVIDIA Qwen3-Nemotron-32B on Token Factory (the from_checkpoint workaround).

Native Nemotron 3 / 3.5 models are not fine-tunable on Token Factory. Qwen3-Nemotron-32B-RLBFF shares the
Qwen3-32B architecture, so the job names Qwen/Qwen3-32B as the supported base and loads NVIDIA's weights
through `from_checkpoint`. Run scripts/test_nemotron_ft.py first to confirm the API accepts it.

  python scripts/train_nemotron.py            # dry run: validates data/sft files, prints token count and request
  python scripts/train_nemotron.py --go       # uploads files and creates the job (spends credits)
  python scripts/train_nemotron.py --go --plain-qwen   # fallback: same recipe on plain Qwen3-32B
"""
import argparse
import json
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = "Qwen/Qwen3-32B"
NEMOTRON = "nvidia/Qwen3-Nemotron-32B-RLBFF"


def load_env():
    for line in (ROOT / ".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def check(path):
    rows = [json.loads(l) for l in open(path)]
    roles_ok = all([m["role"] for m in r["messages"]] == ["system", "user", "assistant"] for r in rows)
    toks = sum(len("".join(m["content"] for m in r["messages"])) / 3.6 for r in rows)
    return len(rows), int(toks), roles_ok


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--go", action="store_true", help="actually upload and start the job")
    ap.add_argument("--plain-qwen", action="store_true", help="fallback: train plain Qwen3-32B, no from_checkpoint")
    ap.add_argument("--epochs", type=int, default=2)
    ap.add_argument("--lr", type=float, default=1e-4)
    ap.add_argument("--rank", type=int, default=16)
    ap.add_argument("--batch-size", type=int, default=16)
    ap.add_argument("--context-length", type=int, default=8192)
    ap.add_argument("--revision", default="9e794640bdb13ee1424f418b317fd10ac93683e4",
                    help="pinned HF revision of the Nemotron checkpoint ('' = let the API pick)")
    ap.add_argument("--suffix", default="", help="job name suffix (default by start weights)")
    a = ap.parse_args()

    train, val = ROOT / "data/sft/train.jsonl", ROOT / "data/sft/val.jsonl"
    for p in (train, val):
        if not p.exists():
            sys.exit(f"missing {p.relative_to(ROOT)}: run the teacher, then scripts/build_sft.py")
    (nt, tt, ok_t), (nv, tv, ok_v) = check(train), check(val)
    if not (ok_t and ok_v):
        sys.exit("bad message roles in SFT files")

    hp = {"lora": True, "lora_r": a.rank, "lora_alpha": 2 * a.rank, "lora_dropout": 0.05,
          "n_epochs": a.epochs, "batch_size": a.batch_size, "learning_rate": a.lr,
          "warmup_ratio": 0.05, "weight_decay": 0.0, "max_grad_norm": 1.0,
          "packing": True, "context_length": a.context_length}
    ckpt = {"type": "hf", "repo": NEMOTRON, **({"revision": a.revision} if a.revision else {})}
    extra = {} if a.plain_qwen else {"from_checkpoint": ckpt}
    print(f"train {nt} rows (~{tt / 1e6:.1f}M tokens), val {nv} rows; ~{tt * a.epochs / 1e6:.1f}M trained tokens")
    print("model:", BASE, "| start weights:", "Qwen3-32B" if a.plain_qwen else NEMOTRON)
    print("hyperparameters:", json.dumps(hp))
    if not a.go:
        print("dry run only; add --go to upload and start the job")
        return

    from openai import OpenAI
    load_env()
    client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])
    ft = client.files.create(file=open(train, "rb"), purpose="fine-tune")
    fv = client.files.create(file=open(val, "rb"), purpose="fine-tune")
    job = client.fine_tuning.jobs.create(
        model=BASE, training_file=ft.id, validation_file=fv.id,
        suffix=a.suffix or ("trialmatch-qwen32" if a.plain_qwen else "trialmatch-nemotron32"),
        hyperparameters=hp, extra_body=extra or None)
    rec = {"job_id": job.id, "model": BASE, "from_checkpoint": extra.get("from_checkpoint"),
           "files": [ft.id, fv.id], "hyperparameters": hp, "created": time.strftime("%Y-%m-%d %H:%M:%S")}
    (ROOT / "data/runs").mkdir(parents=True, exist_ok=True)
    (ROOT / "data/runs/train_job.json").write_text(json.dumps(rec, indent=1))
    print("JOB", job.id, "status", job.status)
    print("echoed from_checkpoint:", job.model_dump().get("from_checkpoint"))
    print("follow it with: client.fine_tuning.jobs.retrieve(job_id)  (poll no faster than every 15 s)")


if __name__ == "__main__":
    main()
