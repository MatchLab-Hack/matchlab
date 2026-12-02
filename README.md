# Nemotron training for clinical trial matching

Distill a strong open teacher (DeepSeek V4.1 Flash) into NVIDIA **Qwen3-Nemotron-32B** on Nebius Token Factory.
The trained model reads one patient note and one clinical trial, checks every eligibility criterion, and labels the pair
`eligible`, `excluded` or `not_relevant`. It is trained and tested on physician judgments from TREC Clinical Trials 2021/2022.

Full design and decisions: [docs/PLAN.md](docs/PLAN.md).

## Status

| Step | State |
|---|---|
| Data: 3,935 trials parsed from the 2021 ClinicalTrials.gov snapshot, splits by patient | Done (`data/`) |
| Pipeline: prompts, validator, teacher runner with caching, SFT builder, evaluator | Done, tested offline end to end |
| Teacher pilot (60 pairs, thinking on vs off) | Not run |
| Full teacher run (~3,540 pairs, about $10, hard budget cap) | Not run |
| `from_checkpoint` probe: can Token Factory start a LoRA job from NVIDIA's weights? | Script ready, not run |
| Fine-tune and evaluation on unseen 2022 patients | Not run |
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

# can we train from NVIDIA's weights? (20-row probe, cancels itself)
.venv/bin/python scripts/test_nemotron_ft.py

# real fine-tune via the from_checkpoint workaround (dry run first; --go spends credits)
.venv/bin/python scripts/train_nemotron.py
.venv/bin/python scripts/train_nemotron.py --go          # --plain-qwen for the Qwen3-32B fallback

# baselines and scoring on unseen 2022 patients
.venv/bin/python scripts/run_model.py --split test --system student --thinking off --model moonshotai/Kimi-K3.1-Pro --tag kimi
.venv/bin/python scripts/evaluate.py data/runs/kimi_test.jsonl
```

## Next improvements
- Require evidence quoted word for word from the note, plus a follow-up question for every `unknown` criterion.
- Teacher blind first; on a miss, retry with the physicians' label shown, still under the evidence check, to keep hard cases.
- Use "met = patient passes" for both inclusion and exclusion criteria.

## Data sources
TREC Clinical Trials 2021/2022 topics and qrels (trec.nist.gov), ClinicalTrials.gov snapshot of 2021-04-27.
