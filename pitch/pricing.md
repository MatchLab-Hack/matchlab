# Pricing and unit economics

**Price: $40 per qualified referral.** A qualified referral is a patient MatchLab flags as eligible and the site's study coordinator confirms. The sponsor pays; screening itself is free to the site. Everything marked **Assumption** is ours, not measured.

## What sponsors pay today (anchors, from [market.md](market.md))

| Anchor | Unit | Source |
|---|---|---|
| $72 online, $199 offline | per enrollee | [Brøgger-Mikkelsen et al., JMIR 2020](https://www.jmir.org/2020/11/e22179/) |
| $409 median (range $41 to $6,990) | per recruited patient | [Speich et al., J Clin Epidemiol 2018](https://edoc.unibas.ch/74331) |
| $129.15 to $336.48 screening staff cost | per enrolled patient, carried by the site | [Penberthy et al., J Oncol Pract 2012](https://europepmc.org/article/PMC/PMC3500483) |
| No public per-referral price list | vendors quote per lead, screened or randomised | [IntuitionLabs 2026](https://intuitionlabs.ai/articles/clinical-trial-patient-recruitment-vendors-compared) |

## Unit economics

| Line | Value | Basis |
|---|---|---|
| Price per qualified referral | **$40** | Our choice |
| Referrals per enrolled patient | 3 | **Assumption**, from 34% screen failure ([Lees et al., BMJ Medicine 2024](https://pmc.ncbi.nlm.nih.gov/articles/PMC11085787)) plus patients who decline ([Unger et al., JNCI 2019](https://pubmed.ncbi.nlm.nih.gov/30856272/)) |
| Sponsor's effective price per enrolled patient | 3 × $40 = **$120** | arithmetic. Below the $199 offline cost and the $409 median; above the $72 online figure |
| Model cost per screened patient, demo configuration | **$0.00165** | `public/eval/trec.json` (configs[1], 50 patients, 300 pairs, about 6 trials per patient) |
| Model cost per screened patient, live agent | **$0.0049** | `public/eval/trec.json` (system-full) |
| Share of screened patients who become qualified referrals | 5% | **Assumption** (conservative; Unger 2019 finds 8.1% of cancer patients enrolled and 14.8% offered but not enrolled) |
| Model cost per qualified referral | $0.0049 / 0.05 = **$0.098** live agent; $0.033 demo configuration | arithmetic |
| Gross margin on inference | ($40 − $0.098) / $40 = **99.8%** | arithmetic, inference cost only |
| Even at a 1% referral rate | $0.49 model cost per referral, margin 98.8% | arithmetic |

**Assumption:** inference is so cheap that tokens barely move the margin. Real cost of goods will be sales, site onboarding, integration with hospital systems and support. Those set the true gross margin, and we have not measured them yet.

## Against nurse time

| Line | Value | Basis |
|---|---|---|
| Study nurse gross salary, Germany | €4,424 per month median (quartiles €3,962 to €4,940), 40 h week | [gehalt.de](https://www.gehalt.de/beruf/study-nurse) |
| Hourly cost | €4,424 / 173 h ≈ **€25.60 gross**; ≈ **€30.70** with ~20% employer costs | our arithmetic from the monthly figure; the 20% employer add-on is an **assumption** |
| Manual pre-screen time | 110 min for 90 patients against 3 trials, about 1.2 min per patient | [Beck et al., JCO Clin Cancer Inform 2020](https://doi.org/10.1200/CCI.19.00079) |
| Nurse cost per manually pre-screened patient | 110 / 90 ≈ 1.22 min × €30.70/h ≈ **€0.63** | arithmetic |
| MatchLab model cost per screened patient | **$0.0049** (live agent) | `public/eval/trec.json` |
| 50 patients | nurse ≈ 1 h ≈ €31; MatchLab 50 × $0.0049 ≈ $0.25 | arithmetic |

Beck measured fast chart review at a single community centre. Penberthy's site-borne cost of $129 to $336 per enrolled patient is the fuller picture, but it is per patient **enrolled**, while our cost is per patient **screened**. The two numbers are not directly comparable.

## Alternative: per-site SaaS

Flat **€500 per site per month**, unlimited screening, for sites that want to pre-screen their own patients without a sponsor contract (**assumption**, price not tested with customers).
