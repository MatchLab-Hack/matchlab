"""Go/no-go: can Token Factory fine-tune an NVIDIA Nemotron checkpoint via from_checkpoint?
Creates a tiny LoRA job, waits until it validates/starts or fails, then cancels it and confirms the cancel
(see scripts/cancel_job.py: a cancel can return 200 while the job stays "running")."""
import json, os, sys, tempfile, time
from pathlib import Path
from openai import OpenAI

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.cancel_job import TERMINAL, cancel_and_confirm, load_env  # noqa: E402

BASE = os.environ.get("BASE_MODEL", "Qwen/Qwen3-32B")
REPO = os.environ.get("HF_REPO", "nvidia/Qwen3-Nemotron-32B-RLBFF")
load_env()
client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])

tmpdir = tempfile.TemporaryDirectory(prefix="nemotron-probe-")
path = os.path.join(tmpdir.name, "tiny.jsonl")
with open(path, "w") as f:
    for i in range(20):
        f.write(json.dumps({"messages": [
            {"role": "system", "content": "You screen patients for clinical trials."},
            {"role": "user", "content": f"PATIENT {i}: 60F, type 2 diabetes, HbA1c 8.1%. TRIAL: inclusion HbA1c 7-10%; exclusion insulin use."},
            {"role": "assistant", "content": '{"criteria":[{"id":"I1","status":"met"},{"id":"E1","status":"not_met"}],"label":"eligible"}'},
        ]}) + "\n")

with open(path, "rb") as f:
    fid = client.files.create(file=f, purpose="fine-tune").id
tmpdir.cleanup()
print("uploaded", fid)
body = {
    "model": BASE,
    "training_file": fid,
    "from_checkpoint": {"type": "hf", "repo": REPO},
    "suffix": "nemotron-probe",
    "hyperparameters": {"lora": True, "lora_r": 8, "lora_alpha": 16, "n_epochs": 1, "batch_size": 8, "learning_rate": 1e-4, "context_length": 8192},
}
try:
    job = client.fine_tuning.jobs.create(**{k: v for k, v in body.items() if k != "from_checkpoint"}, extra_body={"from_checkpoint": body["from_checkpoint"]})
except Exception as e:
    print("CREATE REJECTED:", str(e)[:800]); sys.exit(2)

print("job", job.id, job.status)
deadline = time.time() + 240
while time.time() < deadline:
    job = client.fine_tuning.jobs.retrieve(job.id)
    evs = client.fine_tuning.jobs.list_events(job.id).data
    print(time.strftime("%H:%M:%S"), job.status, "|", " / ".join(e.message[:160] for e in evs[:3]))
    if job.status in ("running", "failed", "succeeded", "cancelled"):
        break
    time.sleep(15)
stuck = False
if job.status not in TERMINAL:
    final = cancel_and_confirm(client, job.id, timeout=180, interval=15)
    if final not in TERMINAL:
        stuck = True
        print("PROBE RESULT STANDS, BUT THE JOB DID NOT STOP: cancel", job.id, "in the console (see warning above)")
if job.status == "failed":
    print("ERROR:", job.error)
dump = job.model_dump()
print("from_checkpoint echoed:", dump.get("from_checkpoint"), "| model:", dump.get("model"))
if stuck:
    sys.exit(3)
