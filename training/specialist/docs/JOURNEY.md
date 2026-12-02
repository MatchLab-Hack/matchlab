# How we trained a Nemotron-based model on Token Factory when Nemotron "can't be trained"

Accel AI Innovate Berlin, 2026-12-02. Team MatchLab, training track (Ansor).
Every claim below links to a raw file in [`evidence/`](evidence/) or to code in this repo.

## The problem
- **Goal:** a model that screens patients for clinical trials better and cheaper than frontier models, trained on Token Factory, with NVIDIA Nemotron at the centre.
- **Wall 1:** Token Factory's fine-tuning list has 47 models and **no Nemotron** ([fine_tunable_models.json](evidence/fine_tunable_models.json)). On the console model pages, Nemotron 3 / 3.5 (Nano, Lightning, Super, Ultra) show fine-tuning, LoRA and custom speculator as "Not available".
- **Wall 2:** a trained model can only be served on a dedicated endpoint with custom weights, which is a beta that Nebius enables on request ([custom weights docs](https://docs.tokenfactory.nebius.com/ai-models-inference/dedicated-endpoints/custom-weights.md)).

## Route 1: find a Nemotron that shares an architecture Token Factory can train (works)
1. We read Token Factory's public OpenAPI spec instead of the docs. The fine-tuning request takes an undocumented field, `from_checkpoint: {"type": "hf", "repo", "revision", "token"}`, to start training from any Hugging Face checkpoint ([api_schema_excerpts.json](evidence/api_schema_excerpts.json)).
2. We searched NVIDIA's Hugging Face models for a Nemotron built on a trainable architecture. **`nvidia/Qwen3-Nemotron-32B-RLBFF`** is a Qwen3-32B that NVIDIA post-trained, and its config is identical in shape to `Qwen/Qwen3-32B`: `Qwen3ForCausalLM`, hidden size 5120, 64 layers, vocabulary 151,936 ([hf_architectures.jsonl](evidence/hf_architectures.jsonl)). It's under the NVIDIA Open Model License, which allows commercial use, and NVIDIA reports Arena Hard v2 55.6 vs 44.0 for the plain Qwen3-32B.
3. **The trick:** create the job on the supported base `Qwen/Qwen3-32B`, and pass NVIDIA's repo as `from_checkpoint`. Token Factory then trains NVIDIA's weights on its own infrastructure. Probe: [`scripts/test_nemotron_ft.py`](../scripts/test_nemotron_ft.py); launcher: [`scripts/train_nemotron.py`](../scripts/train_nemotron.py).
4. **Result:** Batu's probe job was accepted and reached `running`. The real training job is recorded in [PLAN.md](PLAN.md) once launched.
5. **Side finding:** a cancel can return 200 while the job keeps running. [`scripts/cancel_job.py`](../scripts/cancel_job.py) now polls until the job has actually stopped.

## Route 2: could the same trick work for Nemotron 3.5 Super VL? (ruled out, with evidence)
After the organisers said the NVIDIA challenge judges Nemotron 3.5 Super VL, we checked every route to training it:

| Route | Finding | Evidence |
|---|---|---|
| Fine-tune / LoRA on Token Factory | Not offered; organisers: "Modification of the model isn't actually supported in Nebius Token Factory yet" | console model page; organiser email |
| `from_checkpoint` trick | Super VL is `NemotronH_Omni_Reasoning_V3` (hybrid Mamba-Transformer MoE + vision encoder); no trainable model shares that architecture | [hf_architectures.jsonl](evidence/hf_architectures.jsonl), [fine_tunable_models.json](evidence/fine_tunable_models.json) |
| Custom speculator (`spec-draft`) | 36 supported targets, no Nemotron | [spec_draft_targets.json](evidence/spec_draft_targets.json) |
| Train off-platform | 120B parameters, ~240 GB in BF16: a multi-GPU cluster plus self-hosting, not feasible in a day | — |

So we designed **learned layers around a frozen Super VL**, all taught by DeepSeek and the physicians' labels: an example bank retrieved per case, rules learned from Super VL's own mistakes, and a decision head fit on physician labels ([`trialmatch/learned.py`](../trialmatch/learned.py), [`scripts/learn_rules.py`](../scripts/learn_rules.py), [`scripts/fit_head.py`](../scripts/fit_head.py)). These are built and tested offline, and kept as an option.

## Route 3: the final architecture
- **Nemotron 3.5 Super VL is the orchestrator.** It reads document photos, plans, deep-checks the top trials and talks to the nurse.
- **The trained specialist (Route 1) screens every candidate trial in parallel.** Disagreements with Super VL go to the nurse as an "unclear, please check" with a follow-up question.
- The whole system is NVIDIA Nemotron.

## Teacher → student: how the training data is made
- **Teacher:** DeepSeek V4.1 Flash 1017 on Token Factory, thinking on. We tested both modes: `chat_template_kwargs {"thinking": false}` gives 0 reasoning tokens, and the default mode thinks.
- **Blind teacher plus rejection sampling:** the teacher never sees the physicians' label. We keep only answers that are valid, internally consistent (the label follows from the criterion verdicts) and agree with the physicians ([`trialmatch/core.py`](../trialmatch/core.py) `validate`).
- **Caching, measured:**
  - Requests are ordered patient by patient, so the system prompt plus patient note form a shared prefix. On a probe, the second call reported `cached_tokens: 2304` (the first call reported `created_cache_tokens: 2304`). The pilot ran at 46–66% prompt-cache hits.
  - Every answer is stored on disk ([`scripts/run_model.py`](../scripts/run_model.py)), so crashes and restarts cost nothing. That paid off today when the orchestrator session was restarted mid-run.
  - The cache is in WAL mode, so two teacher workers run on the training set from both ends at once and meet in the middle, about twice as fast.
- **Hard caps:** every run has a USD budget and stops when it reaches it.
- **Pilot (60 dev pairs, $0.22):**
  - valid output 81.7%; agreement with the physicians 60% (not relevant 14/20, eligible 12/20, excluded 10/20)
  - [`data/logs/pilot.log`](../data/logs/pilot.log)
- **Student target:** compact JSON with per-criterion verdicts and the label, trained under a short system prompt so inference stays cheap.
- **Training settings:** LoRA r16, alpha 32, lr 1e-4, 1 epoch, context 8192.

## Data hygiene
- **Ground truth:** TREC Clinical Trials 2021/2022 physician judgments (35,832 + 35,394 judged pairs).
- **Trial text from the snapshot:** we parse the raw XML of the 2021-04-27 ClinicalTrials.gov snapshot, the version the physicians judged. The `ir_datasets` copy drops the age and sex limits, so we don't use it.
- **Split by patient, never by pair:**
  - train: 68 patients from 2021
  - dev: 7 patients from 2021
  - test: unseen 2022 patients only
- **Shared test set with the product team:** `matchlab300` (300 pairs, all 50 patients from 2022, 100 per label). Every model is compared on it.
- **Leak check:** [`scripts/leak_check.py`](../scripts/leak_check.py) compares by patient ID, normalised text and 8-word near-copies. Result: clean.

## Serving: what we found
- **Dedicated endpoints work on our account:** `GET /v0/dedicated_endpoints` returns 200. Qwen3-32B runs on 1× H100 in eu-north1, and its template lists `fine_tune` among its use cases ([dedicated_templates_selected.json](evidence/dedicated_templates_selected.json)).
- **Prices from the console:** see [prices_2026-12-02.md](evidence/prices_2026-12-02.md).
- **Custom weights:** a beta, requested from Nebius Support.
- **An unexplored lead:** the price list includes a per-token "Qwen3-32B-LoRa" item, which suggests serving LoRA models per token. It's undocumented; to be tested once a checkpoint exists.
- **Fallback:** Modal is set up. The LoRA adapter is portable, so switching to Token Factory later is a change of address and model name.

## Where the logs are
| What | Where |
|---|---|
| Decisions and run order, job ID and status | [docs/PLAN.md](PLAN.md) |
| Teacher run logs (progress, cost, cache hit rate) | `data/logs/` |
| Every model answer, with token usage | `data/runs/*.jsonl` |
| All raw API responses (re-runs are free) | `data/cache/responses.sqlite` (local, not committed) |
| Raw API / Hugging Face / price evidence | [docs/evidence/](evidence/) |
| Code history | `git log` |

---

# Training session log (12:20 onwards)

## 1. The teacher is expensive because it thinks a lot
DeepSeek V4.1 Flash with thinking on writes ~3,000 output tokens per pair (mostly reasoning), so a pair costs
~$0.0037, 3.5x the first estimate. 18% of calls (826 of ~4,500) spent the whole 6,000-token budget thinking and
returned no answer or a JSON cut off mid-criteria.

## 2. Free recovery from the cache: almost nothing to recover, honestly
We re-read every cached teacher response (5,461 at 12:48). The content format is clean: no code fences, no `<think>`
text in the answer, no trailing prose. Failures are:

| Cause | Count | Recoverable without inventing anything? |
|---|---|---|
| Cut by max_tokens (empty answer or JSON cut mid-criteria) | 826 | No: missing verdicts and label |
| Label contradicts the model's own verdicts | 88 | No: fixing it would rewrite the label |
| Invented or missing criterion ids | 8 | No |
| Complete answer missing only its final `}` | 1 | **Yes** (parse repair) |

`parse_output` now ignores trailing text after the JSON object and closes an object whose only defect is the missing
final brace after a complete `label`. Result: **1 answer recovered, 0 regressions**. The label-correctness checks
(`validate`) are unchanged.

## 3. Where the teacher disagrees with the physicians (before the hinted retry)
1,162 disagreements on 3,397 train/dev pairs with an answer (gold: eligible 371, excluded 517, not_relevant 274):

| Cause | Pairs | Share |
|---|---|---|
| No valid answer (truncated / inconsistent) | 390 | 34% |
| Relevance: teacher said not_relevant, physicians said relevant | 238 | 20% |
| Relevance: teacher said relevant, physicians said not_relevant | 185 | 16% |
| Missed exclusion: teacher left a criterion `unknown` that physicians judged | 148 | 13% |
| Over-excluded: an exclusion judged met | 110 | 9% |
| Over-excluded: an inclusion judged not_met | 84 | 7% |
| Missing info scored not_met / exclusion logic / age limit | 7 | 1% |

Takeaways: relevance is the biggest disagreement (36%), in both directions; physicians infer more than the teacher
(it says `unknown` where they decide `excluded`) yet also exclude less on thin evidence. Age/sex limits are not a
real problem (1 case).

These causes shaped the hint for the retry pass (`HINT_BY_LABEL` in `scripts/run_model.py`): per gold label it
states whether the patient is relevant, what "fails a criterion" means to the physicians (clinical inference counts,
thin evidence does not), that a related or past condition is not enough for relevance, and to keep reasoning short
because the label is known (the truncation cause). `max_tokens` goes from 6,000 to 8,000 for that pass.

## 4. Hinted retry of the hard cases (an exception to "blind teacher")
On Ansor's call (12:40), pairs the blind teacher still got wrong after its retry get one more pass in which DeepSeek
V4.1 Flash (`-fast` variant) **sees the physicians' label** plus the label-specific hint above and must name the
deciding criterion. Answers are kept only if they pass `validate()` and agree with the label, and are tagged
`hinted` in the run files; `build_sft.py` prefers a blind answer whenever one agrees. Risk we accept: a hinted answer
can rationalise the label, so its share of the training set is reported.

| Split | Hard cases | Recovered | eligible | excluded | not_relevant | Cost |
|---|---|---|---|---|---|---|
| dev | 54 | **43 (80%)** | 15/18 | 17/25 | 11/11 | $0.72 |
| train | 1,217 | **937 (77%)** | 282/387 | 377/533 | 278/297 | $5.05 + $4.85 |

The `-fast` variant answered only 374 of 1,217 train calls (843 failed with `529 System is overloaded`); the errored pairs were
re-run once on the base Flash model (`--retry-errors-of`), so every hard case got exactly one hinted answer.

## 5. The from_checkpoint job failed (13:11)
Wave 1 on NVIDIA's weights (`ftjob-aba1ed18...`) processed both datasets, then failed with `500 Internal error` at 0 trained
tokens. Batu's earlier probe also never trained a token. We checked the obvious causes: the Hugging Face repo is public and not
gated, and its config is identical to Qwen3-32B (only `transformers_version` differs; the tokenizer config adds an empty
`extra_special_tokens`). Per the plan we relaunched at once on plain Qwen3-32B with the same data, and in parallel retried
NVIDIA's weights with the revision pinned, which costs nothing if it fails before training.

The pinned-revision retry (`ftjob-ac78eba4...`) failed the same way at 13:17: datasets processed, then `500 Internal error`
with 0 trained tokens, at the point where the plain Qwen3-32B job logs `Training started`. With Batu's earlier probe that is
three attempts on two accounts, so we stopped retrying: `from_checkpoint` with this repo does not train on Token Factory today.
The specialist is a LoRA on plain Qwen3-32B (the same architecture NVIDIA post-trained); the Nemotron in the system is Super VL,
the orchestrator. The failed jobs consumed no training tokens.

### Evidence: the two failed Nemotron-32B jobs (Token Factory, 2026-12-02)
| Job id | from_checkpoint | Events | Final status |
|---|---|---|---|
| `ftjob-aba1ed18381a49c897a38f0f061b475f` | `{"type": "hf", "repo": "nvidia/Qwen3-Nemotron-32B-RLBFF"}` (no revision) | submitted 13:05, validation processed, training processed | failed 13:11, `{"code": "500", "message": "Internal error"}`, trained_tokens 0 |
| `ftjob-ac78eba40f0846c39b8de0f8c7003d0c` | same, `revision: 9e794640bdb13ee1424f418b317fd10ac93683e4` | submitted 13:12, validation processed, training processed | failed 13:17, `{"code": "500", "message": "Internal error"}`, trained_tokens 0 |

Same data, base `Qwen/Qwen3-32B`, LoRA r16, context 16384. Control: plain Qwen3-32B on the identical files
(`ftjob-a076e73ce2f8427286deb108e53b361d`) logged `Training started` at the step where both Nemotron jobs failed.
Raw records: `docs/evidence/train_job_nemotron_failed_1.json`, `..._2.json` (job requests),
watcher logs `data/logs/watch_wave1*.log`. **Decision (Ansor, 13:20): stop all Nemotron-32B attempts; all-in on plain Qwen3-32B.**

## 6. Three routes in parallel for wave 1, first finished wins (13:40-13:45)
- **Token Factory 16K** (`ftjob-a076e73c...`): `Training started` at 13:15, then 0 trained steps for 25+ minutes. No restart
  control in the console; the API cancel returned 200 but the job kept `running` (the known cancel issue).
- **Token Factory 8K** (`ftjob-8dab200b...`), same uploaded files: measured fact, the longest example is ~4,400 tokens
  (0 of 4,538 wave 2 rows over 7K), so 8K loses no data. That 16K caused the stall is a hypothesis, not proven: the 8K job
  also sat at 0 steps at first.
- **Modal** (`scripts/modal_train.py`, 4x H200): the route we control, identical files and hyperparameters, loss on the
  answer only, prompt built with the same chat template the server uses with thinking off. ~4 s per step, 157 steps.

## Why the models were trained on Modal, not Token Factory
Token Factory was our first choice and the plan of record. It is the sponsor platform, it offered training, the Nemotron
`from_checkpoint` route and serving in one place, and we built the whole pipeline for it (`train_nemotron.py`,
`watch_job.py`, `cancel_job.py`, the dedicated-endpoint dry run). We moved only because no Token Factory job trained a
single token today:

| Job | What | What happened |
|---|---|---|
| `ftjob-aba1ed18381a49c897a38f0f061b475f` | Nemotron-32B via from_checkpoint, wave 1 | failed at load, `500 Internal error`, 0 tokens |
| `ftjob-ac78eba40f0846c39b8de0f8c7003d0c` | same, revision pinned | failed at load, `500 Internal error`, 0 tokens |
| `ftjob-a076e73ce2f8427286deb108e53b361d` | plain Qwen3-32B, wave 1, 16K | `Training started` 13:15, then 0 trained steps for 40+ minutes |
| `ftjob-8dab200b47c3464a88e4b32d0b644fc7` | plain Qwen3-32B, wave 1, 8K | `Training started` 13:44, 0 steps since |
| `ftjob-3d1802f72fbb4da99a43aeaecb189423` | plain Qwen3-32B, wave 2, 16K | `Training started` 13:43, 0 steps since |

The console has no restart control, and API cancels returned 200 without stopping anything. Modal trained the identical
files with identical hyperparameters (LoRA r16/a32, lr 1e-4, 1 epoch, effective batch 16) in 8.7 minutes on 4x H200:
wave 1 train loss 0.280, validation loss 0.232.

Outcome: `a076e73c` and `3d1802f7` were stopped from the console (~13:50 and ~13:56) at $0, since they never trained a
step. `8dab200b` stays as the Token Factory cross-check. Everything else still ran on Token Factory: the data, the
DeepSeek V4.1 Flash teacher (about 13,000 calls), the hinted retries, the one-fact edits and every baseline.

## 7. Combining models to pass Claude Opus 5.5, without peeking (14:20-14:35)
Target: Claude Opus 5.5 at 75.7% (70.0-81.0) on matchlab300, 18 dangerous errors (excluded called eligible). Opus is a
comparison only: never a voter, never a teacher. Batu's frozen Nemotron vote: 74.7%, 15 dangerous.

Rules we hold ourselves to: every voter is run on dev (TREC 2021 patients we never trained on) and on matchlab300 with
identical settings; the rule is picked on dev and written to `docs/ensemble.json` before matchlab300 is read.
Batu's 2021 calibration set cannot be used to pick weights for us: 28 of its 30 patients are in our training data.

Disclosure: while building `scripts/ensemble.py` we ran it twice as a smoke test on matchlab300 with wave 1 (no
confidence yet) and four voters. That run showed the dev-selected subset overfitting dev (dev has 7 patients;
picked rule 72.0% dev, 63.3% test), while the pre-registered equal-weight vote with a dev-tuned eligible weight did
71.3%. **Declared before the final runs (14:33):** the primary result is the pre-registered rule, all open voters
with equal weight plus the specialist's confidence, with the eligible weight tuned on dev. The dev-selected
subset is reported next to it, not instead of it. Procedure frozen at the commit that adds this section.
**Voter entry rule, declared 14:30 from dev numbers only:** an open voter enters the pre-registered vote if its dev
label accuracy is >= 65%. Dev label accuracy with our student prompt: DeepSeek self-consistency 73.2%, Super VL 71.3%,
Nemotron Ultra (thinking off) 70.7%, Qwen3-30B 64.6% (out), Nemotron Super 120B 60.4% (out: our prompt's criterion ids
break its format, 10% valid), Nemotron Nano 44.5% (out, same reason). DeepSeek thinking on and the blind teacher prompt
are judged by the same rule once their dev runs finish. GPT-6.2 Sol is closed and stays out of the open vote.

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
