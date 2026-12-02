# T5b - balanced full-data mix + TREC CT 2023, research-plan hyperparameters (NOT LAUNCHED YET)

Follow-up to T5 from `research/DATA_PLAN.md` (PR #2): same base model (`unsloth/gpt-oss-20b-BF16`), prompt and
label-only target as T1/T5. Differences from T5: a balanced label mix, TREC CT 2023 added (<= 30% of rows), and
lr 1e-4 for 1 epoch (T5: 5e-5 for 2 epochs). LoRA r16 / alpha 32, batch 16, context 8192, packing on, every value
set explicitly.

## Data (exact counts, from `build_meta.json`)
| Split | Rows | eligible | excluded | not_relevant | Tokens (o200k proxy) |
|---|---|---|---|---|---|
| train | 11,645 | 3,468 | 4,053 | 4,124 | 11,238,870 |
| val | 1,548 | 429 | 572 | 547 | 1,472,587 |

- **TREC CT 2021:** all eligible (3,090) and excluded (3,637) pairs of the 45 non-calibration patients; not_relevant
  capped at 1.0 x 3,637 (T5: 1.5x). 10,363 pairs. The val patients are the same as T1 and T5.
  `--per-label 60` (the research plan's A1) was not used: it keeps only 2,120 eligible and 2,016 excluded.
- **SIGIR 2016:** all eligible (363) and excluded (591) pairs; not_relevant capped at 1.0 x 591. T2 val patients.
- **TREC CT 2023** (araag2 `2023_processed`, labels checked against NIST qrels2023 by the research session):
  `research/scripts/build_2023.py --per-label 12 --fetch`, 1,141 train / 144 val rows (4 held-out topics), which is
  **9.8% of train** (cap 30%). The 13 test trials are dropped, and trial fields are re-fetched from CT.gov so they
  match the eval prompt.
- Leak asserts (`T5/build.py`) all pass: no 2022 test trial, no calibration patient, patient-disjoint train/val, max
  5-gram Jaccard vs the 50 TREC 2022 notes 0.031.

## Cost (dry-run)
~728 optimizer steps, ~11.2M trained tokens (1 epoch). At the script's ASSUMED prices: low $5.62,
**mid $16.86**, high $44.96.

## Launch
```sh
python common/start_job.py --run T5b --epochs 1 --lr 1e-4
python common/watch_job.py --run T5b
```

## Rebuild (data files are not committed)
Get the raw inputs as in `T5/README.md`, plus
`curl -L -o araag2_2023.parquet https://huggingface.co/datasets/araag2/TREC_Clinical-Trials/resolve/main/2023_processed/test-00000-of-00001.parquet`
and `git show origin/research-data:research/scripts/build_2023.py > build_2023.py`. Then:
```sh
python training/common/build_data.py --raw /tmp/hht/raw --per-label 0 --nr-ratio 1.0 --out T5b/trec21
python training/common/build_t2.py --sigir /tmp/hht/sigir --raw /tmp/hht/raw --nr-ratio 1.0 --out T5b/sigir
python build_2023.py araag2_2023.parquet training/T5b/trec23 --per-label 12 --fetch /tmp/matchlab_trials_cache   # from repo root
python training/T5/build.py --run T5b --sources trec21 sigir trec23
```
