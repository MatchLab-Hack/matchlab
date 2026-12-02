# Nemotron training for clinical trial matching

Distill a strong open teacher (DeepSeek V4.1 Flash) into NVIDIA **Qwen3-Nemotron-32B** on Nebius Token Factory.
The trained model reads one patient note and one clinical trial, checks every eligibility criterion, and labels the pair
`eligible`, `excluded` or `not_relevant`. It is trained and tested on physician judgments from TREC Clinical Trials 2021/2022.

Full design and decisions: [docs/PLAN.md](docs/PLAN.md).
This repo is the one training track for MatchLab ([MatchLab-Hack/matchlab](https://github.com/MatchLab-Hack/matchlab)); `training/` there is documentation only and links here.

## Status

| Step | State |
|---|---|
| Data: 3,935 trials parsed from the 2021 ClinicalTrials.gov snapshot, splits by patient | Done (`data/`) |
| Pipeline: prompts, validator, teacher runner with caching, SFT builder, evaluator | Done, tested offline end to end |
| Teacher pilot (60 pairs, thinking on vs off) | Not run |
| Full teacher run (~3,540 pairs, about $10, hard budget cap) | Not run |
| `from_checkpoint` probe: can Token Factory start a LoRA job from NVIDIA's weights? | Script ready, not run |
| Fine-tune and evaluation on unseen 2022 patients (headline: shared matchlab300 set) | Not run |
| Serving the trained model | Needs a dedicated endpoint with custom weights (beta, unlocked by Nebius support) |

## Why this route
Native Nemotron 3 / 3.5 models are not fine-tunable on Token Factory. `nvidia/Qwen3-Nemotron-32B-RLBFF` uses the Qwen3-32B
architecture, which is. The fine-tuning API accepts `from_checkpoint: {"type": "hf", "repo": ...}`, so the job names
`Qwen/Qwen3-32B` as base and starts from NVIDIA's weights. `scripts/test_nemotron_ft.py` checks this with 20 tiny rows
and cancels the job; `scripts/train_nemotron.py` launches the real run the same way.

## Data (in `data/`)
| File | Content |
|---|---|
| `pairs_train.jsonl` | 3,540 pairs, 68 patients (2021), balanced: 1,180 eligible / 1,136 excluded / 1,224 not relevant |
| `pairs_dev.jsonl` | 164 pairs, 7 held-out 2021 patients |
| `pairs_test.jsonl` | 450 pairs, 15 unseen 2022 patients, 150 per label |
| `trials.jsonl` | the 3,935 trials those pairs use, with age/sex limits and criteria split into numbered I1..In / E1..Em |
| `topics.json` | patient notes, 2021 and 2022 |

Training set size: about 4.2M tokens per epoch, median about 1,000 tokens per example.

## Test sets
Two tables, headline first, so our numbers sit on the same scale as every other model on the MatchLab /eval leaderboard:

| Set | Content | Role |
|---|---|---|
| `matchlab300` | 300 pairs, all 50 TREC CT 2022 patients, 100/100/100, from `data/test/trec2022_300.jsonl` in MatchLab-Hack/matchlab | **Headline number**, shared by every model |
| `test` (`data/pairs_test.jsonl`) | 450 pairs, 15 TREC CT 2022 patients, 150 per label | Second table |

The matchlab300 file is not copied into this repo. `trialmatch/testsets.py` reads it from, in order:
1. `--testset-path <file>` or the `MATCHLAB300_PATH` environment variable (a local copy, e.g. a matchlab checkout);
2. `data/cache/trec2022_300.jsonl` (git-ignored);
3. a download from the private matchlab repo with the GitHub CLI (`gh auth login` first, org access needed), saved to 2.

It refuses a file that is not exactly 300 pairs, 50 patients, 100/100/100.
Trials in that file are live ClinicalTrials.gov records; their raw eligibility text is split into I1..In / E1..Em with the same parser as `data/trials.jsonl`.

Leak check: `scripts/leak_check.py` compares every training and validation file (`data/pairs_train.jsonl`, `data/pairs_dev.jsonl`, `data/sft/*.jsonl`, teacher runs on train/dev, plus any paths given) against the matchlab300 patients and all TREC 2022 topics, by patient id, by normalised note text and by near-copy (8-word shingles).
It exits 1 on any overlap; run it before every fine-tune.
Current result: clean (68 train and 7 dev patients, all 2021; 0 overlap). Five training pairs use a trial that also appears in matchlab300 with a different patient, which is not a patient leak.

## Run
```sh
python3 -m venv .venv && .venv/bin/pip install openai
echo "NEBIUS_API_KEY=..." > .env                      # never commit this file

# rebuild data (needs data/raw: TREC topics/qrels + ClinicalTrials.part1-5.zip from trec.nist.gov)
.venv/bin/python scripts/build_data.py

# teacher pilot, then full teacher run (cached on disk; re-runs are free)
.venv/bin/python scripts/run_model.py --split dev --limit 60 --tag pilot_think --budget 1
.venv/bin/python scripts/run_model.py --split train --tag teacher --retry-misses --budget 15
.venv/bin/python scripts/run_model.py --split dev --tag teacher --budget 2

# SFT files (keeps only teacher answers that agree with the physicians)
.venv/bin/python scripts/build_sft.py

# no test patient in training data? (exit 1 on overlap)
.venv/bin/python scripts/leak_check.py

# can we train from NVIDIA's weights? (20-row probe, cancels itself and confirms the cancel)
.venv/bin/python scripts/test_nemotron_ft.py
.venv/bin/python scripts/cancel_job.py ftjob-...      # cancel any job and confirm it stopped (see Known issues)

# real fine-tune via the from_checkpoint workaround (dry run first; --go spends credits)
.venv/bin/python scripts/train_nemotron.py
.venv/bin/python scripts/train_nemotron.py --go          # --plain-qwen for the Qwen3-32B fallback

# baselines and scoring on unseen 2022 patients: shared headline set, then the 450-pair set
.venv/bin/python scripts/run_model.py --testset matchlab300 --system student --thinking off --model moonshotai/Kimi-K3.1-Pro --tag kimi
.venv/bin/python scripts/run_model.py --split test --system student --thinking off --model moonshotai/Kimi-K3.1-Pro --tag kimi
.venv/bin/python scripts/evaluate.py data/runs/kimi_matchlab300.jsonl data/runs/kimi_test.jsonl   # prints both tables

# offline checks (no network, no credits)
.venv/bin/python -m unittest discover -s tests -v
```

## Serving
Token Factory's shared (serverless) endpoints only serve its catalog models, not our fine-tuned weights.
Serving the trained LoRA needs a **dedicated endpoint with custom weights**, which is a beta feature that Nebius support unlocks per account.
Until that is unlocked we report offline test numbers only (the two tables above, from `scripts/evaluate.py`), and the MatchLab app keeps using catalog models.
Once unlocked: deploy the fine-tuned checkpoint to a dedicated endpoint, then run `scripts/run_model.py --testset matchlab300 --system student --base-url <endpoint> --model <deployed name>` so the served model is scored on the same set.

## Known issues
- **Cancel returns 200 but the job keeps running.** Probe job `ftjob-44018ec9...` still showed `running` (0 trained tokens) after three successful cancel calls.
  `scripts/cancel_job.py` and `scripts/test_nemotron_ft.py` therefore poll the status for up to 3 minutes after a cancel and print a loud warning (exit 3) if it has not reached `cancelled`/`failed`/`succeeded`.
  Then cancel the job in the Token Factory console (Fine-tuning, the job, Cancel), and contact Nebius support if it still does not stop.

## Next improvements
- Require evidence quoted word for word from the note, plus a follow-up question for every `unknown` criterion.
- Teacher blind first; on a miss, retry with the physicians' label shown, still under the evidence check, to keep hard cases.
- Use "met = patient passes" for both inclusion and exclusion criteria.

## Data sources
TREC Clinical Trials 2021/2022 topics and qrels (trec.nist.gov), ClinicalTrials.gov snapshot of 2021-04-27.
