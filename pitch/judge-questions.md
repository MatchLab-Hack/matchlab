# Judge questions: 15 hard ones, 2-sentence answers

Repo numbers come from `public/eval/bench.json`, `public/eval/trec.json` and `eval/ensemble/results-2022.json`. Legal points come from eur-lex, health.ec.europa.eu and the Digital Omnibus summary. Every web link was opened and its numbers checked on 2 Dec 2026; the US region names in answer 8 come from our Token Factory console.

## Accuracy and safety

**1. How accurate is it, and how did you measure it?**
On TREC Clinical Trials 2022 (300 patient-trial pairs labelled by physicians, 50 patients, synthetic notes), the demo configuration scores macro-F1 .729 (95% CI .675–.787), on par with Claude Opus 5.5 at .728 (paired difference +0.0007, p = 0.97) ([trec.json](../public/eval/trec.json), [bench.json](../public/eval/bench.json)). We calibrated once on the 2021 set with no training, froze the rule, then scored 2022 a single time with patient-cluster bootstrap CIs, and our Nemotron voting ensemble reaches .746 (.694–.800) ([results-2022.json](../eval/ensemble/results-2022.json)).

**2. What happens when it's wrong?**
MatchLab only pre-screens: the study nurse and the investigator make every eligibility decision, and each criterion shows the sentence from the note it relied on so a wrong call is visible in seconds. When the note doesn't settle a criterion, the agent says "unclear" and writes the follow-up question for the nurse instead of guessing ([VISION.md](../VISION.md)).

**3. Does it hallucinate?**
Of 1,033 evidence quotes the demo model gave across all 300 pairs, 903 (87%) appear verbatim in the patient note, and the UI shows the quote next to each verdict so the reader can check it ([bench.json](../public/eval/bench.json), `faithfulness`). The other 13% are paraphrased or not found, which is why a human confirms every match and why we publish the number.

**4. Who is liable if a patient is wrongly excluded or included?**
The investigator stays responsible for enrolment, as today. MatchLab produces a ranked shortlist with evidence, never an enrolment decision, and we built the workflow around the AI Act's human-oversight rule for high-risk systems (Art. 14) ([AI Act, Reg. (EU) 2024/1689](https://eur-lex.europa.eu/eli/reg/2024/1689/oj); [MDCG 2025-6](https://health.ec.europa.eu/document/download/b78a17d7-e3cd-4943-851d-e02a2f22bbb4_en?filename=mdcg_2025-6_en.pdf)). Contract terms and product liability insurance are still open; we would settle them with the first pilot site.

## Regulation and data

**5. Is it a medical device under MDR?**
Our intended purpose is research pre-screening for the trial team with the investigator deciding, which gives a fair argument that it falls outside the MDR. The guidance doesn't settle it, though: MDCG 2019-11 only names software "intended only for epidemiological studies or registers" as not for individual patients, and it never mentions trial matching ([MDCG 2019-11 rev.1](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en)). Framed as recommending treatment to a patient, it would likely be class IIa under MDR Rule 11, so a regulatory expert has to confirm the classification before any clinical deployment.

**6. What's the EU AI Act class?**
If MatchLab is a class IIa+ medical device it is high-risk AI under Art. 6(1) and Annex I; if it stays a research tool outside the MDR, Art. 6(1) does not apply, and we still plan as if it were high-risk ([AI Act](https://eur-lex.europa.eu/eli/reg/2024/1689/oj)). The Digital Omnibus on AI, in force since 27 July 2026, moved the high-risk dates for Annex III systems to 2 December 2027 and for products under Annex I legislation, which lists the MDR, to 2 August 2028; we already build in human oversight, evidence logging and measured accuracy ([Lewis Silkin summary](https://www.lewissilkin.com/insights/2026/07/27/the-digital-omnibus-on-ai-enters-into-force-today)).

**7. GDPR: you're processing health data.**
Health data is a special category under GDPR Art. 9, so a hospital deployment needs an Art. 9(2) basis (consent, or (h)/(j) with Art. 89 safeguards for research) and an Art. 28 processor agreement with the inference provider ([GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj); [Art. 9 text](https://gdpr-info.eu/art-9-gdpr/)). Names and identifiers are scrubbed from text before it goes to the screening models, but scrubbed text is still personal data under [Recital 26](https://gdpr-info.eu/recitals/no-26/), so we treat it as such ([engine/pii.ts](../engine/pii.ts)).

**8. Where is the data processed?**
The demo calls Nebius Token Factory public endpoints. Nebius says their processing location "is decided dynamically" and can change without notice, and the models we use show US regions today (Super VL us-north1, Super 120B us-central1, from our Token Factory console, not a public page), so we don't claim EU hosting ([Nebius legal quick guide, 5.1](https://docs.tokenfactory.nebius.com/legal/legal-quick-guide)). The product is EU-hostable: Nebius dedicated endpoints process data only in the region you select, and because Nemotron is open-weight a hospital can run the same models on its own servers ([same guide, 5.2](https://docs.tokenfactory.nebius.com/legal/legal-quick-guide)).

**9. What do you store, and does the provider train on it?**
Our server has no database: the screening a user has open is kept in the browser tab's `sessionStorage` and is gone when the tab closes, and the API routes don't write notes to disk or logs (checked in `app/` and `engine/`; the only file write is an offline script on synthetic TREC data, `app/sponsor/precompute.ts`, and the only log is an opt-in debug flag in `engine/ask.ts`). Nebius says customer content "is not used to train any models", but by default it keeps inputs and outputs in Finland for speculative decoding, for a period it doesn't state, unless Zero Data Retention is on, so a pilot would run with ZDR enabled ([Nebius legal quick guide, 4.1–4.2, 5.1](https://docs.tokenfactory.nebius.com/legal/legal-quick-guide)).

## Product and models

**10. Why open models?**
A hospital that won't send patient text to a closed US API can run the same open Nemotron models on an EU dedicated endpoint or on its own servers, and an auditor can inspect exactly which weights ran. They are also cheap: the demo configuration costs $0.00165 per patient, about 30x less than Claude Opus 5.5 at $0.049 for the same accuracy ([trec.json](../public/eval/trec.json), [bench.json](../public/eval/bench.json)).

**11. Why not just use GPT or Claude?**
We benchmarked both on the same 300 physician-labelled pairs: Claude Opus 5.5 ties our demo configuration (.728 vs .729) at ~30x the cost, and GPT-6.2 Sol scores .622, significantly below ours (difference +0.107, CI 0.05–0.17) ([bench.json](../public/eval/bench.json)). Neither has open weights, so neither can run on a hospital's own servers, and a raw model doesn't give the nurse a workflow with per-criterion evidence, "unclear" flags and follow-up questions.

## Business

**12. Who pays, and how much?**
Sponsors and CROs pay per qualified referral (a patient MatchLab flagged eligible and the site coordinator confirmed), and the site uses it for free; recruitment today costs a median $409 per recruited patient (range $41–$6,990) in a review of published trial costs ([Speich et al. 2018](https://edoc.unibas.ch/74331)) and manual eligibility screening $129–$336 per enrolled patient ([Penberthy et al. 2012](https://europepmc.org/article/PMC/PMC3500483)). Our model cost is $0.00165 per patient screened in the demo configuration and $0.0049 for the live agent (those two figures are per patient enrolled, ours per patient screened), so we set the referral price by value, with the full unit economics in [pricing.md](pricing.md) ([trec.json](../public/eval/trec.json)).

**13. TrialGPT is free from the NIH. Why you?**
TrialGPT is a research tool from NIH/NLM built on GPT-4, a closed API, and its authors report 87.3% criterion-level accuracy and 42.6% less screening time in a small user study ([NLM news](https://www.nlm.nih.gov/news/AI_algorithm_volunteers_clinical_trials.html); [Jin et al., Nat Commun 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11574183); [arXiv abstract](https://arxiv.org/abs/2307.15051v5)). We run on open weights deployable in a hospital or EU region, give quoted evidence per criterion with "unclear" plus a question for the nurse, measured on physician labels on par with Claude Opus 5.5 at ~30x lower cost, and ship a workflow for sites and sponsors rather than a research demo. The closest project is TrialMatchAI (open-source, locally deployable, fine-tuned open models, Nat Commun, 25 Mar 2026), so we don't claim to be the first open matcher; what we add is the head-to-head benchmark against frontier models, reading document photos, and a live agent that works with the nurse ([TrialMatchAI, arXiv](https://arxiv.org/abs/2505.08508); [Nature Index entry](https://www.nature.com/nature-index/article/10.1038/s41467-026-70509-w)).

**14. Go-to-market and first customer?**
First customer is one German university hospital trial unit paired with one sponsor for a 3-month pilot, success measured as confirmed referrals and nurse time saved per patient ([go-to-market.md](go-to-market.md)). Germany is the right start because sponsors want more patients there: its share of global trial recruitment was 3.0% in 2024 against a 5% target ([vfa PROUD 2025](https://www.vfa.de/download/proud-und-proud-erhebung-2025.pdf)), and we have no signed customer yet.

**15. What's your moat, and what's next?**
The model is open, so the moat is the evaluation harness and the workflow data: every nurse confirmation or correction becomes a labelled criterion-level example for that site's trials, and a new entrant starts without that data. Next is the pilot with EU-region dedicated endpoints and Zero Data Retention, German doctor's letters as input (document photos already score .704 vs .706 from typed text on 120 pairs), and a regulatory review of the intended purpose ([bench.json](../public/eval/bench.json), `robustness`).
