# MatchLab - Vision (read this first, every agent)

Accel AI Innovate Berlin, 2026-12-02.
Submission closes 15:00 CET.
Code freeze 14:15.
Nothing ships after 14:15 except bug fixes approved by the integrator.

## One sentence

MatchLab matches patients to the right clinical trials in seconds, privacy-safe on open NVIDIA Nemotron models, at a fraction of the cost.
Nemotron is the model that does the real work: it powers the screening agent end to end.

## Problem

About 80% of clinical trials miss their enrollment targets.
Study nurses screen patient records by hand against long inclusion and exclusion criteria.
Sponsors (pharma, CROs) pay thousands of euros per enrolled patient.
European hospitals cannot send patient data to US model APIs.

## Customer and business model

User: study nurse or study physician at a hospital trial site.
Payer: sponsor or CRO, per qualified referral; free for the hospital.
Start: 2-3 pilot sites, later on-prem or EU dedicated endpoints.

## The one flow (do not add a second one)

1. Nurse pastes a patient summary (English, pseudonymized; demo patients from TREC CT 2022).
2. Retrieval: candidate open trials from ClinicalTrials.gov (cached), ranked with Qwen3-Embedding-8B.
3. Pre-filter: small Nemotron model drops clearly irrelevant trials.
4. Criterion check: Nemotron Super 120B judges every criterion as met / violated / unclear, with the quoted evidence sentence from the note.
5. Output: ranked trials, per-criterion checkmarks with evidence, follow-up questions for "unclear", cost and latency of this screening.

Batch view: the same pipeline over all 50 demo patients, shortlist plus total cost and time.

## Judging criteria (each 1-5) and what proves it

| Criterion | Weight | Proof |
|---|---|---|
| Product and user value | 25% | The flow works live in a browser, evidence quotes, follow-up questions, batch view |
| Problem and company potential | 20% | Sourced market numbers, payer, competitor slide, quotes from people at the event |
| Measurable model advantage | 20% | `/eval` table: no-model baseline, Nemotron Lightning alone, Nemotron Super alone, Nemotron cascade, gpt-oss-120b, Claude, fine-tuned variants; accuracy, cost per patient, latency p50/p95, confidence intervals, raw data download |
| Technical execution and Token Factory use | 20% | Three Token Factory roles (embedding, pre-filter, criterion check), json_schema outputs, temperature 0, retries, fallback, cache, architecture diagram on `/models` |
| Demo clarity | 10% | Example buttons, live cost counter, backup screen recording |
| Responsible design | 5% | PII scrubber before every model call, "unclear" instead of guessing, decision support only, nothing stored, Zero Data Retention |

A criterion missing from the slides scores zero.
Every slide maps to one criterion.

## Models (Nebius Token Factory, OpenAI-compatible API)

- Base URL `https://api.tokenfactory.nebius.com/v1/`, key in env `NEBIUS_API_KEY`, never committed.
- NVIDIA Nemotron is mandatory and central (NVIDIA Nemotron bounty: Nemotron must power the agent).
- Pre-filter: Nemotron 3.5 Lightning (cheap, fast).
- Criterion check and agent planning: Nemotron Super 120B.
- Retrieval: `Qwen/Qwen3-Embedding-8B`.
- Comparison only: `openai/gpt-oss-120b` (open) and Claude (closed, disclosed).

## Training experiments (parallel, never on the demo path)

Same base model, same test set (TREC CT 2022, never trained on), same runner in `training/`.
Base model: a Nemotron model if Token Factory can fine-tune it, otherwise the smallest supported base (for example Qwen3-8B); Teammate B confirms before anyone starts.
The leaderboard on `/eval` compares T1, T2, T3 against the untrained base, Nemotron Super and Claude on accuracy, cost per patient and latency.
Serving a trained adapter needs a Nebius dedicated endpoint (support unlock, ask at the Nebius booth); without it, show offline eval numbers as proof and roadmap.

## Team: three big tasks, everyone trains

Everyone has access to the whole repo and may run as many agents as they like.
Each person owns one big task end to end, including one training run.
Stay inside your own folders; for anything in another owner's folder, message that owner.
Each person uses their own Nebius Token Factory account and key (each redeems the $100 Builders Pack), so training runs in parallel without sharing keys.

| Owner | Big task | Folders | Training run |
|---|---|---|---|
| Teammate A | Product: the clinician UI, single flow, batch screening of all 50 demo patients, German doctor's letter input, hosting on Cloudflare | `app/` | T1: TREC CT 2021 patient-trial labels |
| Teammate B | Proof: benchmark runner, all baselines, `/eval` page with confidence intervals and raw data, the training leaderboard | `eval/`, `training/` | T2: SIGIR 2016 cohort (or synthetic German notes if SIGIR is unavailable) |
| Firstmate crew | Engine: retrieval, Nemotron pre-filter and criterion agent, PII scrubber, cost tracking, data | `engine/`, `data/` | T3: criterion-level reasoning distilled from a large model on TREC CT 2021 |
| Captain | Pitch: slides, 5-minute script, submission texts, customer quotes from the event, final integration call | `pitch/` | - |

## Contract between engine and app (do not break it)

```ts
matchPatient(note: string, opts?: { maxTrials?: number }): Promise<MatchResult>

type MatchResult = {
  trials: Array<{
    nctId: string
    title: string
    score: number            // 0..1
    verdict: "eligible" | "excluded" | "not_relevant"
    criteria: Array<{
      text: string
      kind: "inclusion" | "exclusion"
      status: "met" | "violated" | "unclear"
      evidence?: string      // exact sentence quoted from the note
      question?: string      // follow-up question when status is "unclear"
    }>
  }>
  costUsd: number
  latencyMs: number
  models: string[]
}
```

Change this contract only with the captain's OK.

## Rules for every agent

- One flow. No login, no EHR integration, no patient-facing version today.
- Small commits on your own branch, merged to `main` only when the build is green.
- Never commit keys, never put real patient data anywhere.
- The production URL and the slide link stay stable; no preview URLs in slides or submission.
- If you are blocked for more than 15 minutes, say so immediately.

## Timeline

| Time | Milestone |
|---|---|
| 11:30 | Flow end-to-end on the production URL |
| 12:00 | First eval numbers on a sample |
| 13:00 | All must-haves done, full eval numbers |
| 13:30 | Feature freeze, bug fixes only |
| 14:15 | Code freeze, final deploy, backup recording |
| 14:45 | Slides and submission texts final |
| 14:45-14:55 | Test every link in an incognito window, full 5-minute rehearsal |
| 15:00 | Submit |
