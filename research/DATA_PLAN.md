# MatchLab data and training plan: verified report (2026-12-02)

## How I checked
- **Download links:** I fetched the first bytes of every top dataset link. All 25 returned HTTP 200 or 206 with the expected file type.
- **Licenses:** read from the figshare and Hugging Face APIs.
- **Leak test:** I compared each candidate's patient text against all 50 TREC 2022 topic texts. A text fails if it shares any 13-word or 8-word run with a topic, or if more than 60% of its distinct words match one. I also checked trial-ID overlap against the 300 trial IDs in `data/pairs.jsonl`.
- **Nemotron IDs:** confirmed against Token Factory `/v1/models` (a read-only call).
- **Tavily:** I used it to confirm the NIST 2023 label legend and the precedent numbers from the papers' full text. The key was read inside the scripts and never printed.

Scratch scripts are in `C:\Users\rryou\AppData\Local\Temp\claude\bab9f8586d597bef\ed6a7fa6-6238-44ff-98ca-533946e162f2\scratchpad\verify\` (`leak.py`, `chk_araag.py`, `build_2023.py`).

## Corrections to the research agents' findings (important)
1. **Our test set is balanced.** `data/pairs.jsonl` has 300 pairs, 100 per label. Recipes that calibrate to the TREC 2022 pool prior (about 80% not relevant) would hurt the headline number. Calibrate to a balanced prior on 2021 dev data. `data/calib_pairs.jsonl` is already 50/50/50.
2. **Panacea TrialInstruct (TREC2021 `train.json`) has a semantic label swap. Do not "remap" it.**
   - Its stored labels equal the official qrels in all 6,368 of 6,368 rows: 3,001 are 0/0, 992 are 1/1, 2,375 are 2/2.
   - But its prompt legend and the Claude-Haiku rationales say 0 = Excluded and 1 = Not relevant. Officially 0 = not relevant and 1 = excluded.
   - So every rationale for labels 0 and 1 argues for the wrong class.
   - The file also has only 6,368 rows from 60 patients, not 28,406. Those patients overlap our 2021 validation and calibration patients.
3. **TrialMatchAI `finetuning_datasets.zip` is not usable today.** The reranker data is a single file, `reranking_finetuning_MedNLI_train.jsonl` (40,698 rows; fields instruction, input, output). It has no source column, so the MedNLI rows (credentialed MIMIC data) cannot be separated cleanly.
4. **2001jdev/clinical-trials-synth-patient-profiles is TREC-derived.**
   - Its labels are 0/1/2 (1,563 / 1,518 / 1,483), not 0/1.
   - All 1,563 of its trials come from TREC judged pools: 593 from 2021, 623 from 2022, 483 from 2023. 18 of them are in our test set.
   - It has no license or documented provenance. Do not use it.
5. **There is cheap headroom in TREC 2021.** The current build samples 24 pairs per label per patient, giving 3,078 pairs from the 45 non-calibration patients. `--per-label 60` gives 6,836 pairs and `--per-label 100` gives 9,985. This is a flag change only.
6. **TREC 2023 topics contain no age or sex.** They are short questionnaires, so the conversion states this explicitly (see A2).

---

## A. Use now (each under 60 minutes, highest value first)

| # | Dataset | Expected pairs | Effort |
|---|---|---|---|
| A1 | More TREC 2021, same pipeline | 6,836 at `--per-label 60` (now 3,078) | 5 min plus CT.gov fetch |
| A2 | TREC CT 2023 (araag2 pre-joined) | 29,787 available; 1,285 at 12/label/topic (1,141 train / 144 val, about 865 tokens/row); about 3.2k at 30 | 15 min |
| A3 | TrialGPT-Criterion-Annotations | 1,015 criterion rows (960 without "not applicable") | 15 min |
| A4 (optional) | MatchMiner-AI 1226 (Nemotron-generated) | sample 1–2k | 30–45 min |

**A1. TREC CT 2021, more pairs.**
- Command: `python training/common/build_data.py --raw <raw> --per-label 60`.
- Leak check: the existing asserts already cover it. Calibration patients are dropped, the 300 test trial IDs are excluded, and validation is split by patient.
- Label split of the usable pool: not relevant 14,042, excluded 3,637, eligible 3,090. At 60 per label, eligible and excluded rows are capped by availability, so the set stays roughly balanced.

**A2. TREC CT 2023.**
- Download (59.9 MB; this is the 2023_processed config only):
  `curl -L -o araag2_2023.parquet https://huggingface.co/datasets/araag2/TREC_Clinical-Trials/resolve/main/2023_processed/test-00000-of-00001.parquet`
  The official files are https://trec.nist.gov/data/trials/qrels2023.txt and topics2023.xml (both 200).
- Labels: `definitely relevant`→2 (eligible), `possibly relevant`→1 (excluded), `not relevant`→0.
  - I checked this against NIST `qrels2023.txt`: all 29,787 rows agree.
  - NIST's page says: "Judgment of 0 is non-relevant, 1 is excluded, and 2 is eligible."
- Convert from `matchlab/` with:
  `PYTHONUTF8=1 python <scratch>/verify/build_2023.py araag2_2023.parquet out23 --per-label 12 [--fetch CACHE]`
  - It writes `t1_train.jsonl`, `t1_val.jsonl`, `prompts_train.jsonl` and `prompts_val.jsonl`, in the same schema as `build_data.py`.
  - It holds out 4 topics for validation and asserts that the 2022 configs are not loaded.
  - `--fetch` reuses `build_data.fetch` so that trial conditions, age and sex match the eval prompt. Without it they show as `n/a`.
  - I ran it offline and it works. The `PYTHONUTF8=1` is only needed on Windows, because the repo's `write_jsonl` has no `encoding=`.
- Leak check:
  - 0 hits on any of the three text tests against the 50 TREC 2022 topics.
  - 13 trials judged in 2023 (26 rows) are in our 300 test trials. The script drops them.
  - 1,372 trials judged in 2023 also appear in the 2022 judged pool. That is shared trial text only, which the rule allows.
  - 12 rows have empty eligibility text and are dropped.
- License: CC-BY-SA-4.0 for the mirror; the NIST data is public.
- Cap it at 30% or less of the mix. It is questionnaire style, unlike the prose notes in TREC 2022. It also adds 37 new patients, against the 45 usable 2021 patients.

**A3. ncbi/TrialGPT-Criterion-Annotations.**
- Download: `curl -L -o tgca.parquet https://huggingface.co/datasets/ncbi/TrialGPT-Criterion-Annotations/resolve/main/data/train-00000-of-00001.parquet` (176 KB; license "other / public domain").
- Expert labels:

  | Expert label | Rows |
  |---|---|
  | not excluded | 484 |
  | not enough information | 293 |
  | included | 150 |
  | not applicable | 55 |
  | not included | 23 |
  | excluded | 10 |

- Mapping to our status field:

  | Expert label | Our status |
  |---|---|
  | included | met |
  | not excluded | met |
  | not included | violated |
  | excluded | violated |
  | not enough information | unclear |
  | not applicable | drop the row |

- Main use: a criterion-level dev set for calibrating teachers (see B1). Second use: about 960 criterion SFT rows. Keep the GPT-4 explanation only where `explanation_correctness == "Correct"`.
- Leak check: all 1,015 `patient_id` values start with `sigir`. None of its trial IDs are in our test set, and it has 0 text-overlap hits.
- Caveat: these are the SIGIR patients that T2 trains on. Do not use it as dev for a model that includes T2.

**A4. ksg-dfci/mmai-synthetic-1226 (optional; mainly for the NVIDIA story).**
- Download only two files (about 78 MB):
  `.../resolve/main/summaries/synthetic_patient_metadata.parquet` (28.6 MB, 87,890 rows) and `.../summaries/patient_summaries.parquet` (49.9 MB).
- Schema I checked:
  - Metadata columns: `pseudo_mrn, patient_id, patient_class (positive|negative), nct_id, split, cohort_eligibility_criteria, ...`
  - Summary columns: `pseudo_mrn, patient_summary`. Join the two files on `pseudo_mrn` and use `split=='train'`.
- Labels:
  - Positive patient with its own cohort = 2 (eligible).
  - Negative patient with its own cohort = 1 (excluded). This is noisy, because negatives were generated to fail that cohort.
  - Patient paired with a random cohort from a different NCT = 0 (not relevant). This is also noisy: there is no cancer-type column, so the pair may share a cancer.
- Cap it at 10% or less: it is oncology-only and has long EHR-style notes.
- License: CC BY-NC-ND. It is fine for internal hackathon training. Do not publish derived data. Publishing adapter weights trained on it is a grey area; the 1225 release (CC BY-NC) is the safer source if weights go public.
- Leak: none. The patients are synthetic and the trials were posted in 2020 or later.

## B. Synthetic augmentation with Nemotron (Token Factory)

**Model IDs I confirmed live:**
- `nvidia/Nemotron-3-Ultra-550b-a55b`
- `nvidia/nemotron-3-super-120b-a12b`
- `nvidia/Nemotron-3_5-Lightning`
- `nvidia/Nemotron-3.5-Super-VL` (same family as the generator of MatchMiner 1226)
- `nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B`

**Not verified:** prices are the agents' figures (Ultra $1/$3, Super $0.30/$0.90 per million tokens in/out). Throughput (about 59 tok/s per stream) and the thinking toggle (`extra_body={"chat_template_kwargs":{"enable_thinking":False}}`) are also unverified. Run one smoke call per model first.

**Plumbing:** reuse `training/T4/teach.py`. It does blind rejection sampling against the qrel gold label, and it has `--only-failed-from`. Its paths are hard-coded to `/Users/batu/...`.

| Step | What | Gold check | Calls | Cost (Ultra, thinking off) | Wall time (32 workers) |
|---|---|---|---|---|---|
| B1 | Calibrate Nemotron criterion labels on TGCA 1,015 rows | expert labels; confusion matrix | 1,015 | about $2 | about 10 min |
| B2 | Re-teach the 877 pairs T3 dropped (613 `evidence_not_verbatim`, 196 `verdict_contradicts_qrels`, 48 `excluded_without_violation`, ...) with `teach.py nvidia/Nemotron-3-Ultra-550b-a55b ... --only-failed-from <T3 cache>` | keep only traces whose verdict equals the qrel | 877 | about $5 | 15–25 min |
| B3 | Criterion rationales for the A2 2023 rows | same rejection sampling | about 1,285 | about $7 | about 20 min |
| B4 | Counterfactual hard negatives: Ultra minimally edits an eligible 2021 or SIGIR note so one named exclusion fires (label 1). Super re-judges blind; keep only agreements. | label is known by construction, then a second-judge check | 500–1,000 edits × 2 calls | $5–10, plus about $1 for Super | 30–45 min |

- Total is about $20–30 and 60–90 minutes in parallel.
- Per-call cost assumes about 1.1k input and 1.3k output tokens (the default in `distill.py`). Turning thinking on multiplies output by roughly 3–5×.
- Expect about 80% of edits to be valid. That figure is the VERDICT paper's clinician audit of LLM counterfactuals, not measured here.
- Never feed 2022 patients or the 300 test trials into any step.

## C. Training recipes, ranked by expected gain
1. **More gold data:** A1 plus A2, with TREC 2023 kept at 30% or less.
   - TrialJev trained on 9.3k pairs per epoch.
   - Our current run has 2,736 train rows from 40 patients. Adding TREC 2023 brings 37 new patients.
2. **Fix the hyperparameters.** The current run uses lr 5e-5 for 2 epochs. Use lr 1e-4, r16–32 with alpha = 2r, and 1 epoch, or 2 epochs while selecting the epoch-1 checkpoint on 2021 dev. Set every value explicitly, because the Nebius defaults (lr 1e-5, r 8, 3 epochs) are wrong for LoRA.
   - TrialJev used LoRA r16, alpha 32, lr 1e-4. Its dev loss was lowest near 0.7 epoch in 7 of 10 runs. https://arxiv.org/html/2611.10145
3. **Correct the operating point on dev only.**
   - TrialJev raised a hosted model from 63.89% to 81.28% with a decision correction fitted on dev only. This is verified in the paper text.
   - Fit per-class bias offsets on the balanced 2021 calibration split, never on 2022. Use logprobs if Token Factory returns them for fine-tuned models (unverified); otherwise apply the offsets to a k=5 vote.
   - Apply the same correction to the frontier baselines, so the comparison is fair.
4. **Gold-filtered rationales from two teachers** (gpt-oss-120b plus Nemotron, B2/B3). The precedent is Panacea's correct-only distillation, https://arxiv.org/abs/2407.11007. Keep rationales short; the verdict must never be truncated.
5. **Split scoring from explanation.** Use the label-only T1 adapter (or a `[VERDICT]` tag) for scoring, and T3 for explanations. Optionally average the T1 and T3 probabilities.
   - Explain-then-answer prompting lost 17.5–29.5 points in TrialJev, partly from outputs that hit the token cap.
   - The current schema puts the verdict last.
6. **For the pitch only, not today:** deterministic aggregation of criterion labels into a verdict. VERDICT's distilled 7B model reached F1 0.829, against 0.663 for end-to-end chain-of-thought with the same model; that roughly 16.6-point gap is my calculation from its table. GRPO is another next step (EHRMind, about 7 hours of RL).
7. **Evaluate honestly.** Run Claude, GPT and Nemotron with the same prompt on the same 300 pairs. Report accuracy, macro-F1 and kappa with a bootstrap that resamples the 50 patients.
   - 300 pairs give about ±5 points of 95% confidence interval on accuracy.
   - Also report binary accuracy on the eligible-vs-excluded subset as a rough comparison to TrialJev's 6,975-pair numbers. It is not the same denominator.

## D. Precedents for the pitch (numbers verified in the paper text unless marked)

| Paper | Setup | Result |
|---|---|---|
| TrialJev, arXiv 2611.10145 (https://arxiv.org/html/2611.10145) | Same protocol as ours: train on TREC 2021, test on the 50 TREC 2022 patients; 6,975 eligible/excluded pairs | 80.97% (Qwen3.5-27B) and 81.84% (Qwen3.8-27B). Always-eligible baseline 56.47%. One-word prompted baseline 72.89% (27B; column inferred). Hosted Jev API 63.89%, rising to 81.28% after dev-only correction. No GPT or Claude baselines. |
| EHRMind, arXiv 2505.24105 (https://arxiv.org/html/2505.24105v1) | 3-way TREC 2021, 3B model, SFT then RLVR | Balanced accuracy 63.14 / macro-F1 44.47 / kappa 44.70. GPT-4o: 38.16 / 24.77 / 7.24. Claude-3.5-Sonnet: 37.49 / 29.54 / 6.24. SFT-only: 41.71 / 35.15 / 20.95. The frontier numbers are suspiciously low, so re-run frontier models ourselves before quoting a margin. |
| VERDICT, EMNLP 2026 (https://aclanthology.org/2026.emnlp-main.2598.pdf) | 363 TREC 2021 pairs | Distilled Qwen2.5-7B F1 0.829 vs GPT-5-mini 0.828 and Claude Haiku 4.5 0.800. The undistilled 7B scored 0.738. |
| TrialGPT, Nature Comms 2024 (https://www.nature.com/articles/s41467-024-53081-z) | GPT-4 frontier bar, 1,015 criteria | Criterion accuracy 87.3%; screening time cut by 42.6%. |
| Trial-LLaMA (Nievas et al., JAMIA 2024; arXiv 2312.09958) | Distillation into LLaMA-2-70B | NDCG@10 66.36 vs GPT-3.5 67.57. I confirmed only that the paper exists; the numbers are from the agents. Its splits include TREC 2022, so cite it as a method only. |

## E. NVIDIA and EU/German angles
**NVIDIA**
- Nemotron 3 Ultra and Super as teacher and verifier, with gold rejection sampling (B1–B4).
- Nemotron zero-shot rows in the baseline table.
- MatchMiner 1226 data was generated with Nemotron 3.5 Super (per the dataset card), and `Nemotron-3.5-Super-VL` is on Token Factory.
- Frame the pipeline as an NVIDIA Data Flywheel.
- Safety Guard and Content Safety on build.nvidia.com need a user-created key. I did not test them.

**EU/German** (useful for the demo and story, not the TREC score)
- The CTIS API is live. `/ctis-public-api/retrieve/2025-524998-16-00` returned 200 JSON. Per the agent's probe, criteria come pre-split per item, with German translations.
- The DRKS bulk export is live (`DRKS_all_20261202.json` zip). Only records registered or updated in 2025 or later are CC BY 4.0.
- GraSCCo provides German letters under CC BY 4.0 (agent-verified).
- European precedent: TrialMatchAI, Nature Comms 2026, using a Netherlands Cancer Institute cohort.

## F. What not to use today
- **TREC 2022 leaks:**
  - araag2 `2022_*` configs
  - irds `trec-ct-2022`
  - 2001jdev qrels split `2022`
  - tirandazdylan/trec-ct-matching
  - TrialGPT repo `dataset/trec_2022`
  - DART trec_2022.csv
  - TrialMatchAI `matching_results.zip`
  - **Mathilde/NLI4PR** (MIT, but built directly from the 2022 topics and qrels)
  - Kevinkrs/TrialLlama (2022 rows in its train file)
  - Trial-LLaMA and LLM-Match splits
  - 2001jdev synthetic profiles (623 of its trials come from the 2022 pool)
  - TrialJev checkpoints for training (fine as a comparator)
- **Open-Patients without a filter:** it contains all 50 `trec-ct-2022-*` notes (I confirmed this in the first 6 MB of the file). Teacher-labelling it is also too slow for today.
- **Broken data:** Panacea TrialInstruct (label swap, plus overlap with our validation and calibration patients) and the TrialMatchAI finetuning zip (MedNLI cannot be separated).
- **Credentialed, so not usable today:** n2c2 2018, MIMIC-IV-Ext-CTRL-2026, MedNLI, CARDIO:DE, GGPONC, BRONCO.
- **License limits:**
  - mmai-1226 is ND: no derived data published.
  - PMC-Patients and Asclepius are NC-SA.
  - MTSamples' license is unclear.
  - DRKS records from before 2025 are copyrighted.
  - tasksource/nli4ct has no license field.
- **Low value inside 2.5 hours:**
  - TREC Precision Medicine
  - NLI4CT
  - Chia and LCT (use only for few-shot examples; the Chia link is live and CC BY 4.0)
  - CReSE
  - Kaggle Bustos
  - Synthea
  - Nemotron-Personas
  - medical-o1

Not checked: I did not test PMC-Patients against the 2022 topics (837 MB, and no viewer index), so nothing confirms it is leak-free. I made no Nemotron inference calls, so prices, rate limits and the reasoning toggle are unverified. I did not run `--fetch` against CT.gov.
Risk: the user's Tavily key was pasted in plain text in chat; rotate it after the hackathon.
