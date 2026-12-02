"""Follow a Token Factory fine-tuning job: status, new events and loss, every 60 s, until a deadline.

  python scripts/watch_job.py                      # job id from data/runs/train_job.json, 40 min deadline
  python scripts/watch_job.py ftjob-... --deadline 1800 --interval 60
  python scripts/watch_job.py --once               # one snapshot and exit

Never polls faster than every 60 s. Exits when the job reaches a terminal state or the deadline passes
(exit 0 = succeeded, 2 = failed/cancelled, 4 = deadline reached while still running).
Writes the latest snapshot to data/runs/job_status.json and appends every new event to data/runs/job_events.jsonl.
"""
import argparse
import json
import os
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TERMINAL = ("succeeded", "failed", "cancelled")
LOSS = re.compile(r"(train(?:ing)?[_ ]loss|val(?:idation)?[_ ]loss|loss)\s*[:=]\s*([0-9.]+)", re.I)


def load_env():
    for line in (ROOT / ".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def snapshot(client, job_id, seen):
    job = client.fine_tuning.jobs.retrieve(job_id).model_dump()
    events = client.fine_tuning.jobs.list_events(job_id, limit=100).model_dump().get("data", [])
    new = [e for e in reversed(events) if e.get("id") not in seen]
    for e in new:
        seen.add(e.get("id"))
    losses = []
    for e in events:
        data = e.get("data") or {}
        for k in ("train_loss", "training_loss", "loss", "valid_loss", "val_loss", "validation_loss"):
            if isinstance(data, dict) and data.get(k) is not None:
                losses.append((e.get("created_at"), k, data[k]))
        for m in LOSS.finditer(e.get("message") or ""):
            losses.append((e.get("created_at"), m.group(1), float(m.group(2))))
    ckpts = []
    try:
        ckpts = client.fine_tuning.jobs.checkpoints.list(job_id).model_dump().get("data", [])
    except Exception as ex:  # endpoint may not exist on Token Factory
        ckpts = [{"error": str(ex)[:120]}]
    return job, new, sorted(losses, key=lambda x: x[0] or 0), ckpts


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("job_id", nargs="?")
    ap.add_argument("--deadline", type=float, default=2400, help="seconds before giving up (default 40 min)")
    ap.add_argument("--interval", type=float, default=60)
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args()
    job_id = a.job_id or json.loads((ROOT / "data/runs/train_job.json").read_text())["job_id"]
    interval = max(60.0, a.interval)

    from openai import OpenAI
    load_env()
    client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])
    seen, start = set(), time.monotonic()
    ev_log = ROOT / "data/runs/job_events.jsonl"
    while True:
        try:
            job, new, losses, ckpts = snapshot(client, job_id, seen)
        except Exception as ex:
            print(f"{time.strftime('%H:%M:%S')} poll error: {str(ex)[:200]}", flush=True)
            job, new, losses, ckpts = None, [], [], []
        if job:
            with open(ev_log, "a") as f:
                for e in new:
                    f.write(json.dumps(e) + "\n")
            snap = {"time": time.strftime("%Y-%m-%d %H:%M:%S"), "job_id": job_id, "status": job.get("status"),
                    "trained_tokens": job.get("trained_tokens"), "trained_steps": job.get("trained_steps"), "error": job.get("error"),
                    "fine_tuned_model": job.get("fine_tuned_model"), "estimated_finish": job.get("estimated_finish"),
                    "last_loss": losses[-3:], "n_events": len(seen), "checkpoints": ckpts[-3:]}
            (ROOT / "data/runs/job_status.json").write_text(json.dumps(snap, indent=1, default=str))
            print(f"{time.strftime('%H:%M:%S')} {job_id} {snap['status']} | steps {snap["trained_steps"]} | trained_tokens {snap["trained_tokens"]}"
                  f" | loss {losses[-1][1:] if losses else '-'} | err {snap['error'] or '-'}", flush=True)
            for e in new:
                print(f"   event [{e.get('level')}] {e.get('message')}", flush=True)
            if snap["status"] in TERMINAL:
                print("TERMINAL", snap["status"], "model:", snap["fine_tuned_model"])
                sys.exit(0 if snap["status"] == "succeeded" else 2)
        if a.once:
            return
        if time.monotonic() - start + interval > a.deadline:
            print(f"DEADLINE {a.deadline:.0f}s reached; job still {job and job.get('status')}")
            sys.exit(4)
        time.sleep(interval)


if __name__ == "__main__":
    main()
