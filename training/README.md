# training/ - MatchLab LoRA runs on Nebius Token Factory

Three runs, same base (`unsloth/gpt-oss-20b-BF16`, LoRA; fallback `--model qwen3-8b` = `Qwen/Qwen3-8B`), same test set (TREC CT 2022, never trained on).
Nemotron cannot be fine-tuned on Token Factory (see `../report.md`).

| Run | Data | Assistant target | Owner |
|---|---|---|---|
| T1 | TREC CT 2021 patient-trial labels | `{"criteria": [], "verdict": ...}` (label only) | Teammate A |
| T2 | SIGIR 2016 cohort (Koopman & Zuccon) | `{"criteria": [], "verdict": ...}` (label only) | Teammate B |
| T3 | same 2021 pairs as T1, criterion-level reasoning distilled from gpt-oss-120b | full `criteria[]` + verdict | Firstmate crew |
| T5 | all usable TREC CT 2021 qrels + all SIGIR 2016 pairs (12,322 train rows, not_relevant capped at 1.5x), see `T5/README.md` | `{"criteria": [], "verdict": ...}` (label only) | Youssef |

Output schema = `MatchResult` criterion fields from VISION.md (`text, kind, status met|violated|unclear, evidence, question`) plus `verdict`.
Prompts live in `common/matchlab_common.py` (identical for all runs and for `eval_adapter.py`).

## Setup (once, per person)
```sh
python3 -m venv .venv && . .venv/bin/activate && pip install openai matplotlib tiktoken
export NEBIUS_API_KEY=...        # your own key, from env only, never written to a file
```

## One run (replace T1 by T2 or T3)
```sh
python common/start_job.py --run T1 --dry-run     # validates files, tokens, cost estimate; no key needed
python common/start_job.py --run T1               # uploads train/val, creates the LoRA job, prints JOB ID, writes T1/job.json
python common/watch_job.py --run T1               # polls every 20 s, writes T1/loss.csv, T1/loss.png, T1/events.jsonl
```
Flags: `--model qwen3-8b` (Qwen/Qwen3-8B), `--epochs`, `--lr`, `--rank`, `--wandb-project`.
Defaults: LoRA r=16 alpha=32 dropout=0.05, 2 epochs, lr 5e-5, batch 16, context 8192, packing on.

## After training
Checkpoints (adapter files) are downloadable via the API (`client.fine_tuning.jobs.checkpoints.list(job_id)` and `client.files.content(id)`, see docs "Supervised Finetuning", step 7).
Serving needs a dedicated endpoint with custom weights (beta, on request via Nebius support); otherwise report offline numbers.
Eval on the 2022 test set against any OpenAI-compatible model id: `python common/eval_adapter.py --model <id> --out T1/eval_2022.json`.

## Rebuilding the data (not needed to run)
`common/build_data.py` (T1 + T3 prompts, TREC CT 2021), `common/distill.py` (T3 teacher), `common/build_t2.py` (SIGIR). Each asserts the leak rules.
