# T5 - full-data LoRA run (all usable TREC CT 2021 qrels + all SIGIR 2016 pairs)

Same base model (`unsloth/gpt-oss-20b-BF16`), prompt (`common/matchlab_common.py`), label-only assistant target
(`{"criteria": [], "verdict": ...}`) and hyperparameters as T1, so T5 vs T1 isolates the effect of ~4.5x more gold labels.
Test set is still TREC CT 2022 (`data/pairs.jsonl`), never trained on.

## Data (exact counts, from `build_meta.json`)
| Split | Rows | eligible | excluded | not_relevant | Patients | Tokens (o200k proxy) |
|---|---|---|---|---|---|---|
| train | 12,322 | 3,072 | 3,704 | 5,546 | 92 (40 TREC21 + 52 SIGIR) | 12,056,910 |
| val | 1,698 | 381 | 524 | 793 | 11 (5 TREC21 + 6 SIGIR) | 1,664,857 |

By source:
- **TREC CT 2021** (`trec21/build_meta.json`): every judged pair of the 45 non-calibration topics (the 30 calibration
  patients stay excluded, as in T1), minus the 300 TREC 2022 test trials. All eligible (3,090) and excluded (3,637) kept;
  not_relevant capped at 1.5 x 3,637 = 5,455 (seeded sample of 24,243 pool). 2 dropped (no eligibility text).
  12,180 pairs, 10,765 trials. Train 10,615 / val 1,565. Val patients 20, 28, 42, 44, 61 (same as T1).
- **SIGIR 2016** (`sigir/build_meta.json`, T2 builder): every eligible (363) and excluded (591) pair; not_relevant
  capped at 1.5 x 591 = 886; any trial in the 2022 qrels (518) dropped, as in T2. Train 1,707 / val 133 (same 6 val
  patients as T2).

T1 had 2,736 train rows (24 per patient and label). T5 has 12,322.

## Leak checks (asserted in `build.py` on the merged files, plus each builder's own asserts)
- no row uses one of the 300 TREC 2022 test trials;
- no TREC 2021 calibration patient;
- no patient in both train and val (per source; TREC ids and `sigir-*` ids are disjoint namespaces);
- no TREC 2022 patient text: no note equals a 2022 topic, and max 5-gram Jaccard of any training/val note vs the 50
  2022 notes is 0.031 (threshold 0.5).

## Job
- Job id: `ftjob-d454e191f6534b0091b302d8930e27a5` (Nebius Token Factory, started 2026-12-02), see `job.json`.
- Hyperparameters: LoRA r=16 alpha=32 dropout=0.05, 2 epochs, lr 5e-5, batch 16, context 8192, packing on, seed 42.
- Dry-run: ~1,542 optimizer steps, ~24.1M trained tokens (12.06M x 2 epochs). Cost estimate at the script's ASSUMED
  prices: low $12.06, **mid $36.17**, high $96.46 (Token Factory does not publish training prices; check the console).
  The mid estimate is under the $40 budget, so not_relevant was not reduced further.

## Results
Watching with `common/watch_job.py --run T5` (writes `loss.csv`, `loss.png`, `events.jsonl`). Final losses and the
adapter checkpoint file ids are filled in below when the job ends.

<!-- RESULTS -->
_Job still running at the time of the first commit._

## Serving
The adapter cannot be served from our account yet: Token Factory serves LoRA adapters only on a dedicated endpoint with
custom weights, which is a beta on request. **A human must request custom-weights access from Nebius support** before
`common/eval_adapter.py --model <id>` can score T5 on the 2022 test set. No local inference was attempted.

## Rebuild (data files are not committed: `train.jsonl` is 56 MB)
```sh
# raw inputs (public)
mkdir -p /tmp/hht/raw /tmp/hht/sigir
for f in topics2021.xml qrels2021.txt; do curl -sSfL -o /tmp/hht/raw/$f https://trec.nist.gov/data/trials/$f; done
for f in topics2022.xml qrels2022.txt; do curl -sSfL -o /tmp/hht/sigir/$f https://trec.nist.gov/data/trials/$f; done
B=https://raw.githubusercontent.com/ncbi-nlp/TrialGPT/main/dataset/sigir
curl -sSfL -o /tmp/hht/sigir/queries.jsonl $B/queries.jsonl
curl -sSfL -o /tmp/hht/sigir/q.tsv $B/qrels/test.tsv
curl -sSfL -o /tmp/hht/sigir/corpus.jsonl $B/corpus.jsonl
# build (from training/; trial text comes from the ClinicalTrials.gov API v2, batched 200 ids per call, ~2 min)
export PYTHONUTF8=1   # Windows only: the scripts open files without an explicit encoding
python common/build_data.py --raw /tmp/hht/raw --per-label 0 --nr-ratio 1.5 --out T5/trec21
python common/build_t2.py --sigir /tmp/hht/sigir --raw /tmp/hht/raw --nr-ratio 1.5 --out T5/sigir
python T5/build.py                                  # merge + leak asserts -> T5/train.jsonl, T5/val.jsonl
python common/start_job.py --run T5 --dry-run
```
Trial records are fetched live (2026 state), as for T1 and the test set, so a rebuild on another day can differ slightly.
