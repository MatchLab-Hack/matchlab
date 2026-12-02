# Shared test set: TREC Clinical Trials 2022 (300 pairs)

**Never train on this file.** It is the held-out test set for every model and the eval.
Calibration and few-shot examples come from TREC CT 2021 only (`data/calib_*.jsonl`, `data/fewshot.json`).

- Path: `data/test/trec2022_300.jsonl`, one JSON object per line, 300 rows.
- Fields: `pair_id`, `patient_id`, `patient_text`, `nct_id`, `title`, `brief_summary`, `conditions`, `overall_status`, `eligibility_criteria` (raw text), `min_age`, `max_age`, `sex`, `healthy_volunteers`, `label`, `label_name`.
- Labels (official TREC CT 2022 qrels): `0` not_relevant, `1` excluded (relevant, but an exclusion criterion applies or an inclusion criterion fails), `2` eligible.
- Balance: 50 patients x 6 pairs (2 per label), 100 / 100 / 100.
- Sampling recipe: seed 20221202; per patient and label, sort the qrels NCT ids, shuffle with `random.Random(f"{SEED}-{patient_id}-{label}")`, take the first 2 whose trial record was fetched with non-empty eligibility text. Details in `data/README.md`.
- Trial records are live ClinicalTrials.gov API v2 records fetched on 2026-12-02, so they can differ slightly from the 2022 snapshot.
- Patient notes are the public TREC topics (synthetic, no real patient data).
