# MatchLab - team tasks (Accel AI Innovate Berlin, 2026-12-02)

Read `VISION.md` first.
Repo: https://github.com/MatchLab-Hack/matchlab (accept the org invite).
Live app: https://matchlab-app.pages.dev
Code freeze 14:15, submission 15:00.
Use as many agents as you like, but only inside your own folders; for anything else, message the owner.
Work on your own branch, open a PR to `main`, never force-push.
Put your own Nebius key in `.env.local` (`NEBIUS_API_KEY=...`), never commit it.

**Update 12:15: no training today.** The organizers confirmed model modification is not supported on Token Factory yet, and the NVIDIA side challenge judges the best usage of **Nemotron 3.5 Super VL**.
Stop all training work now (T1-T5, LoRA jobs, data plans); it is roadmap only, and `MatchLab-Hack/nemotron-training` keeps it for later.
The live product runs on Nemotron 3.5 Super VL and Nemotron Super via Nebius Token Factory.

## Youssef - Clinic view (product, 25% of the score)

Goal: show that MatchLab is a real tool for a hospital trial site, not a single lookup.

1. **Batch screening page** (`app/batch/`, the crew's draft is your starting point): screen all 50 demo patients against the cached trials with the existing `matchPatient` engine; live progress, a shortlist table (patient, best trial, verdict, open questions), total cost and time at the end.
2. **German doctor's letter input** (`app/de/`): upload a photo of a German Arztbrief; use the crew's Super VL document intake (`engine/`, ready 12:30) to read it into the English patient summary, then the normal flow runs; show the letter and the summary side by side. Do not build a second document reader.
3. **Patient visualization in the reference "dots" style** (`app/components/patient-dots/`): the captain sends the reference screenshot; build it exactly like the reference.
4. **Done when:** all three work on the production URL in an incognito window at 1920x1080, with no console errors.

Do not touch `engine/` or the existing Screen page; use the `MatchResult` contract from `VISION.md`.

## Ansor - Business proof and Nemotron bounty (company potential 20% + bounty)

Goal: make "someone would pay for this" undeniable, with sources.

1. **Market and pricing** (`pitch/market.md`): cost of patient recruitment per enrolled patient, share of trials missing enrollment, size of the recruitment market, our price per qualified referral; every number with a source link.
2. **Competitor slide** (`pitch/competitors.md`): Deep 6 AI (Tempus), Triomics, Phases (YC), Inato, myTomorrows, TrialGPT (NIH); one line each and why MatchLab is different (European, privacy-safe, open Nemotron models, cost per patient).
3. **Voices from the event:** ask 3+ mentors, judges or people with clinical or pharma background "would a trial site or sponsor pay for this?"; write their quotes (name and role only with their OK) into `pitch/quotes.md`.
4. **NVIDIA Nemotron bounty write-up** (`pitch/nemotron-bounty.md`, start from `pitch/bounty-draft.md`): how Nemotron 3.5 Super VL powers MatchLab (reads patient documents from photos and scans, checks every criterion with quoted evidence, runs the Ask MatchLab agent), why that is the right use of the model, how we maximise it, with the numbers from `/eval`.
5. **Backup demo video** at 13:45: screen recording of the full flow on the production URL, 90 seconds, saved in `pitch/`.
6. **Done when:** all files are merged to `main` by 14:15 and the captain has the numbers for the pitch.

## Captain - pitch and submission

Owns `pitch/`, the 5-minute script, rehearsal, the final submission and the decision on every link that goes public.

## Firstmate crew

Owns `engine/` (incl. the Super VL document intake), `eval/`, `data/`, the Screen, Result, Eval and Models pages, Ask MatchLab, the landing page, deploys and the slide deck build.
