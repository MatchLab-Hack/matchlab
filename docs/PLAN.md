# TrialMatch — training plan

## The one skill the model must learn
Input: a pseudonymized patient note + one clinical trial (title, condition, age/sex limits, inclusion and exclusion criteria, numbered by our code).
Output (strict JSON, terse so it is fast and cheap at hospital scale):

```json
{"relevant": true,
 "criteria": [{"id": "I1", "v": "met", "why": "45-year-old man"},
              {"id": "E3", "v": "not_met", "why": "no prior chemotherapy mentioned"}],
 "label": "eligible"}
```

- `v` is one of `met | not_met | unknown | n/a`. For exclusion criteria `met` means the exclusion applies.
- Label rule (TREC assessor guideline):
  - `not_relevant`: the patient does not have the condition the trial targets.
  - `excluded`: relevant, but fails an inclusion criterion or meets an exclusion criterion.
  - `eligible`: relevant, and nothing in the note rules them out (`unknown` does not exclude).
- Ranking score = `eligible > excluded > not_relevant`, ties broken by share of inclusion criteria met.

## Data
- Ground truth: TREC Clinical Trials 2021 (train) and 2022 (test) physician labels, ClinicalTrials.gov snapshot 2021-04-27 parsed from raw XML (keeps age/sex limits).
- Split by patient, never by pair: 2021 → 68 train topics + 7 dev topics; 2022 → test only (unseen patients).
- Train pool: balanced, ~1,200 pairs per label, capped per topic so no patient dominates.

## Teacher → student
- Teacher: DeepSeek V4.1 Flash 1017 on Token Factory, thinking on, blind to the gold label.
- Keep only outputs whose label matches the physicians' label (rejection sampling); one retry at higher temperature for misses.
- Caching: identical system prompt first, then the patient note, then the trial; requests ordered patient by patient so the shared prefix hits Token Factory's prompt cache. Every response is also cached on disk (resumable, re-runs cost nothing).
- Student: NVIDIA Qwen3-Nemotron-32B-RLBFF, LoRA on Token Factory via `from_checkpoint` (base `Qwen/Qwen3-32B`), served on a Qwen3-32B dedicated endpoint in eu-north1.
- Fallback student: plain `Qwen/Qwen3-32B` (same endpoint template).

## Evaluation (2022 patients, never seen in training)
- Pair classification: accuracy and macro-F1 over 3 labels, balanced test set.
- Ranking: NDCG@10 per patient over the judged trials.
- Cost per screened patient and latency, versus DeepSeek Flash (teacher), Kimi K3.1 Pro, Nemotron Lightning.

## Open items
- Does the fine-tuning API accept `from_checkpoint` with NVIDIA's repo? (probe script ready: `scripts/test_nemotron_ft.py`)
- Deploying trained weights to a dedicated endpoint (custom weights, beta): confirm with Nebius.
- Fine-tuning price is not visible via the API; check console billing before the full run.
