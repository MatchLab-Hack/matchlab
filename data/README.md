# hh-eligo-data: TREC CT 2022 eval set, trial cache, TrialGPT reference

Built 2026-12-02 (CET). Everything here is atomic-written; all files are complete.

## Files
- `patients.jsonl` - 50 TREC CT 2022 topics `{id, text}` (exact topic text, XML entities decoded, outer whitespace stripped).
- `pairs.jsonl` - 300 rows `{patient_id, nct_id, label}`; 50 patients x 6 (2 per label).
- `trials/<NCT>.json` - 449 cached trial records (300 for 2022 + 150 for calibration, 1 shared).
  Fields: `nct_id, title, brief_summary, conditions, overall_status, eligibility_criteria (raw), min_age, max_age, sex, healthy_volunteers`.
- `preview/` - same structure for 3 patients (ids 25, 13, 7), 18 pairs, 18 trials. It is a strict subset of the full set (same seed).
- `calib_patients.jsonl`, `calib_pairs.jsonl` - TREC CT 2021 calibration split (see below).
- `trialgpt.json` - TrialGPT published reference numbers.
- `report.md` - copy of this file.

## Sources
- Topics: https://trec.nist.gov/data/trials/topics2022.xml (identical byte-for-byte to https://www.trec-cds.org/topics2022.xml; the file header says "2021 TREC Clinical Trials" but it holds the 50 2022 topics).
- Qrels: https://trec.nist.gov/data/trials/qrels2022.txt (official, 4-column TREC format; 35,394 rows; labels 0 = not relevant (28,419), 1 = excluded (3,036), 2 = eligible (3,939)). Same file as TrialGPT's `dataset/trec_2022/qrels/test.tsv`. Note: www.trec-cds.org/qrels2022.txt is a 404, use the NIST URL.
- Trials: ClinicalTrials.gov API v2 `GET /api/v2/studies/<NCT>`, live fetch on 2026-12-02 (current record state, which can differ from the 2021/2022 snapshot the judgments were made on; the eligibility text is usually unchanged). Concurrency 4, retry/backoff on 429/403/5xx. No rate limiting seen; 0 failures, 0 missing, 0 resamples needed.

## Sampling recipe (deterministic)
Script is not shipped; the logic is: `SEED = 20221202`.
For each patient and each label in (2, 1, 0): sort that patient's qrels NCT ids for the label, shuffle with `random.Random(f"{SEED}-{patient_id}-{label}")`, take the first 2 whose record fetched and has non-empty eligibility text.
Fallback to next candidate is the resample rule (never triggered).
Preview patients: `random.Random(SEED).shuffle(topics)[:3]`.
Calibration (2021): seed `SEED+2021` selects 30 patients among those with at least 2 judged trials per label; see below.
Order within `pairs.jsonl`: by patient id, then label 2, 1, 0.

## Counts and distribution
- 2022 pairs: 300 (label 2 eligible = 100, label 1 excluded = 100, label 0 not relevant = 100), 300 unique NCT ids, 50 patients.
- Calibration pairs: 150 (50 / 50 / 50), 30 patients x 5 (per patient two labels get 2 trials, one gets 1, rotated by patient index).
- Trial status over all 449: COMPLETED 304, UNKNOWN 71, TERMINATED 38, WITHDRAWN 15, RECRUITING 11, rest other. All have non-empty eligibility criteria (median 800 chars).
- Overlap: one NCT appears in both 2022 and calibration sets; no patient overlap.

## Calibration split (TREC CT 2021)
Topics https://trec.nist.gov/data/trials/topics2021.xml (75), qrels https://trec.nist.gov/data/trials/qrels2021.txt.
2021 and 2022 patients are different sets: topic texts were asserted to share no patient between the files (no leak). 74 of the 75 2021 topics had >=2 judged trials per label; 30 were drawn.
Caveat: 2021 patient notes are somewhat longer (TrialGPT Table 1: 156 vs 110 words avg) and the 2021 label pool differs, so calibration is for prompt/threshold tuning only, not for headline numbers.

## Label semantics
TREC CT: 0 = not relevant (patient would not be referred), 1 = excluded (relevant but patient meets an exclusion criterion or fails inclusion), 2 = eligible. Judgments are pooled and based on patient note + eligibility text only, not location or recruitment status (so closed/completed trials are valid).

## TrialGPT reference (see `trialgpt.json`)
Paper: Jin et al., Nature Communications 15, 9074 (2024), https://www.nature.com/articles/s41467-024-53081-z, GPT-4 0613 via Azure.
Verified from the paper (Table 2, averaged over SIGIR/TREC21/TREC22, top-500 rerank): TrialGPT-Ranking GPT-4 NDCG@10 0.7275, P@10 0.6688, AUROC(excluding) 0.7979; best baseline BioLinkBERT NDCG@10 0.4797, P@10 0.4281, AUROC 0.6176. Criterion-level accuracy 0.873 (inclusion 0.899, exclusion 0.859), 4-way labels, on SIGIR 2016 only, 1015 criteria, human experts 0.887-0.900.
Comparability with our 300-pair 3-way accuracy: low (different task: ranking from 26k trials vs balanced 6-per-patient classification; averaged cohorts; criterion accuracy was SIGIR, not TREC). Use as published context, and make our own same-data baselines the primary comparison.

## Gaps
- No TREC-2022-only TrialGPT numbers (not in paper or repo); flagged unverified in `trialgpt.json`.
- Trials are live 2026 records, not the 2021 snapshot.
- Qrels judgments are pooled, so label 0 means "not judged relevant" and can occasionally hide a real match.
