# T1 - TREC CT 2021 patient-trial labels
Files: `train.jsonl` (2,736), `val.jsonl` (341, 5 held-out patients), counts in `../build_meta.json`.
Data: 45 of the 75 TREC CT 2021 topics (the 30 calibration patients are excluded entirely), up to 24 judged trials per patient and label (qrels2021), none of the 300 TREC 2022 test trials.
Run: see `../README.md`, `python common/start_job.py --run T1`.
