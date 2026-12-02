# One-liners and titles

Every number below comes from our own eval on TREC CT 2022 (300 physician-labelled patient–trial pairs, 50 patients; `public/eval/bench.json`, `public/eval/trec.json`), from the 50-patient production batch on deck slide 1 (measured 2026-12-02), or from a linked source. Ranked best first.

## One-sentence pitches

| Rank | Pitch | Why this rank |
|---|---|---|
| 1 | MatchLab screens a patient against clinical trials in seconds, on open NVIDIA Nemotron models, on par with Claude Opus 5.5 at ~30x lower cost. | Says what it does, for whom, and the one number judges remember. Parity: paired Δ +0.0007, p = 0.97 (`bench.json`); cost $0.00165 vs $0.049 per patient (`trec.json`). |
| 2 | By hand, checking 90 cancer patients against 3 trials took one centre 110 minutes; MatchLab does a patient in seconds and shows the sentence behind every checkmark. | Starts from the user's pain and ends on trust. Manual time from [Beck et al. 2020](https://doi.org/10.1200/CCI.19.00079): 110 min for 90 patients and 3 trials, about 1 hour per 50 patients. Never say "an hour per patient". |
| 3 | Recruitment is the most common reason trials get stopped early; MatchLab finds the eligible patients a site already has. | Problem first, no hype. 37% of early-discontinued RCTs stopped for poor recruitment ([Speich et al. 2022](https://journals.plos.org/plosmedicine/article?id=10.1371/journal.pmed.1003980)). |
| 4 | We matched physician labels as well as Claude Opus 5.5 with open weights a hospital can run itself. | Strongest for the NVIDIA and privacy story, weaker on the business side. |
| 5 | MatchLab screened 50 patients in 145 seconds for $0.25 in total. | Concrete and visual for the demo moment (production batch, deck slide 1). Needs context to land as a pitch. |
| 6 | Each checkmark points to the sentence in the patient's own record, and each gap becomes a question for the nurse instead of a guess. | Best responsible-design line. Use it on the trust slide. |
| 7 | Photograph a doctor's letter, get ranked trials with evidence: Nemotron 3.5 Super VL reads it as well as typed text (F1 .704 vs .706). | Shows the vision model doing real work, good for the bounty. 120 pairs (`bench.json` robustness). |
| 8 | Sponsors pay per qualified referral, the hospital uses it for free, and screening costs us a fraction of a cent per patient. | Business model in one breath. Model cost $0.00165 (demo configuration) to $0.0049 (live agent) per patient (`trec.json`); prices live in `pricing.md`. |
| 9 | Trial matching that a European hospital can actually deploy: open models, quoted evidence, a human makes the call. | Good closing line, no number. |
| 10 | Clinical trial pre-screening, measured on physician labels instead of demos. | Short and credible, a bit dry for the opening. |

## Titles

| Rank | Title | Why this rank |
|---|---|---|
| 1 | MatchLab: the right trial, with the evidence | Clear, promises proof, works on a slide and in the submission. |
| 2 | Every patient, every trial, in seconds | Strong rhythm, says speed and coverage. |
| 3 | Pre-screening at Opus level, on open models | Best for the NVIDIA bounty audience, too technical for the main pitch. |
| 4 | From doctor's letter to trial shortlist | Shows the flow. Less memorable. |
| 5 | The study nurse's second pair of eyes | Warm and human, undersells the business. |

Wording rules followed: "on par with" (never "better than"), "~30x cheaper", no "cascade", no fine-tuning claims, no "80% of trials" figure.
