"""Go/no-go: can Token Factory fine-tune an NVIDIA Nemotron checkpoint via from_checkpoint?
Creates a tiny LoRA job, waits until it validates/starts or fails, then cancels it."""
import json, os, sys, time
from openai import OpenAI

BASE = os.environ.get("BASE_MODEL", "Qwen/Qwen3-32B")
REPO = os.environ.get("HF_REPO", "nvidia/Qwen3-Nemotron-32B-RLBFF")
if "NEBIUS_API_KEY" not in os.environ:  # fall back to the project .env
    env = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".env")
    for line in open(env):
        if "=" in line and not line.startswith("#"):
            k, v = line.strip().split("=", 1)
            os.environ.setdefault(k, v)
client = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=os.environ["NEBIUS_API_KEY"])

path = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "probe_tiny.jsonl")
os.makedirs(os.path.dirname(path), exist_ok=True)
with open(path, "w") as f:
    for i in range(20):
        f.write(json.dumps({"messages": [
            {"role": "system", "content": "You screen patients for clinical trials."},
            {"role": "user", "content": f"PATIENT {i}: 60F, type 2 diabetes, HbA1c 8.1%. TRIAL: inclusion HbA1c 7-10%; exclusion insulin use."},
            {"role": "assistant", "content": '{"criteria":[{"id":"I1","status":"met"},{"id":"E1","status":"not_met"}],"label":"eligible"}'},
        ]}) + "\n")

fid = client.files.create(file=open(path, "rb"), purpose="fine-tune").id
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
if job.status not in ("failed", "succeeded", "cancelled"):
    client.fine_tuning.jobs.cancel(job.id); print("cancelled", job.id)
if job.status == "failed":
    print("ERROR:", job.error)
dump = job.model_dump()
print("from_checkpoint echoed:", dump.get("from_checkpoint"), "| model:", dump.get("model"))
