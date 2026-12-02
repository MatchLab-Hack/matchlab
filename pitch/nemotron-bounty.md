# NVIDIA Nemotron bounty: how MatchLab uses Nemotron 3.5 Super VL

## What Super VL does in the product
- **Reads the documents.** Super VL turns a photo of a doctor's letter or lab report into a patient summary ([`engine/document.ts`](../engine/document.ts)). Names and identifiers are scrubbed from that text before it goes to the screening models ([`engine/pii.ts`](../engine/pii.ts)).
- **Talks to the nurse.** The agent chat runs on Super VL with tools (`get_criteria`, `get_evidence`, `recheck_criteria`, `what_if`). An answer without verbatim evidence or a tool result becomes "not in the data" ([`engine/agent-chat.ts`](../engine/agent-chat.ts)).
- **Orchestrates.** Behind the flag `MATCHLAB_AGENT_MODE=orchestrator`, Super VL calls `read_document`, `search_trials`, `screen_trial` (parallel subagents), `deep_check` and `ask_nurse` ([`engine/orchestrator/`](../engine/orchestrator/orchestrator.ts)). The deployed demo runs the faster pipeline mode.
- **Nemotron 3 Super 120B gives the verdict**, then checks each criterion as met, violated or unclear and quotes the sentence from the note ([`engine/verdict.ts`](../engine/verdict.ts)).

Why Super VL: vision, reasoning and tool calls in one open model that a hospital can host itself (EU-hostable).

## How we get the most out of it
All numbers: TREC CT 2022, 300 physician-labelled pairs, 50 patients, 95% patient-cluster bootstrap CIs.

| What we measured | Result | Source |
|---|---|---|
| Super VL, thinking off vs on | macro-F1 .705 vs .691; p50 0.70 s vs 3.9 s; $0.0016 vs $0.0089 per patient | [`bench.json`](../public/eval/bench.json) |
| Super 120B, thinking off vs on | .729 vs .627 (Δ +0.10, p = 0.002) | [`bench.json`](../public/eval/bench.json) |
| Document photos vs typed notes (Super VL reads, 120 pairs) | macro-F1 .704 vs .706; 90% identical verdicts | [`bench.json`](../public/eval/bench.json) robustness |
| Evidence quotes found verbatim in the note, thinking off | Super VL 94% (1,245 of 1,325); Super 120B 87% (903 of 1,033) | [`bench.json`](../public/eval/bench.json) faithfulness |
| Voting ensemble: Super 120B + Nano + Super VL, thinking off | .746 (.694–.800), $0.0039 per patient, 1.4 s p50 | [`results-2022.json`](../eval/ensemble/results-2022.json) |
| Claude Opus 5.5, for comparison | .728, $0.049 per patient | [`bench.json`](../public/eval/bench.json) |

Thinking off made both models faster and cheaper with no accuracy loss, and Super 120B got significantly better. The ensemble scores best but isn't in the product yet.

## Training track: pushing Token Factory
Token Factory's fine-tuning list has no Nemotron. Through an undocumented `from_checkpoint` field in its OpenAPI spec, we started a `Qwen/Qwen3-32B` job on NVIDIA's `nvidia/Qwen3-Nemotron-32B-RLBFF` weights. It processed both datasets, then failed with `500 Internal error` at 0 trained tokens (`ftjob-aba1ed18381a49c897a38f0f061b475f`); the pinned-revision retry is `ftjob-ac78eba40f0846c39b8de0f8c7003d0c`. Super VL can't take this route: no trainable base shares its architecture. Source: MatchLab-Hack/nemotron-training `docs/JOURNEY.md`. The deployed product runs no fine-tuned model.
