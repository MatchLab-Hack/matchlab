"""Cancel a Token Factory fine-tuning job and confirm that it actually stopped.

  python scripts/cancel_job.py ftjob-...              # cancel, then poll the status for up to 3 minutes
  python scripts/cancel_job.py ftjob-... --timeout 600

Known issue: the cancel call can return 200 while the job keeps showing "running" (seen on a probe job that
stayed running after three successful cancels). So a 200 is not proof: this polls the job until it reaches a
terminal state and, if it does not, prints a loud warning to cancel it in the Token Factory console.
Exit code 0 = stopped, 3 = still not stopped after the timeout.
"""
import argparse
import os
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TERMINAL = ("cancelled", "failed", "succeeded")
CONSOLE = "https://tokenfactory.nebius.com/"  # Token Factory console: Fine-tuning -> the job -> Cancel


def load_env():
    env = ROOT / ".env"
    if not env.exists():
        return
    for line in env.read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def warn_still_running(job_id, status, waited):
    bar = "!" * 78
    print(f"\n{bar}\n!! JOB {job_id} IS STILL '{status}' {waited:.0f} s AFTER A SUCCESSFUL CANCEL CALL.\n"
          f"!! It may keep spending credits. Cancel it by hand in the Token Factory console:\n"
          f"!!   {CONSOLE}  ->  Fine-tuning  ->  {job_id}  ->  Cancel\n"
          f"!! If the console cannot stop it either, contact Nebius support with the job id.\n{bar}\n",
          file=sys.stderr, flush=True)


def cancel_and_confirm(client, job_id, timeout=180, interval=15, sleep=time.sleep, clock=time.monotonic):
    """Cancel job_id, then poll until it is terminal or `timeout` seconds pass. Returns the last status."""
    status = client.fine_tuning.jobs.retrieve(job_id).status
    if status in TERMINAL:
        print(f"{job_id} already {status}; nothing to cancel")
        return status
    client.fine_tuning.jobs.cancel(job_id)
    print(f"cancel sent for {job_id} (was {status}); confirming for up to {timeout:.0f} s")
    start = clock()
    while True:
        status = client.fine_tuning.jobs.retrieve(job_id).status
        waited = clock() - start
        print(f"  {time.strftime('%H:%M:%S')} {job_id} {status} ({waited:.0f} s)", flush=True)
        if status in TERMINAL:
            print(f"{job_id} stopped: {status}")
            return status
        if waited >= timeout:
            warn_still_running(job_id, status, waited)
            return status
        sleep(interval)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("job_id")
    ap.add_argument("--timeout", type=float, default=180, help="seconds to wait for a terminal status (default 3 min)")
    ap.add_argument("--interval", type=float, default=15, help="seconds between status polls (no faster than 15)")
    a = ap.parse_args()

    from openai import OpenAI
    load_env()
    client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])
    status = cancel_and_confirm(client, a.job_id, timeout=a.timeout, interval=max(15.0, a.interval))
    sys.exit(0 if status in TERMINAL else 3)


if __name__ == "__main__":
    main()
