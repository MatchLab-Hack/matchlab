# T2 - SIGIR 2016 patient-trial cohort
Files: `train.jsonl` (1,488), `val.jsonl` (116, 6 held-out patients), counts and leak numbers in `build_meta.json`.
Data: Koopman & Zuccon 2016, 58 patient topics, label scheme 0/1/2 = not relevant / excluded / eligible (same as TREC CT), mirrored in ncbi-nlp/TrialGPT `dataset/sigir`; original CSIRO collection csiro:17152, CC BY-SA 4.0 (attribute).
All judged eligible and excluded pairs plus 650 sampled not-relevant pairs (363 eligible / 591 excluded / 650 not relevant after exclusions), with every trial that appears anywhere in the TREC 2022 qrels removed (518 trials, 4 of them are among the 300 test pairs); no SIGIR patient resembles a 2022 topic (max 5-gram Jaccard 0.02).
Run: see `../README.md`, `python common/start_job.py --run T2`.
