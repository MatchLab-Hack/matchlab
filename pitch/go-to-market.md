# Go-to-market: where MatchLab starts in Germany

**Data pull:** ClinicalTrials.gov API v2, 2026-12-02 13:36 CET (12:36 UTC). Query: overall status = Recruiting, location = Germany ([API query](https://clinicaltrials.gov/api/v2/studies?query.locn=Germany&filter.overallStatus=RECRUITING&countTotal=true&pageSize=1&fields=NCTId), [same search on the website](https://clinicaltrials.gov/search?locStr=Germany&country=Germany&aggFilters=status:rec)).

- **2,871** recruiting studies list at least one site in Germany ([API query](https://clinicaltrials.gov/api/v2/studies?query.locn=Germany&filter.overallStatus=RECRUITING&countTotal=true&pageSize=1&fields=NCTId)).
- **2,574** of them have a German site whose own status is "Recruiting" (computed from the same pull).
- Lead sponsors split almost evenly: 1,415 industry, 1,418 academic/other, 31 networks, 7 government (computed from the same pull).

## Top 10 trial sites in Germany by recruiting studies

| # | Site | Recruiting studies with this site | Site itself recruiting | Why them |
|---|---|---|---|---|
| 1 | Charité – Universitätsmedizin Berlin | 515 | 414 | Most studies in Germany by a wide margin; Berlin CCC ([Deutsche Krebshilfe](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)); same city as us |
| 2 | Universitätsklinikum Hamburg-Eppendorf (UKE) | 322 | 261 | University Cancer Center Hamburg is a CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 3 | Universitätsklinikum Tübingen | 302 | 252 | CCC Tübingen-Stuttgart ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 4 | Universitätsklinikum Heidelberg (incl. NCT Heidelberg) | 301 | 248 | National Center for Tumor Diseases (NCT) Heidelberg, CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 5 | Universitätsklinikum Carl Gustav Carus Dresden | 278 | 224 | Dresden CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 6 | LMU Klinikum München | 263 | 202 | CCC München ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 7 | Universitätsklinikum Essen | 259 | 188 | WTZ Essen/Münster CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 8 | Universitätsklinikum Ulm | 236 | 190 | CCC Ulm ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 9 | Universitätsklinikum Frankfurt | 214 | 164 | Frankfurt/Marburg CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |
| 10 | Uniklinik Köln | 213 | 171 | CIO Aachen-Bonn-Köln-Düsseldorf CCC ([DKH](https://www.krebshilfe.de/helfen/rat-hilfe/onkologische-spitzenzentren/)) |

All ten are university hospitals inside a German Cancer Aid "Onkologisches Spitzenzentrum". Oncology trials have long, criterion-heavy eligibility lists, and that is the pre-screening MatchLab automates.

Just below the top 10: Mainz 200, TUM Klinikum rechts der Isar 194, MHH Hannover 189, Münster 189, Bonn 189. Counted as one institution, UKSH (Kiel + Lübeck campuses) would have 270 and LMU + TUM together 439. The busiest non-university hospital is Klinikum Chemnitz (36 under its main name).

**How the counts were made.** One row per (study, site), German sites only, distinct NCT IDs per site. Site names on ClinicalTrials.gov are free text (the Berlin university group alone merged 299 different name strings), so we grouped university-hospital names by city: German/English spellings, umlaut variants, departments and centres of the same hospital (for example NCT Heidelberg, Westdeutsches Tumorzentrum Essen, UKE heart centre). Munich is split into LMU and TUM. Private hospital chains in university cities (Asklepios, Helios, Vivantes) were kept out. 2,940 German site rows in 238 studies hide the institution behind placeholders like "Research Site" (AstraZeneca 1,612 rows, Novartis 799), so they count toward no site; real site totals are a little higher than shown. Name grouping is a regex pass, not a hand-checked list, so treat close ranks (Tübingen vs Heidelberg, Frankfurt vs Köln) as ties. All counts are approximate. An independent re-query of the API on 2026-12-02 gave Charité 519 (vs 515), UKE 324 (vs 322), Ulm 236 (same), and AstraZeneca 94, Novartis 55, Pfizer 29 as lead sponsor (same).

## Top 10 industry sponsors with recruiting studies in Germany

| # | Lead sponsor | Recruiting studies with a German site |
|---|---|---|
| 1 | AstraZeneca (incl. Alexion) | 102 |
| 2 | Novartis | 55 |
| 3 | Eli Lilly (incl. Morphic) | 49 |
| 4 | MSD (Merck Sharp & Dohme) | 49 |
| 5 | Bristol Myers Squibb (incl. Juno, Karuna) | 44 |
| 6 | Roche (incl. Genentech) | 39 |
| 7 | Boehringer Ingelheim | 35 |
| 8 | Sanofi | 34 |
| 9 | Johnson & Johnson (Janssen, incl. Janssen-Cilag) | 33 |
| 10 | Pfizer | 29 |

Source: same pull ([API query](https://clinicaltrials.gov/api/v2/studies?query.locn=Germany&filter.overallStatus=RECRUITING&countTotal=true&pageSize=1&fields=NCTId)); sponsor names merged by company where the parent is named in the record or is a known subsidiary (Alexion, Genentech). Next: AbbVie 24, Novo Nordisk 23, Takeda 23, GSK 21, Amgen 20.

**CROs.** ClinicalTrials.gov names the lead sponsor, almost never the CRO running the trial, so the big CROs cannot be ranked from this data. Two German research organisations do appear as lead sponsors: iOMEDICO (14 studies, oncology) and the Institut für Klinische Krebsforschung IKF at Krankenhaus Nordwest, Frankfurt (14).

**AstraZeneca is the natural first sponsor.** It has twice as many recruiting German studies as anyone else, and 70 of its 94 studies filed under the "AstraZeneca" name list a Berlin site (same pull). It hides site names behind "Research Site", so we cannot say from public data which of those run at Charité.

## Pilot: 1 site, 1 sponsor, 3 months

Proposed pair: **Charité oncology + one AstraZeneca oncology trial recruiting at a Berlin site.** Charité has the most recruiting studies in Germany and is in our city; AstraZeneca has the most sponsored studies here. Fallbacks: UKE Hamburg or NCT Heidelberg as site, Novartis or MSD as sponsor.

The pilot runs under the hospital's own data-protection approval, on its pseudonymised records. Names and identifiers are scrubbed from text before it goes to the screening models; the models are open-weight and EU-hostable. MatchLab only suggests. The study coordinator decides on every patient. (See `regulation.md` for the device and GDPR questions to settle before step 2.)

**Step 1. Month 1: shadow mode.** Coordinators pre-screen exactly as today and log minutes per patient (the baseline). MatchLab screens the same patients in parallel; nobody sees its output during screening. At month end we compare MatchLab's met / not met / unclear per criterion against the coordinator's decision.

**Step 2. Month 2: assisted pre-screening.** Coordinators open MatchLab's shortlist first: per-criterion verdicts, quoted evidence from the note, and a follow-up question for every "unclear". They confirm or reject each flag. We log time per patient and every disagreement.

**Step 3. Month 3: readout with the sponsor.** Same measurements, plus referrals into the trial. A shared report to site and sponsor, with one decision at the end: extend to more trials at Charité, or add a second site.

### Success metrics

| Metric | How measured | Target |
|---|---|---|
| Coordinator minutes of pre-screening per patient | Timed log, month 1 baseline vs months 2–3 | **Target:** −50% |
| Share of MatchLab "eligible" flags the coordinator confirms | Coordinator confirm/reject on every flag | **Target:** ≥70% |
| Eligible patients MatchLab marked "not eligible" (misses) | Coordinator-eligible patients from shadow mode | **Target:** ≤5% |
| Referrals to the pilot trial per month | Site screening log, months 2–3 vs month 1 | **Target:** +25% |
| Model cost per patient screened | Token Factory bill / patients screened | **Target:** under $0.01 |

Context for the targets:
- Manual eligibility screening cost $129–$336 **per enrolled patient** in a US cancer centre, with more than $90,000 a year in screening cost ([Penberthy et al., J Oncol Pract 2012](https://europepmc.org/article/PMC/PMC3500483)).
- MatchLab's model cost is **per patient screened**: $0.00165 in the demo configuration and $0.0049 for the live agent on the TREC 2022 benchmark (`public/eval/trec.json`). The two units differ; the pilot measures both at one site.
- With the demo verdict model (Super 120B, thinking off), quotes shown as evidence were verbatim from the note in 87% of cases (903 of 1,033, `public/eval/bench.json`, faithfulness). The pilot checks whether coordinators trust that evidence enough to save time.
- The ≤5% miss target matters more than the confirm rate: an "unclear" goes to a human and counts as caught, while a wrong "not eligible" loses a patient.
