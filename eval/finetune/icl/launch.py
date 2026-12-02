import json, time
from openai import OpenAI
from teacher import key
c = OpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=key())
ft = c.files.create(file=open("sft_train.jsonl", "rb"), purpose="fine-tune")
fv = c.files.create(file=open("sft_val.jsonl", "rb"), purpose="fine-tune")
hp = {"n_epochs": 2, "learning_rate": 1e-4, "batch_size": 16, "warmup_ratio": 0.05, "weight_decay": 0.0, "packing": True,
      "max_grad_norm": 1.0, "context_length": 8192, "lora": True, "lora_r": 16, "lora_alpha": 32, "lora_dropout": 0.05}
job = c.fine_tuning.jobs.create(model="Qwen/Qwen3-8B", training_file=ft.id, validation_file=fv.id, suffix="matchlab-rationale", hyperparameters=hp, seed=42)
rec = {"job_id": job.id, "model": "Qwen/Qwen3-8B", "files": [ft.id, fv.id], "hyperparameters": hp, "created": time.strftime("%Y-%m-%d %H:%M:%S")}
json.dump(rec, open("job.json", "w"), indent=1); print("JOB", job.id, job.status)
