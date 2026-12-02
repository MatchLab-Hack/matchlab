# T3 - criterion-level reasoning distilled from gpt-oss-120b on TREC CT 2021
Same 2021 pairs (and same train/val patient split) as T1; the assistant target is the full `criteria[]` (text, kind, status met|violated|unclear, evidence quoted verbatim from the note, question for unclear) plus `verdict`.
Teacher: `openai/gpt-oss-120b` on Token Factory, shown the qrels verdict as a hint; examples are dropped when the teacher contradicts the label or the structure is inconsistent (`distill_stats.json`).
Files: `train.jsonl` (1,977), `val.jsonl` (223), `prompts_*.jsonl` (all 3,077 pairs before distillation), `distill_cache.jsonl` (raw teacher results incl. drop reasons), `distill_stats.json`.
Crew job (already running, id in `job.json`): `python common/watch_job.py --run T3`.
Re-run distillation: `NEBIUS_API_KEY=... python common/distill.py --workers 24` (resumable, about 12 minutes, about $3).
