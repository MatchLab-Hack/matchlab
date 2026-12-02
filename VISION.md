# MatchLab - Vision (read this first, every agent)

Accel AI Innovate Berlin, 2026-12-02.
Submission closes 15:00 CET.
Code freeze 14:15.
Nothing ships after 14:15 except bug fixes approved by the integrator.

## One sentence

MatchLab matches patients to the right clinical trials in seconds, privacy-safe on open NVIDIA Nemotron models, at a fraction of the cost.
NVIDIA Nemotron 3.5 Super VL is the hero model: it is the orchestrator agent that reads the patient's documents, plans the screening, sends fine-tuned specialist subagents out in parallel, checks every criterion and talks to the nurse in the Ask MatchLab agent chat.

Live app: https://matchlab-app.pages.dev (the only URL in slides and submission).
Repos: https://github.com/MatchLab-Hack/matchlab (product), https://github.com/MatchLab-Hack/nemotron-training (training, roadmap only).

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

1. Nurse uploads a photo or scan of a doctor's letter, lab report or medication list, or pastes a patient summary; the orchestrator (Nemotron 3.5 Super VL) reads the document and writes the pseudonymized English summary (PII scrubber runs after it). Demo documents are synthetic; demo summaries come from TREC CT 2022.
2. Retrieval: candidate open trials from ClinicalTrials.gov (cached), ranked with Qwen3-Embedding-8B.
3. Fan-out: the orchestrator starts one specialist subagent per candidate trial, in parallel; each returns eligible / excluded / not relevant plus a confidence.
4. Deep check: the orchestrator checks the top trials criterion by criterion as met / violated / unclear, with the quoted evidence sentence from the note.
5. Disagreement: when the specialist and Nemotron disagree, the trial is marked "unclear, please check" with a concrete follow-up question for the nurse.
6. Output: ranked trials, per-criterion checkmarks with evidence, follow-up questions, cost and latency of this screening.
7. Ask MatchLab agent chat: the nurse talks to the orchestrator ("why excluded?", "what is missing to qualify?", "what if her HbA1c is 7.2?"); it keeps the conversation, can call the same tools (re-run the specialist, re-check criteria) and answers only from the criteria and the quoted evidence, otherwise "not in the data".

Batch view: the same pipeline over all 50 demo patients, shortlist plus total cost and time.

## Agents and tools (orchestrator pattern)

- Orchestrator: `nvidia/Nemotron-3.5-Super-VL` with function calling. Tools: `read_document`, `search_trials`, `screen_trial` (starts a specialist subagent), `deep_check`, `ask_nurse`.
- Triage specialist: Qwen3-8B fine-tuned on Token Factory on physician-labelled TREC CT 2021 pairs (never 2022); sorts every candidate trial into relevant / not relevant, fast and cheap.
- Eligibility judge specialist: Qwen3-32B fine-tuned on Token Factory on the relevant 2021 pairs only; decides eligible vs excluded.
- Both are served on Modal as OpenAI-compatible endpoints; each is used only if the shared 300-pair test set shows it helps.
- Behind a feature flag: the default stays the plain Nemotron pipeline until the 300-pair eval shows orchestrator + specialist at least as good as Nemotron alone; if the specialist is not live by 13:45, the flag stays off and it is roadmap.
- Roadmap: more specialists (criterion parser, lab value reader, hard-exclusion detector), all orchestrated by Nemotron.

## Interface

- Agent chat layout: three panes - left a list of agents (the orchestrator and its specialists, each with a status), middle the conversation with the orchestrator, right a live panel showing the agent's work (trace, trials, evidence). Layout idea inspired by agent-chat apps; our own code and look, no copied code, assets or brand (the reference repo is noncommercial-licensed).
- Orbs: the orchestrator is a large NVIDIA-green orb; each specialist is a small orb that flies out to its trial and flows back. States: thinking = soft pulse, eligible = green, excluded = red, not relevant = grey, disagreement = amber with "?". Hover shows trial, verdict, confidence, time, cost. Calm glass-and-light look, no faces, no mascot, respects reduced motion, never slows the demo.
- The same orb language appears on the landing page, in the demo video and in the slides.

## Judging criteria (each 1-5) and what proves it

| Criterion | Weight | Proof |
|---|---|---|
| Product and user value | 25% | The flow works live in a browser: document upload, agent chat, evidence quotes, follow-up questions, batch view |
| Problem and company potential | 20% | Sourced market numbers, payer, competitor slide, quotes from people at the event |
| Measurable model advantage | 20% | `/eval` table: no-model baseline (BM25), orchestrator + specialist, MatchLab specialist alone, Nemotron 3.5 Super VL, Nemotron Super, Nemotron Lightning, with and without retrieved 2021 examples (adaptability without training), gpt-oss-120b, Claude Sonnet / Opus and GPT-6.2 incl. GPT-6.2 healthcare (closed, comparison only); accuracy, cost per patient, latency p50/p95, confidence intervals, raw data download |
| Technical execution and Token Factory use | 20% | Token Factory roles: orchestrator agent with tool calls and document reading (Super VL), retrieval (embedding), criterion check, specialist fine-tuning, json_schema outputs, temperature 0, retries, fallback, cache, architecture diagram on `/models` |
| Demo clarity | 10% | Upload a document, see matched trials with evidence, ask one question; example buttons, live cost counter, backup screen recording |
| Responsible design | 5% | PII scrubber before every model call, "unclear" instead of guessing, decision support only, nothing stored, Zero Data Retention |

A criterion missing from the slides scores zero.
Every slide maps to one criterion.

## Models (Nebius Token Factory, OpenAI-compatible API)

- Base URL `https://api.tokenfactory.nebius.com/v1/`, key in env `NEBIUS_API_KEY`, never committed.
- NVIDIA side challenge: judged on the best overall usage of `nvidia/Nemotron-3.5-Super-VL` (usage, technical quality, appropriate use, innovation); no fine-tuning expected.
- Document reading, criterion check and Ask MatchLab agent: `nvidia/Nemotron-3.5-Super-VL` (images as base64 data URLs, not remote URLs).
- Pre-filter: `nvidia/Nemotron-3_5-Lightning`.
- Retrieval and few-shot example search: `Qwen/Qwen3-Embedding-8B`.
- Comparison only, never in the product: `openai/gpt-oss-120b` (open), Claude and GPT (closed, disclosed in the submission).
- Closed-model keys come from the event credits and live only in each person's keychain or `.env.local`, never in the repo or the deployed app.

## Data

- Test: TREC CT 2022, 300 pairs from 50 unseen patients (100 eligible, 100 excluded, 100 not relevant): `data/test/trec2022_300.jsonl`. Never train or tune on it.
- Adaptation: TREC CT 2021 physician-labelled cases, retrieved live as examples; 150 pairs for calibration.
- Trials: cached ClinicalTrials.gov records so the demo works offline from the API.
- Training set (roadmap): 3,540 TREC 2021 pairs and 3,935 trials in `MatchLab-Hack/nemotron-training`.

## Training: one specialist today, the rest is roadmap

Nemotron itself is not fine-tunable on Token Factory yet (organizers confirmed), so Nemotron stays unmodified as the orchestrator.
Today: one specialist (Qwen3-8B LoRA, trained on Token Factory, max 40 USD incl. Modal hosting, job started by 12:50, live by 13:45 or roadmap).
Slide: "Day 2: fine-tune Nemotron itself and a swarm of specialists on our physician-labelled data, served on a dedicated EU endpoint."
Pipeline and data are ready in `MatchLab-Hack/nemotron-training`.

## Team: one big task each

Everyone has access to the whole repo and may run as many agents as they like.
Stay inside your own folders; for anything in another owner's folder, message that owner.
Details per person: `TEAM-TASKS.md`.

| Owner | Big task | Folders |
|---|---|---|
| Youssef | Clinic view: batch screening of all 50 demo patients, German doctor's letter input, patient visualization | `app/batch/`, `app/de/`, `app/components/patient-dots/` |
| Ansor | Business proof and NVIDIA bounty: market and pricing with sources, competitors, quotes from the event, Super VL bounty write-up, backup demo video | `pitch/market.md`, `pitch/competitors.md`, `pitch/quotes.md`, `pitch/nemotron-bounty.md` |
| Firstmate crew | Engine, orchestrator + specialist subagent, Super VL document intake, Ask MatchLab agent chat with orbs, eval, Screen/Result/Eval/Models pages, landing page, demo video, animated slide deck, deploys | `engine/`, `eval/`, `data/`, other `app/` pages |
| Captain | Pitch, 5-minute script, rehearsal, submission, every public link | `pitch/` (rest) |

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

- One flow. No login, no EHR integration, no patient-facing version.
- Everything user-facing in English (only the German doctor's letter input may be German).
- Small commits on your own branch, merged to `main` only when the build is green.
- Never commit keys, never put real patient data anywhere.
- The production URL and the slide link stay stable; no preview URLs in slides or submission.
- If you are blocked for more than 15 minutes, say so immediately.

## Timeline

| Time | Milestone |
|---|---|
| 12:30 | Super VL document intake live |
| 12:45 | Criterion model decided by the 300-pair eval |
| 13:00 | All must-haves done, full eval numbers incl. Claude and GPT |
| 13:15 | Preview frames of video and slides to the captain |
| 13:30 | Landing page live |
| 13:45 | Specialist live behind the flag, agent chat live; backup video |
| 14:00 | Demo video final |
| 13:30 | Feature freeze, bug fixes only (landing page excepted until 13:30) |
| 14:15 | Code freeze, final deploy, backup recording |
| 14:30 | Animated slide deck final |
| 14:45 | Slides and submission texts final |
| 14:45-14:55 | Test every link in an incognito window, full 5-minute rehearsal |
| 15:00 | Submit |
