# Training story: the specialist, and why it was trained on Modal

Owner: Ansor. Full log with every job id, cost and decision: [`training/specialist/docs/JOURNEY.md`](https://github.com/MatchLab-Hack/matchlab/blob/training/trialmatch-specialist/training/specialist/docs/JOURNEY.md) and `PLAN.md` on branch `training/trialmatch-specialist`.

## What we trained
- **Student:** Qwen3-32B with a LoRA adapter (r16, alpha 32, 1 epoch). It reads a patient note and one trial, gives a verdict per eligibility criterion, then the label: eligible, excluded or not relevant.
- **Teacher:** DeepSeek V4.1 Flash on Token Factory, run blind to the physicians' label. We kept only answers that were valid, internally consistent and matched the physicians. For wrong answers we ran one retry showing the physicians' label, and kept the result only if it passed the same checks.
- **Data:** TREC Clinical Trials 2021 physician judgments. Wave 1 has 2,504 examples. Wave 2 has 4,538: about 1,500 more real pairs, plus 538 one-fact edits of real notes that DeepSeek wrote and a second blind DeepSeek call verified. We never trained on 2022 data, and the leak check against the shared 300-pair test set is clean.
- Claude wrote code and checks only. Every training answer came from DeepSeek.

## Why not Nemotron weights
- Token Factory can't fine-tune any Nemotron model. Through an undocumented `from_checkpoint` field we started a Qwen3-32B job on NVIDIA's Qwen3-Nemotron-32B weights. Both attempts failed at load with `500 Internal error` and 0 trained tokens.
- Super VL can't be trained this way at all: no trainable model on Token Factory shares its architecture.
- So the NVIDIA story is Super VL as the orchestrator, and the trained specialist is plain Qwen3-32B.

## Why Modal instead of Token Factory
Token Factory was our first choice and the plan of record. We built the launcher, watcher, cancel tool and endpoint dry run for it. We moved only because **no Token Factory fine-tuning job trained a single token today**:

| Job | What happened |
|---|---|
| `ftjob-aba1ed18381a49c897a38f0f061b475f`, `ftjob-ac78eba40f0846c39b8de0f8c7003d0c` (Nemotron weights) | failed at load, `500 Internal error`, 0 tokens |
| `ftjob-a076e73ce2f8427286deb108e53b361d` (Qwen3-32B, wave 1) | "Training started" at 13:15, then 0 steps for 40+ minutes |
| `ftjob-8dab200b47c3464a88e4b32d0b644fc7` (wave 1 at 8K), `ftjob-3d1802f72fbb4da99a43aeaecb189423` (wave 2) | "Training started", 0 steps |

The console has no restart control, and API cancels returned 200 without stopping the jobs. Modal trained the **identical files with identical settings** in 8.7 minutes on 4× H200: wave 1 train loss 0.280, validation loss 0.232. That rules out our data and setup as the cause.

What still ran on Token Factory: the data generation, about 13,000 DeepSeek teacher calls, the retries, the one-fact edits and every baseline. The stalled jobs were stopped from the console at $0. One job (`8dab200b`) is kept as a Token Factory cross-check.

## How to say it on stage
> "We trained on Token Factory first: 13,000 teacher calls ran there. When the fine-tuning jobs stalled at zero steps, we moved the same files to Modal and had the model trained in under 9 minutes. Every job ID is in our logs."

Don't phrase it as blame: Nebius is a sponsor. The job table speaks for itself.

## Results (matchlab300, 300 physician-labelled pairs, scored once under rules declared beforehand)
| Run | Accuracy | Dangerous errors (excluded called eligible) |
|---|---|---|
| Qwen3-32B untrained | 64.7% | 16 |
| Wave 1 specialist | 65.0% | 40 |
| Wave 2 specialist (ships) | 65.3% | 33 |
| Pre-registered combined vote (wave 2 + DeepSeek + Super VL + Ultra) | 71.0% (65.0–76.3) | 19 |
| Batu's frozen Nemotron vote (best open result, not in the live app yet) | 74.7% | 15 |
| Live app: Nemotron Super 120B, thinking off | 73.3% | 21 |
| Claude Opus 5.5, same prompt as the app (comparison only) | 73.0% | 13 |
| Claude Opus 5.5, criteria prompt (comparison only) | 75.7% | 18 |

The trained specialist did not beat the Nemotron vote on accuracy. Its real gains are format (97% well-formed answers vs 56% untrained) and running as one 32B model that a hospital could host on site. The headline stays the Nemotron result: on par with Claude Opus 5.5 on accuracy at about 30x lower cost (live app, $0.00165 vs $0.049 per patient), and the voting team at about 12x lower cost. On dangerous errors Opus is level or slightly ahead (13 to 18 depending on prompt, vs 15 for the vote), so don't claim the Nemotron models are safer. All 18 runs: `training/specialist/docs/RESULTS.md`.
