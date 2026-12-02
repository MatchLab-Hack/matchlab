#!/usr/bin/env python3
"""Poll a Token Factory fine-tuning job (>= 15 s interval per docs), save loss.csv + loss.png + events.jsonl.

  NEBIUS_API_KEY=... python watch_job.py --run T1            # reads T1/job.json
  NEBIUS_API_KEY=... python watch_job.py --job ftjob-... --run T1 --once

Loss sources: (1) checkpoint metrics (train_loss / valid_loss per checkpoint, documented), (2) loss numbers found in
job event messages (format not documented; raw events are dumped to events.jsonl so the regex can be adjusted).
"""
import argparse, csv, json, os, re, sys, time

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # training/
BASE_URL = "https://api.tokenfactory.nebius.com/v1/"
TERMINAL = {"succeeded", "failed", "cancelled"}


def collect(client, job_id):
    rows, events = [], []
    try:
        for ev in client.fine_tuning.jobs.list_events(job_id, limit=200).data:
            events.append(ev.model_dump() if hasattr(ev, "model_dump") else dict(ev))
    except Exception as e:  # noqa
        print("events error:", e, file=sys.stderr)
    for ev in events:
        msg = ev.get("message") or ""
        m = re.search(r"(?:train[_ ]?)?loss\D{0,5}(\d+\.\d+)", msg, re.I)
        if m:
            s = re.search(r"step\D{0,4}(\d+)", msg, re.I)
            v = re.search(r"(?:val|valid|eval)\w*[_ ]loss\D{0,5}(\d+\.\d+)", msg, re.I)
            rows.append({"source": "event", "step": int(s.group(1)) if s else "", "train_loss": "" if v and not re.search(r"(?<!val_)(?<!valid_)train", msg, re.I) else m.group(1),
                         "valid_loss": v.group(1) if v else "", "t": ev.get("created_at", "")})
    try:
        for c in client.fine_tuning.jobs.checkpoints.list(job_id).data:
            met = getattr(c, "metrics", None) or {}
            met = met if isinstance(met, dict) else (met.model_dump() if hasattr(met, "model_dump") else {})
            rows.append({"source": "checkpoint", "step": c.step_number, "train_loss": met.get("train_loss", ""),
                         "valid_loss": met.get("valid_loss", ""), "t": c.created_at})
    except Exception as e:  # noqa
        print("checkpoints error:", e, file=sys.stderr)
    return rows, events


def save(rows, events, d):
    rows.sort(key=lambda r: (r["source"], int(r["step"]) if str(r["step"]).isdigit() else -1))
    with open(os.path.join(d, "loss.csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=["source", "step", "train_loss", "valid_loss", "t"])
        w.writeheader()
        w.writerows(rows)
    with open(os.path.join(d, "events.jsonl"), "w") as f:
        for e in events:
            f.write(json.dumps(e) + "\n")
    pts = [r for r in rows if str(r["step"]).isdigit()]
    if not pts:
        return
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    fig, ax = plt.subplots(figsize=(7, 4), dpi=150)
    for key, col in (("train_loss", "#1f6feb"), ("valid_loss", "#d1242f")):
        for src, ls in (("event", "-"), ("checkpoint", "o-")):
            xy = sorted((int(r["step"]), float(r[key])) for r in pts if r["source"] == src and r[key] not in ("", None))
            if xy:
                ax.plot(*zip(*xy), ls, color=col, label=f"{key} ({src})", ms=4, lw=1.4)
    ax.set_xlabel("step"); ax.set_ylabel("loss"); ax.grid(alpha=.3); ax.legend(frameon=False)
    ax.set_title(os.path.basename(d) + " LoRA fine-tune (Nebius Token Factory)")
    fig.tight_layout(); fig.savefig(os.path.join(d, "loss.png")); plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--run", default="T1")
    ap.add_argument("--job", default=None)
    ap.add_argument("--interval", type=int, default=20)
    ap.add_argument("--once", action="store_true")
    a = ap.parse_args()
    d = a.run if os.path.isdir(a.run) else os.path.join(HERE, a.run)
    job_id = a.job or json.load(open(os.path.join(d, "job.json")))["job_id"]
    key = os.environ.get("NEBIUS_API_KEY") or sys.exit("NEBIUS_API_KEY not set")
    from openai import OpenAI
    client = OpenAI(base_url=BASE_URL, api_key=key)
    while True:
        job = client.fine_tuning.jobs.retrieve(job_id)
        rows, events = collect(client, job_id)
        save(rows, events, d)
        print(time.strftime("%H:%M:%S"), job.status, f"steps {getattr(job, 'trained_steps', '?')}/{getattr(job, 'total_steps', '?')}",
              f"tokens {getattr(job, 'trained_tokens', '?')}", f"eta {getattr(job, 'estimated_finish', None)}", f"loss pts {len(rows)}", flush=True)
        if job.status in TERMINAL or a.once:
            if job.status == "failed":
                print("error:", job.error)
            if job.status == "succeeded":
                print("fine_tuned_model:", getattr(job, "fine_tuned_model", None), "| result_files:", getattr(job, "result_files", None))
            break
        time.sleep(max(15, a.interval))


if __name__ == "__main__":
    main()
