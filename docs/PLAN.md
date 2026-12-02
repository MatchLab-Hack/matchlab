# TrialMatch — plan

## Decision (2026-12-02, 11:35): Nemotron 3.5 Super VL is the model, frozen; everything around it is trained
The NVIDIA side challenge judges usage of **Nemotron 3.5 Super VL** only (organiser, 2026-12-02). We checked whether the
Qwen3-Nemotron-32B workaround can be repeated for Super VL. It cannot, for reasons we verified:

| Route | Result |
|---|---|
| Supervised fine-tune / LoRA of Super VL on Token Factory | Not offered (model page: "Not available"; organiser: "modification isn't supported yet") |
| `from_checkpoint` trick (what works for Qwen3-Nemotron-32B) | Needs a trainable base with the same architecture. Super VL is `NemotronH_Omni_Reasoning_V3` (hybrid Mamba-Transformer MoE + vision encoder, HF config); no trainable base on Token Factory shares it |
| Custom speculator (`spec-draft`) for Super VL | Not in the 36 supported targets (`GET /v1/fine_tuning/models/spec-draft`); a speculator would only change speed anyway |
| Train off-platform | 120B parameters, ~240 GB BF16, multi-GPU cluster, then self-hosting; not possible before the freeze |

So the model stays as NVIDIA ships it, and we train the three layers around it, with **DeepSeek V4.1 Flash as teacher**
and the **physicians' labels as ground truth**:

1. **Example bank (distillation in context).** DeepSeek screens 2021 training pairs; only answers that agree with the
   physicians are kept. For each new case, BM25 retrieves the 2 most similar verified examples (by trial condition and
   population) and puts them in Super VL's prompt. `scripts/build_bank.py`, `trialmatch/learned.py`.
2. **Learned rules.** Super VL screens 2021 training pairs; DeepSeek reads its mistakes next to the physicians' labels and
   writes short general rules. Each candidate is scored on 7 held-out dev patients and kept only if it beats no rules.
   `scripts/learn_rules.py`.
3. **Decision head.** A small logistic regression, fit on 2021 physician labels, turns Super VL's per-criterion verdicts
   into the final label (replaces hand-set thresholds; the MatchLab engine's `calibration.json` is still uncalibrated).
   Exported as JSON weights so the TypeScript engine can use it. `scripts/fit_head.py`.

Pitch line: *the model stays NVIDIA's, the expertise is learned from physicians, and every layer is measured on patients
it never saw.*

## The one skill
Input: patient note + one trial (title, conditions, age/sex limits, numbered inclusion I1..In / exclusion E1..Em).
Output: strict JSON, per-criterion verdict `met | not_met | unknown | n/a` with a short reason, `relevant`, and the label
`eligible | excluded | not_relevant` (TREC assessor rule: not_relevant = patient lacks the target condition; excluded =
fails an inclusion or meets an exclusion; otherwise eligible).

## Data (no leakage)
- Train: 2021 TREC patients (68), balanced. Dev: 7 held-out 2021 patients. Training and tuning never see 2022.
- **Headline test: `matchlab300`**, the team's shared set (300 pairs, all 50 TREC 2022 patients, 100 per label, live
  trial text, same as the MatchLab /eval leaderboard). Check: the same 300 pairs with 2021-snapshot text
  (`--split shared`). Ranking: our 450-pair set (15 patients x 30, NDCG@10). `scripts/leak_check.py` must pass first.

## Run order (about $10–15 total, about 75 min)
| # | Step | Command | Est. cost / time |
|---|---|---|---|
| 1 | Teacher: DeepSeek on 1,200 training pairs | `run_model.py --split train --limit 1200 --tag teacher --retry-misses --budget 6` | $3–5, 20 min |
| 2 | Example bank | `build_bank.py --run data/runs/teacher_train.jsonl` | free |
| 3 | Super VL + examples on 300 training pairs (mistakes for step 4) | `run_model.py --split train --limit 300 --model nvidia/Nemotron-3.5-Super-VL --system student --thinking off --fewshot 2 --tag vl_fs --budget 2` | $0.5, 5 min |
| 4 | Learn rules (3 candidates, dev-scored) | `learn_rules.py --errors-run data/runs/vl_fs_train.jsonl --budget 1` | $1.5, 15 min |
| 5 | Super VL taught (examples + rules) on 300 training pairs (fits the head) | as 3 with `--rules-file data/rules.txt --tag vl_taught` | $0.5, 5 min |
| 6 | Test: plain Super VL, + examples, + examples + rules | `run_model.py --testset matchlab300 ... --tag vl_plain / vl_fs / vl_taught` | $1.5, 10 min |
| 7 | Decision head | `fit_head.py --train-run data/runs/vl_taught_train.jsonl --apply data/runs/vl_taught_matchlab300.jsonl` | free |
| 8 | Baselines on the same 300 | DeepSeek (teacher), Kimi K3.1 Pro, Nemotron Lightning | $3–5 |
| 9 | Table | `evaluate.py data/runs/*_matchlab300.jsonl` | free |

Stop rule: if step 6 is not done by 13:30, ship what is measured and put the rest on the roadmap slide.

## Roadmap (not today)
- **Weight training, Track B:** LoRA of NVIDIA Qwen3-Nemotron-32B on Token Factory via `from_checkpoint`
  (`scripts/test_nemotron_ft.py` probe, `scripts/train_nemotron.py` launcher). Probe run once by Batu:
  the job reached `running`, so the checkpoint was likely accepted, but it ignored cancel (README, Known issues). Serving needs a dedicated endpoint with
  custom weights (beta, Nebius unlock).
- Super VL fine-tuning as soon as Token Factory supports it: the same teacher data is the training set.
- Evidence quoted word for word from the note and a follow-up question per `unknown` criterion.
- Image input: photo or scan of a printed doctor's letter read by Super VL directly.
