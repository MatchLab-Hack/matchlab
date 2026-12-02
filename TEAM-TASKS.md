# MatchLab - team tasks (Accel AI Innovate Berlin, 2026-12-02)

Read `VISION.md` first.
Repo: https://github.com/MatchLab-Hack/matchlab (accept the org invite).
Live app: https://matchlab-app.pages.dev
Code freeze 14:15, submission 15:00.
Use as many agents as you like, but only inside your own folders; for anything else, message the owner.
Work on your own branch, open a PR to `main`, never force-push.
Put your own Nebius key in `.env.local` (`NEBIUS_API_KEY=...`), never commit it.

**Update 12:40:** the NVIDIA side challenge judges the best usage of **Nemotron 3.5 Super VL**, and Nemotron itself cannot be fine-tuned on Token Factory yet.
New architecture (see `VISION.md`): Nemotron 3.5 Super VL is the **orchestrator agent**; it sends one fine-tuned **specialist subagent** (Qwen3-8B, trained by the crew) per trial in parallel, shown as **orbs** in a three-pane **agent chat**.
Two specialists with different jobs: the **triage specialist** (Qwen3-8B, crew) sorts every candidate trial fast into relevant / not relevant; the **eligibility judge** (Qwen3-32B, Ansor's agent) decides eligible vs excluded on the relevant ones. Nemotron orchestrates both and does the criterion-by-criterion check. Each joins the product only if the shared test set says it helps. No other training runs.

## Youssef - Clinic view (product, 25% of the score)

Goal: show that MatchLab is a real tool for a hospital trial site, not a single lookup.

1. **Batch screening page** (`app/batch/`, the crew's draft is your starting point): screen all 50 demo patients against the cached trials with the existing `matchPatient` engine; live progress, a shortlist table (patient, best trial, verdict, open questions), total cost and time at the end.
2. **German doctor's letter input** (`app/de/`): upload a photo of a German Arztbrief; use the crew's Super VL document intake (`engine/`, ready 12:30) to read it into the English patient summary, then the normal flow runs; show the letter and the summary side by side. Do not build a second document reader.
3. **Patient visualization in the reference "dots" style** (`app/components/patient-dots/`): the captain sends the reference screenshot; build it exactly like the reference.
4. **Done when:** all three work on the production URL in an incognito window at 1920x1080, with no console errors.

Do not touch `engine/` or the existing Screen page; use the `MatchResult` contract from `VISION.md`.

**Run this (paste into your coding agent, e.g. Claude Code, inside a fresh clone of the repo):**

```text
You work on MatchLab (https://github.com/MatchLab-Hack/matchlab) for the Accel AI Innovate Berlin hackathon.
First read AGENTS.md, VISION.md and TEAM-TASKS.md completely; follow every rule there.
You are Youssef's agent. Your scope is only app/batch/, app/de/ and app/components/patient-dots/.
Do not touch engine/, eval/, data/, the Screen page or the agent chat; use the MatchResult contract from VISION.md.
Work like a lead engineer with a team: spawn parallel subagents (one per task below, plus one QA subagent) and coordinate them; each subagent gets the rules above and its own folder; you review and integrate their work.
Use the apple-design and impeccable design skills if available; the look must match the existing app.
Tasks:
1. app/batch/: start from the existing draft; screen all 50 demo patients with matchPatient, live progress, a shortlist table (patient, best trial, verdict, open questions), total cost and time at the end.
2. app/de/: upload a photo of a German Arztbrief, call the crew's Super VL document intake in engine/ (do not write a second reader), show the letter and the English summary side by side, then run the normal flow.
3. app/components/patient-dots/: the patient visualization in the reference "dots" style the captain shares; one dot per criterion, colored met / violated / unclear, animated in calmly.
4. QA subagent: test every page at 1920x1080 and on a phone width, with worst-case data (long names, empty results, 50 patients, slow network); fix every broken layout, console error and flicker; attach before/after screenshots to the PR.
Everything user-facing is English except the German letter itself. Use synthetic data only, never real patients.
Put NEBIUS_API_KEY in .env.local only; never commit keys; run gitleaks before every push.
Work on branch youssef/clinic-view, small commits, open a PR to main, never force-push, never merge yourself.
Done when all three work on the production URL in an incognito window at 1920x1080 with no console errors, by 13:45 (code freeze 14:15).
If blocked for more than 15 minutes, stop and tell Youssef what blocks you.
```

**Phase 2 (paste as a second prompt; run in parallel with phase 1, spawn a new subagent team for it):**

```text
Same project, same rules as before (AGENTS.md, VISION.md, TEAM-TASKS.md). You are Youssef's agent, phase 2.
Spawn parallel subagents, one per task, plus a QA subagent; coordinate and integrate.
1. Sponsor view (app/sponsor/): the other side of the market - pick a trial (NCT id) and see which of the 50 demo patients match, ranked, with verdict, open questions and cost; this is what sponsors and CROs pay for. Reuse matchPatient results; no engine changes.
2. Synthetic document pack (data/demo-docs/, your own folder): 20 realistic but fully invented patient documents as images (10 German Arztbriefe, 5 lab reports, 5 medication lists), each with a matching ground-truth summary JSON; no real names, dates shifted, clearly fake identifiers. The crew uses them for the demo and the document-reading benchmark.
3. Mobile and accessibility pass on your pages: phone width, keyboard navigation, screen-reader labels, contrast; fix what fails.
Branch youssef/phase-2, PR to main, never merge yourself. Done by 14:00.
```

## Ansor - Business proof and Nemotron bounty (company potential 20% + bounty)

Goal: make "someone would pay for this" undeniable, with sources.

1. **Market and pricing** (`pitch/market.md`): cost of patient recruitment per enrolled patient, share of trials missing enrollment, size of the recruitment market, our price per qualified referral; every number with a source link.
2. **Competitor slide** (`pitch/competitors.md`): Deep 6 AI (Tempus), Triomics, Phases (YC), Inato, myTomorrows, TrialGPT (NIH); one line each and why MatchLab is different (European, privacy-safe, open Nemotron models, cost per patient).
3. **Voices from the event:** ask 3+ mentors, judges or people with clinical or pharma background "would a trial site or sponsor pay for this?"; write their quotes (name and role only with their OK) into `pitch/quotes.md`.
4. **NVIDIA Nemotron bounty write-up** (`pitch/nemotron-bounty.md`, start from `pitch/bounty-draft.md`): how Nemotron 3.5 Super VL powers MatchLab as the orchestrator agent (reads patient documents from photos and scans, plans, calls tools, sends specialist subagents out in parallel, checks every criterion with quoted evidence, talks to the nurse in the agent chat), why that is the right use of the model, how we maximise it, with the numbers from `/eval`.
5. **Backup screen recording** at 13:45: plain recording of the full flow on the production URL, 90 seconds, saved in `pitch/` (the crew makes the polished motion-graphics video separately).
6. **Done when:** all files are merged to `main` by 14:15 and the captain has the numbers for the pitch.

**Run this (paste into your coding or research agent, inside a fresh clone of the repo):**

```text
You work on MatchLab (https://github.com/MatchLab-Hack/matchlab) for the Accel AI Innovate Berlin hackathon.
First read AGENTS.md, VISION.md and TEAM-TASKS.md completely; follow every rule there.
You are Ansor's agent. Your scope is only pitch/market.md, pitch/competitors.md, pitch/quotes.md and pitch/nemotron-bounty.md.
Do not touch app/, engine/, eval/, data/, pitch/video/ or pitch/deck/.
Work like a research lead: spawn parallel subagents (market, competitors, bounty write-up, fact-checker) and coordinate them; the fact-checker opens every source link and rejects any number it cannot confirm.
Tasks:
1. pitch/market.md: cost of patient recruitment per enrolled patient, share of trials missing enrollment targets, size of the trial recruitment market, our price per qualified referral (paid by sponsors and CROs); every number with a source link, no unsourced numbers.
2. pitch/competitors.md: Deep 6 AI (Tempus), Triomics, Phases (YC), Inato, myTomorrows, TrialGPT (NIH); one line each on what they do and why MatchLab is different (European, privacy-safe, open NVIDIA Nemotron models, orchestrator with fine-tuned specialists, cost per patient).
3. pitch/nemotron-bounty.md: start from pitch/bounty-draft.md; explain how Nemotron 3.5 Super VL powers MatchLab as the orchestrator agent (reads document photos, plans, calls tools, sends specialist subagents in parallel, checks every criterion with quoted evidence, talks to the nurse in the agent chat), why this is the right use of the model, and the numbers from /eval on https://matchlab-app.pages.dev.
4. pitch/quotes.md: a template with 3+ slots (quote, name, role, OK to name yes/no); Ansor fills it with real people at the event - never invent quotes.
5. pitch/judge-questions.md: the 15 hardest questions judges will ask (accuracy, liability, regulation such as EU AI Act and MDR, data privacy, why open models, business model, competition) with a sourced 2-sentence answer each.
6. pitch/pricing.md: a simple unit-economics table (price per qualified referral, our model cost per patient from /eval, gross margin) with sources.
7. Training subagent (in MatchLab-Hack/nemotron-training, Ansor's own Nebius key and credits): train the **eligibility judge** specialist: Qwen3-32B LoRA on Token Factory, only on the physician-labelled TREC CT 2021 pairs that are relevant (eligible vs excluded, two classes; drop not_relevant), using the crew's data format in data/specialist/README.md; label-only target, 1 epoch, never any TREC CT 2022 data. Post the cost estimate to Ansor before starting; budget max 40 USD; job started by 13:00, otherwise skip it. When it finishes, download the weights and hand the path and the job id to the crew (message in the PR); the crew serves it on Modal and scores it on the shared 300-pair test set. It joins the product as a second subagent if it beats Nemotron alone on eligible-vs-excluded F1 on the relevant test pairs.
English only, short and concrete, no marketing filler.
Work on branch ansor/business-proof, open a PR to main, never force-push, never merge yourself, never commit keys.
Done by 14:00. If blocked for more than 15 minutes, stop and tell Ansor.
```

**Phase 2 (paste as a second prompt; run in parallel, spawn a new subagent team for it):**

```text
Same project, same rules as before (AGENTS.md, VISION.md, TEAM-TASKS.md). You are Ansor's agent, phase 2.
Spawn parallel subagents (go-to-market, regulation, trust, fact-checker); the fact-checker opens every source link.
1. pitch/go-to-market.md: 10 named German and EU university hospitals or trial sites that run many recruiting trials (public sources, e.g. ClinicalTrials.gov site counts), 10 sponsors or CROs with the most recruiting trials in Germany, and a 3-step pilot plan; public information only, no personal contact data.
2. pitch/regulation.md: one page on EU AI Act risk class, MDR (is decision support a medical device?), GDPR and pseudonymization, with sources and how MatchLab stays compliant (decision support only, human in the loop, open models on EU servers).
3. pitch/trust.md: the responsible-design story in 6 bullets (PII scrubber, "unclear" instead of guessing, quoted evidence, no data stored, open weights, human decides) for the slide and the submission.
4. pitch/one-liners.md: 10 candidate one-sentence pitches and 5 candidate titles, ranked, for the captain to pick.
Branch ansor/phase-2, PR to main, never merge yourself. Done by 14:00.
```

Ansor himself (not the agent): collect the quotes at the event and record the 90-second backup screen recording at 13:45.

## Captain - pitch and submission

Owns `pitch/`, the 5-minute script, rehearsal, the final submission and the decision on every link that goes public.

## Firstmate crew

Owns `engine/` (orchestrator, specialist subagent, Super VL document intake), `eval/`, `data/`, the Screen, Result, Eval and Models pages, the Ask MatchLab agent chat with orbs, the landing page, the motion-graphics demo video (`pitch/video/`), the animated slide deck (`pitch/deck/`) and deploys.
