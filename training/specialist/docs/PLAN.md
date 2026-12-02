# TrialMatch — plan

## Decision (2026-12-02, 12:15, Ansor): train the specialist today; serving comes later
Architecture (agreed with the MatchLab VISION): **Nemotron 3.5 Super VL is the orchestrator** (reads documents and
photos, plans, deep-checks top trials, talks to the nurse; NVIDIA side challenge). **A fine-tuned specialist** screens
each candidate trial in parallel and returns the label; disagreements go back to Super VL.

**Today's training track (owner: Ansor, this repo):**
- Student: `nvidia/Qwen3-Nemotron-32B-RLBFF` weights via `from_checkpoint` on base `Qwen/Qwen3-32B` (LoRA r16, alpha 32,
  lr 1e-4, **1 epoch**, context 8192). Fallback if the job rejects the checkpoint: plain `Qwen/Qwen3-32B`, same data.
  Batu's probe on his account reached `running`, so the request is accepted; not yet proven to train.
- Teacher: DeepSeek V4.1 Flash 1017, thinking on, blind to the gold label; keep only answers that agree with the
  physicians (one retry). Pilot answer verified: valid JSON, sensible verdicts, ~9 s, ~$0.001 per pair.
- Data: all 3,540 training pairs (68 patients, 2021) + 164 dev pairs (7 patients). Never 2022.
  `scripts/leak_check.py` must pass before upload.
- Output the specialist learns: our compact JSON (per-criterion verdicts + label). The app's specialist slot needs only
  the label; confidence comes from the label token's logprob at inference, no extra training.
- Prices (console, 2026-12-02): LoRA fine-tuning Qwen3-32B 8K **$2.80 / 1M tokens** (~4.2M tokens per epoch, so about
  $10-12); teacher about $5. **Budget cap for today: $40 total.** Account balance $232.77.
- **Serving is not today's job.** Options, in order: (1) dedicated endpoint, Qwen3-32B on 1x H100 eu-north1, $4.70 per
  GPU-hour, needs "custom weights" (beta, enabled on request by Nebius Support; request pending); (2) a per-token
  "Qwen3-32B-LoRa" price exists ($0.10 / $0.30 per 1M), undocumented, test once a checkpoint exists; (3) Modal.
  Do not create any endpoint without Ansor's go.

### Run order for the training session
| # | Step | Command | Cost / time |
|---|---|---|---|
| 1 | Teacher pilot, 60 dev pairs | `run_model.py --split dev --limit 60 --tag pilot_think --budget 1` | $0.10, 3 min |
| 2 | Full teacher, train + dev (parallel is fine, cache is WAL) | `run_model.py --split train --tag teacher --retry-misses --budget 8` and `--split dev --tag teacher --retry-misses --budget 1` | ~$5, ~25 min |
| 3 | SFT files + leak check | `build_sft.py` then `leak_check.py` | free |
| 4 | Launch (dry run first) | `train_nemotron.py --epochs 1` then `train_nemotron.py --epochs 1 --go` | ~$10-12 |
| 5 | Watch the job, every 60 s, with a deadline; record job id, events, loss | `fine_tuning.jobs.retrieve` / `list_events` | free |
| 6 | Meanwhile: baselines on `--testset matchlab300` with `--system student --thinking off` (DeepSeek, Nemotron Lightning, Qwen3-30B-A3B, Super VL) for the later comparison | `run_model.py --testset matchlab300 ...` | ~$3 |

If the job fails on `from_checkpoint`, relaunch with `--plain-qwen` right away and note the error here.

### Training session log (2026-12-02)
| Time | Step | Result | Spend (running total) |
|---|---|---|---|
| 12:22 | 1. Teacher pilot, 60 dev pairs | valid 81.7%, agrees with physicians 60.0% (NR 14/20, E 12/20, X 10/20). 10 unparseable = 9 thinking runaways at max_tokens 6000 + 1 other; ~3,000 output tokens per call, so **~$0.0037 per pair (3.5x the earlier $0.001 estimate)** | $0.22 ($0.22) |
| 12:23-12:54 | 2. Full teacher, train + dev | dev: 164 pairs, valid 89.6%, agrees 67.1% ($0.69). Train: 4 workers from both ends and the middle, then one non-overlapping finisher (the fronts started duplicating calls); **2,324 / 3,540 agree (65.6%)**: eligible 793/1180, excluded 603/1136, not_relevant 927/1224 | ~$21.3 ($21.5) |
| 12:32 | 6 (early). Baselines on matchlab300, student prompt, thinking off | label accuracy (95% CI by patient): Qwen3-30B-A3B 66.7% (61.0-72.7), Super VL 64.0% (58.0-69.7), Lightning 56.3% (51.3-61.7); dangerous errors (excluded called eligible) 30 / 13 / 12 of 100; valid JSON 65 / 76 / 40%. `docs/RESULTS.md` | $0.25 ($21.8) |
| 12:40 | Cap raised by Ansor to **$60 incl. VAT** (~$49 before 21% VAT). New: hinted retry of the hard cases (teacher sees the physicians' label, `--hint`), merge + drop longest 5% in `build_sft.py` | | |
| 12:48 | Free recovery from cache: `parse_output` safe repairs | 1 answer recovered, 0 regressions; 826 truncated + 97 inconsistent stay rejected (docs/JOURNEY.md) | $0 |
| 12:51 | Hinted retry, dev (DeepSeek V4.1 Flash `-fast`) | **43 / 54 recovered**: eligible 15/18, excluded 17/25, not_relevant 11/11 | $0.72 ($22.5) |
| 12:54-13:01 | Hinted retry, train: 1,217 hard cases on `-fast` | `-fast` was overloaded: **843 calls failed with 529**. Of the 374 answered, **290 recovered (78%)**: eligible 95, excluded 100, not_relevant 95; 87 honest failures keep their one try | $5.05 metered at a conservative $1/$3 per 1M |
| 13:01-13:12 | Hinted retry of the 843 errored pairs on the base Flash model (`--retry-errors-of`) | **647 / 843 recovered (77%)**: excluded 277/389, eligible 187/257, not_relevant 183/197. Hinted total on train: **937 / 1,217 hard cases (77%)** | $4.85 |
| 13:03 | **Ansor: go full on; cap $100 incl. 19% VAT** (relayed plan, confirmed in this session). Wave 1 = 16K context, no drop-longest. Wave 2 = +3,000 real 2021 train-patient pairs (`scripts/more_pairs.py`, 50% excluded, leak check clean) + ~470 one-fact edits by DeepSeek (`scripts/make_edits.py`, blind-verified, max 20%) | started 13:06: teacher on train2 (base Flash, cap $18), edits (cap $6) | ~$27.6 before VAT (~$32.9 incl. VAT) |
| 13:05 | **4. Wave 1 launched: `ftjob-aba1ed18381a49c897a38f0f061b475f`** | Qwen/Qwen3-32B + from_checkpoint nvidia/Qwen3-Nemotron-32B-RLBFF (echoed by the API), LoRA r16/a32, lr 1e-4, 1 epoch, context 16384, no drop-longest. Data: 2,504 train rows (290 hinted = 11%; eligible 888, excluded 703, not_relevant 913), 153 val rows (43 hinted), ~3.0M tokens; leak check clean. Status at launch: running. Record: `data/runs/train_job_wave1.json` | ~$8.40 est. |
| 13:11 | **Wave 1 Nemotron job FAILED**: `ftjob-aba1ed18381a49c897a38f0f061b475f` | events: submitted, validation processed, training processed, then status failed with `{'code': '500', 'message': 'Internal error'}` at **0 trained tokens** (from_checkpoint, revision unpinned). HF repo is not gated; config.json identical to Qwen3-32B except transformers_version; tokenizer_config differs only in `extra_special_tokens: {}` | $0 (no tokens trained) |
| 13:11 | **Fallback per plan: plain Qwen3-32B, same data: `ftjob-a076e73ce2f8427286deb108e53b361d`** | running | ~$8.40 est. |
| 13:12 | **Nemotron retry with pinned revision 9e79464: `ftjob-ac78eba40f0846c39b8de0f8c7003d0c`** (same data; tests whether the 500 was transient or tied to the unpinned revision) | **FAILED at 13:17, same `500 Internal error` at 0 trained tokens** (after both datasets processed; plain Qwen logs `Training started` at that step) | $0 |
| 13:18 | **Decision: from_checkpoint with NVIDIA's Qwen3-Nemotron-32B-RLBFF does not train on Token Factory today** (3 attempts, 2 accounts, pinned and unpinned revision). All LoRAs ship on plain Qwen3-32B: Super VL (Nemotron) stays the orchestrator, the Qwen3-32B specialist screens. Wave 2 = plain Qwen3-32B, wave 1 settings. Repo moved to MatchLab-Hack/matchlab, branch `training/trialmatch-specialist`, `training/specialist/` | | |
| 13:04-13:12 | Wave 2: one-fact edits (`scripts/make_edits.py`, DeepSeek writes every edit + answer, separate blind verify) | **538 / 788 kept (68%)**: to_excluded 317, stays_eligible 147, to_not_relevant 74. Drops: blind verify disagreed 142, age/sex not as planned 33, edit too big/no change 53, invalid 20. Leak check clean (edited notes compared too) | $4.43 (est. -fast price) |
| 13:21 | Teacher baseline on matchlab300, student prompt, thinking off (DeepSeek V4.1 Flash) | valid 84.0%, strict agreement 59.7% (eligible 66, not_relevant 72, excluded 41 of 100) | $0.18 |
| 13:04-13:31 | Wave 2 teacher on 3,000 new 2021 train-patient pairs (`pairs_train2`, base Flash, blind, retry) | **1,806 / 3,000 agree (60.2%)**: excluded 769/1500, eligible 468/750, not_relevant 569/750 (stopped at its $18 cap at the end) | $18.33 |
| 13:30 | Untrained plain Qwen3-32B on Modal (student prompt, thinking off), tag `qwen32_base` | matchlab300: valid 56.0%, strict agreement **33.7%** (32/35/34 of 100); dev: valid 59.8%, 37.2%. Cold start 172 s, ~0.8 pairs/s | Modal ~$1.05 |
| 13:32-13:38 | Hinted retry, train2 **excluded misses only** (`--gold-only excluded`; budget forces a choice, excluded is the weak and safety-critical label) | **508 / 731 recovered (69.5%)** | $4.69 |
| 13:39 | **Wave 2 launched: `ftjob-3d1802f72fbb4da99a43aeaecb189423`** (plain Qwen3-32B, wave 1 settings: LoRA r16/a32, lr 1e-4, 1 epoch, context 16384, no drop-longest) | 4,538 train rows: excluded 1,800 / eligible 1,100 / not_relevant 1,100 (`--label-caps`, sized to the budget) + 538 edits (12%); hinted rows 1,070 (24%; 39% of excluded). Same 153 val rows as wave 1. ~5.5M tokens; leak check clean | ~$15.40 est. |
| 13:39 | Wave 1 Qwen (`ftjob-a076e73c...`) | `Training started` 13:15, still trained_steps 0 at 13:38 (job shows profile_mode=true) | |
| 13:40 | Wave 1 relaunched at **context 8192** by the teammate session on Ansor's go: **`ftjob-8dab200b47c3464a88e4b32d0b644fc7`** (same uploaded files and hyperparameters; the longest example is ~4,400 tokens, so 16K bought nothing). Now the wave 1 of record | `Training started` 13:44 | ~$8.40 est. |
| 13:41-13:44 | Cancel the 16K wave 1 (`a076e73c`, 0 tokens) with `scripts/cancel_job.py` | API returned 200, job still `running` after 180 s (known issue); asked Ansor to cancel in the console | $0 so far |
| 13:43 | Wave 2 (`3d1802f7`, 16K) `Training started` | watching: relaunch at 8192 if the 8K job steps first | |
| 13:42 | **Modal backup training of wave 1** (teammate session, Ansor's go): `scripts/modal_train.py`, 4x H200, torchrun DDP, per-device 2 x accum 2 x 4 GPUs = effective batch 16, same LoRA r16/a32/0.05 on q,k,v,o,gate,up,down, lr 1e-4 linear, warmup 5%, 1 epoch, bf16, gradient checkpointing, no packing (group_by_length), loss on the answer only, Qwen3 chat template with enable_thinking=False (matches serving). Identical wave 1 files (downloaded back from the Token Factory file ids into `data/sft_wave1/`). 2,504 rows / 2.76M tokens, 157 steps at ~4 s/step; loss 0.51 (step 5), 0.52 (step 10). Adapter + metrics.json to volume `trialmatch-lora:/adapters/modal-wave1/` | running, ETA ~13:55 | ~$6 Modal |
| 13:47 | **Wave 2 on Modal** (`WAVE=wave2 modal run --detach scripts/modal_train.py`, app `trialmatch-train-wave2`): all three Token Factory Qwen jobs still at 0 steps, Modal proven at ~2.2 s/step. Same recipe, wave 2 files (4,538 rows, same 153 val rows) -> `/adapters/modal-wave2/` | running | ~$10 Modal est. |
| 13:50 | Ansor cancelled the 16K wave 1 (`a076e73c`) in the console; the API still reported `running`, 0 steps at 13:52 | | $0 |
| 13:52 | **Wave 1 trained on Modal**: 157 steps in 8.7 min (4x H200), **train loss 0.280, validation loss 0.232** (153 val rows). Adapter `trialmatch-lora:/adapters/modal-wave1/` | scoring started 13:52 (`score_job.sh /adapters/modal-wave1 qwen32_w1_modal`) | ~$6 Modal |
| 13:53 | Token Factory jobs now redundant (both waves train on Modal): API cancel sent for wave 2 16K (`3d1802f7`); asked for console cancels | | |
| 13:56 | **Ansor's decision**: console Stop for wave 2 16K (`3d1802f7`, API cancel ignored after 122 s) and earlier for wave 1 16K (`a076e73c`). **Keep `8dab200b` (wave 1, 8K) as the Token Factory cross-check** (~$8.40 if it ever steps). API still reports `running` for both stopped jobs at 13:57; polling until 14:25 (`data/logs/tf_jobs_poll.log`) | | $0 (0 steps) |
| 14:04 | **Wave 2 trained on Modal**: 284 steps in 16.4 min (4x H200), **train loss 0.260, validation loss 0.217** (same 153 val rows; wave 1: 0.280 / 0.232). Adapter `trialmatch-lora:/adapters/modal-wave2/` | scoring next | ~$10 Modal est. |
| 14:05 | Wave 1 scored on dev (164 pairs): **valid 96.3%, strict agreement 67.1%** (eligible 39/54, excluded 25/54, not_relevant 46/56); untrained Qwen3-32B: valid 59.8%, 37.2% | matchlab300 running | |
| 14:08 | Ansor: use OpenAI as a stronger teacher. `run_model.py` now talks to OpenAI reasoning models (`--base-url https://api.openai.com/v1 --api-key-env OPENAI_API_KEY --reasoning-effort low`; no temperature, `max_completion_tokens`). The key has gpt-6.2-sol and gpt-6.2-sol-healthcare | | |
| 14:11 | Blind pilot on hard excluded train pairs DeepSeek missed (9 pairs): gpt-6.2-sol 2/9, gpt-6.2-sol-healthcare 2/9, so these cases are hard or noisy for every teacher. Next: does GPT-6.2 beat DeepSeek across the board? Baseline on matchlab300 + dev with the student prompt | running | $0.17 OpenAI |
| 14:15 | **Freeze snapshot pushed** (everything so far); work continues after it | | |
| 14:15 | **Wave 1 (Modal) scored.** matchlab300: label accuracy 66.0% (61.0-70.7) vs 64.7% untrained (inside the noise); strict 64.3% vs 33.7%; valid 96% vs 56%; **dangerous errors 39/100 vs 16/100 untrained (worse)**, excluded agreement 35/100. dev: 70.1% (64.6-76.2), strict 67.1%, valid 96.3%. Training fixed the format and kept accuracy, but made the model too ready to say eligible. Wave 2 (excluded-weighted) targets exactly this | wave 2 scoring started 14:15 | ~$2 Modal |
| 14:16 | GPT-6.2 Sol (reasoning low) baseline, student prompt: matchlab300 **67.7%** (62.3-72.7), strict 65.3%, valid 97%, dangerous 27/100; dev 72.6%. Not better than DeepSeek (70.7%), so a GPT re-teach alone is not the lever; our wave 1 student (66.0%) already matches it. Checking Sol at high reasoning and the healthcare variant | | $2.55 OpenAI |
| 14:19 | **Wave 2 first scoring INVALID**: identical to wave 1 to the decimal, done 2 s after the server came up. Cause: the response cache was keyed on the served name `trialmatch` + URL, not on the adapter, so wave 2 got wave 1's cached answers (72-96 disk-cache hits per progress line). Files moved to `data/runs/invalid/`. Fix: `run_model.py --cache-salt` (score_job/score_ab pass the adapter path). Rescoring both waves side by side, with logprobs, on one server (`score_ab.sh`) | rescoring | |
| 14:25 | GPT-6.2 Sol at reasoning high: matchlab300 66.3% (61.0-72.0), dangerous 24/100; GPT-6.2 Sol Healthcare (low): 68.3% (62.7-73.7), 25/100. **No GPT setting beats DeepSeek (70.7%): GPT re-teach dropped.** OpenAI total $7.5 | | $4.77 OpenAI |
| 14:25 | Stopped Token Factory jobs `a076e73c` and `3d1802f7` still report `running`, 0 steps, at the poll deadline (console stops not reflected in the API); never trained a token, $0 | | $0 |
| 14:20-14:30 | **Beat-Opus plan (Ansor: tune on 2021/dev only).** Target: Claude Opus 5.5 75.7% (70.0-81.0) on matchlab300 (comparison only, never a voter or teacher). `scripts/ensemble.py`: specialist logprob distribution + other models' votes, member set/weights chosen on dev, frozen to JSON before matchlab300 is read; pre-registered equal-weight ensemble reported alongside. Voters run on dev + matchlab300 with identical settings (matchlab300 reruns were 300/300 cache hits = same settings as the baselines): DeepSeek thinking off + 4 samples at T=0.8 (self-consistency), DeepSeek thinking on, DeepSeek blind teacher prompt, Super VL, Qwen3-30B, Nemotron Super 120B / Nano / Ultra (thinking off). Batu's 2021 calibration set not usable for us: 28 of its 30 patients are in our training data | running | ~$8 TF |
| 12:56 | 3. Staged SFT (blind answers only) + leak check | 2,044 train rows (~2.3M tokens), 146 val rows (40 hinted); leak check clean | $0 |

Watching the job: `scripts/watch_job.py` (60 s polls, deadline, writes `data/runs/job_status.json` and `job_events.jsonl`).

---

## Earlier decision (11:35): learned layers around a frozen Super VL (optional, not on today's path)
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

## Run order for the learned layers (optional, about $10–15)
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
- **Serving the trained specialist** (training itself is today's track, see top): LoRA of NVIDIA Qwen3-Nemotron-32B on Token Factory via `from_checkpoint`
  (`scripts/test_nemotron_ft.py` probe, `scripts/train_nemotron.py` launcher). Probe run once by Batu:
  the job reached `running`, so the checkpoint was likely accepted, but it ignored cancel (README, Known issues). Serving needs a dedicated endpoint with
  custom weights (beta, Nebius unlock).
- Super VL fine-tuning as soon as Token Factory supports it: the same teacher data is the training set.
- Evidence quoted word for word from the note and a follow-up question per `unknown` criterion.
- Image input: photo or scan of a printed doctor's letter read by Super VL directly.

## Wave 1 vs wave 2 (PROVE IT), scored side by side on one server, identical settings (14:23-14:46)
Both adapters served at once (`scripts/score_ab.sh`), exact student prompt, thinking off, label-token logprobs on.

| | Wave 1 (2,504 rows) | Wave 2 (4,538 rows, excluded-weighted + 538 edits) |
|---|---|---|
| matchlab300 label accuracy (95% CI, by patient) | 65.0% (60.0-70.0) | 65.3% (60.0-70.7) |
| matchlab300 macro-F1 | 0.632 | 0.649 |
| matchlab300 excluded cases right | 36/100 | **46/100** |
| matchlab300 dangerous errors (excluded called eligible) | 40/100 | **33/100** |
| matchlab300 valid answers | 96.7% | 97.7% |
| matchlab300 accuracy on the 90 / 80 / 70% most confident | 70 / 71 / 73% | 68 / 70 / 72% |
| dev label accuracy (95% CI) | 70.7% (64.2-77.1) | 70.7% (65.9-75.3) |
| dev macro-F1 | 0.701 | 0.711 |
| dev dangerous errors | 21/54 | 19/54 |
| training validation loss (same 153 rows) | 0.232 | 0.217 |

Plainly: **wave 2 did not raise accuracy** (the difference is inside the noise on both sets). It did what it was built
for, more excluded cases right and fewer dangerous errors, so wave 2 is the one we ship. The first wave 1 scoring
(66.0%) and this rerun (65.0%) differ by sampling at temperature 0.3, which shows the size of run-to-run noise.
Both adapters still trail the untrained base on dangerous errors (16/100): training taught the format and recall
of eligible patients, and the safety weight in the combined vote is what brings dangerous errors back down.
## 8. The combined vote, scored once (14:50)
Rules as declared in section 7 (`scripts/final_vote.py`, then `scripts/ensemble.py`; output `docs/ensemble.json`,
members `docs/final_vote_members.json`). Specialist: wave 2 (dev tie with wave 1 at 70.7%; wave 2 is listed first).
Voters in (dev accuracy >= 65%): DeepSeek self-consistency (5 samples, 73.2%), Super VL (71.3%), Nemotron Ultra
(70.7%), DeepSeek thinking on (69.5%). Out: DeepSeek blind teacher prompt (60.4%), Qwen3-30B (64.6%), Nemotron
Super 120B (60.4%), Nano (44.5%). None dropped for being unfinished.

| matchlab300 (300 pairs, 50 unseen 2022 patients) | Accuracy (95% CI) | Macro-F1 | Dangerous errors |
|---|---|---|---|
| **Combined vote, pre-registered (primary)**: specialist confidence + 4 open voters, equal weights | **71.0%** (65.0-76.3) | 0.707 | **19/100** |
| Same + dev-tuned eligible weight (0.95, no change on test) | 71.0% (65.0-76.3) | 0.707 | 19/100 |
| Dev-selected subset under the 15% dev safety limit (secondary) | 68.3% (63.3-73.0) | 0.682 | 14/100 |
| Specialist alone (wave 2, argmax of its probabilities) | 65.7% (60.0-71.0) | 0.652 | 33/100 |
| Claude Opus 5.5 (comparison only) | 75.7% (70.0-81.0) | 0.754 | 18/100 |
| Batu's frozen Nemotron vote (main app) | 74.7% (69.7-80.0) | 0.746 | 15/100 |

Said plainly: **the combined vote does not beat Claude Opus 5.5**, nor Batu's Nemotron vote; the confidence intervals
overlap, but the point estimates are 4.7 and 3.7 points lower. What combining did do: +5.3 points over the specialist
alone and dangerous errors from 33 to 19. It ties DeepSeek self-consistency on its own (71.0%), which says the open
voters mostly agree with each other on the pairs they get wrong. The dev-selected subset again did worse on test than
the pre-registered rule (dev has 7 patients), as the smoke run had warned.
| 14:58 | Teammate session stopped `8dab200b` (wave 1, 8K) in the console on Ansor's call: all three plain-Qwen Token Factory jobs are now stop-requested, none ever trained a step ($0). All Modal apps stopped (0 tasks). Session closed: no runs left | done | $0 |
