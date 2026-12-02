# Submission draft - Accel AI Innovate Berlin, health track

Team: three people: Batu, Youssef, Ansor Juraev, each owning one big task (product, proof/eval, engine + pitch) and one training run (T1/T2/T3).
Product name: **MatchLab**. App: https://matchlab-app.pages.dev. Private repo: GitHub org MatchLab-Hack.
Every [TODO] needs a real number or link before 14:45 CET. Do not submit any claim we have not measured.

## (1) Live link

https://matchlab-app.pages.dev [TODO: verify live]
- Eval table: https://matchlab-app.pages.dev/eval
- Models: https://matchlab-app.pages.dev/models
- [TODO: test in incognito on the stage computer's browser; Vercel deployment protection must be off]

## (2) Problem, user, pain, willingness to pay, company potential

**User.** The trial coordinator (research nurse) at a hospital trial site, and the sponsor or CRO that needs patients for a trial.

**Pain.** Thousands of trials are recruiting on ClinicalTrials.gov, each with long free-text eligibility criteria. Coordinators match patients by hand against messy, unstructured patient records. Good matches get missed, and trials enroll slowly.

Sourced numbers (accessed 2026-12-02):
- About 80% of trials fail to meet their initial enrollment target and timeline (JMIR systematic review, 2020: https://pmc.ncbi.nlm.nih.gov/articles/PMC7673977; repeated by https://www.2020onsite.com/eyes-on-research/3-common-barriers-to-patient-recruitment-in-clinical-trials, a vendor, so secondary).
- One day of delay is worth about $500,000 in lost prescription sales, and a Phase II/III trial costs about $40,000 per day to run (Smith, DiMasi, Getz, Tufts CSDD, 2024: https://pubmed.ncbi.nlm.nih.gov/38773058; Tufts white paper Aug 2024: https://csdd.tufts.edu).
- Patient recruitment services market: about $5.8B in 2024 per two analyst reports (https://exactitudeconsultancy.com/id/reports/73139/clinical-trial-patient-recruitment-services-market, https://www.skyquestt.com/report/clinical-trial-patient-recruitment-services-market), but another gives $1.45B (https://dataintelo.com/report/clinical-trial-patient-recruitment-services-market). Treat as a rough $1.5-5.8B range.

**Product.** MatchLab takes a pseudonymized patient summary and returns matching ClinicalTrials.gov trials, with criterion-by-criterion verdicts (met / violated / unclear), reasoning, and exclusion red flags. It is decision support for a human coordinator, not a diagnosis.

**Willingness to pay.** Hospitals have little budget (lesson from OASYS), so the hospital uses MatchLab free. Sponsors and CROs pay per qualified referral. [TODO: price per qualified referral, definition of "qualified", and any conversation with a real sponsor, CRO or site]

**Company potential.** The category has proven demand: Deep 6 AI (about $78M raised, acquired by Tempus in 2025), Triomics ($15M, own on-prem LLM in US cancer centers, closest competitor), Phases (YC), Inato, Trially, myTomorrows, OASYS NOW (NL), Monsana (BE). Our wedge is a European, GDPR/EHDS-minded variant on open models that can run on EU infrastructure or on-prem. This matches YC's Winter 2027 requests "AI for the Air-Gapped Economy" and "Own Your Intelligence" (https://www.ycombinator.com/rfs). [TODO: verify funding figures with sources]

## (3) Models on Token Factory and their roles

| Model | Role | Open weights |
|---|---|---|
| nvidia/nemotron-3-super-120b-a12b | Criterion check (met / violated / unclear with quoted evidence and follow-up question) and agent planning | yes |
| nvidia/Nemotron-3_5-Lightning | Pre-filter: drops clearly irrelevant trials cheaply | yes |
| Qwen/Qwen3-Embedding-8B | Retrieval: ranks cached ClinicalTrials.gov trials against the patient note | yes |
| openai/gpt-oss-120b | Comparison only (eval baseline) | yes |
| Claude | Comparison only (eval baseline), closed, disclosed | no |

All served through Nebius Token Factory (json_schema outputs, temperature 0).
Closed models: Claude only, in the eval, never in the product path. [TODO: confirm no other closed model is used anywhere, e.g. for demo data or grading]
Nemotron is not fine-tuned (it is not in Token Factory's LoRA list). Training runs T1 (TREC 2021), T2 (SIGIR 2016), T3 (distilled reasoning) use Qwen/Qwen3-8B as a specialisation experiment (small open model on our own data); they run in parallel and are not on the demo path. [TODO: say what was actually done; serving a trained adapter needs a dedicated endpoint, otherwise offline numbers are roadmap evidence]

### NVIDIA Nemotron bounty

**What Nemotron does.** Nemotron powers the screening agent end to end: Nemotron 3.5 Lightning pre-filters candidate trials, and Nemotron 3 Super 120B judges every inclusion and exclusion criterion as met, violated or unclear, quotes the evidence sentence from the note, and plans follow-up questions for the unclear ones. Only retrieval uses a non-NVIDIA open model (Qwen3-Embedding-8B).

**Why it matters.** Hospitals cannot send patient data to a closed US API. Nemotron is open-weight, so the same agent can run on an EU dedicated endpoint or on-prem, and a cheap small model plus a larger one keeps cost per patient low. [TODO: cost per patient and accuracy vs gpt-oss-120b and Claude from /eval]

**How we maximise it.** A two-stage Nemotron cascade (small model prunes, Super spends tokens only on the shortlist), structured json_schema outputs, temperature 0, calibration on TREC 2021 and testing on 2022 with no training. Nemotron itself is not fine-tuned; the separate training experiment specialises Qwen3-8B. [TODO: confirm against final code and eval]

## (4) Measurable model advantage vs baseline

Eval: TREC Clinical Trials 2022, 300 balanced patient-trial pairs (100 eligible, 100 excluded, 100 not relevant), never trained on. Baselines: no-model retrieval, Nemotron Lightning alone, Nemotron Super alone, gpt-oss-120b, Claude, and fine-tuned T1/T2/T3 (pending). TrialGPT (Nat. Commun. 2024: NDCG@10 0.7275, criterion accuracy 0.873) is published context only, with a different setup, not our run and not the headline comparison.
Eval table: https://matchlab-app.pages.dev/eval

| System | Accuracy | Macro-F1 | Cost / patient | Latency p50 / p95 | 95% CI | Control |
|---|---|---|---|---|---|---|
| No model (retrieval only) | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | no model |
| Nemotron Lightning alone | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | open weights |
| Nemotron Super alone | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | open weights |
| Nemotron cascade (MatchLab) | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | open weights, self-hostable |
| gpt-oss-120b | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | open weights |
| Claude | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | closed API |
| Qwen3-8B tuned T1 / T2 / T3 | [TODO] | [TODO] | [TODO] | [TODO] | [TODO] | pending |

Adaptability: calibrated on TREC 2021, tested on 2022 in [TODO: N] minutes, no training.

Summary sentence: [TODO: "The Nemotron cascade reaches X% of Claude's accuracy at Y% of the cost and Z s latency" - only if the numbers say so; otherwise state the honest tradeoff].
Metric, sample, run date and model versions: [TODO].

## (5) Responsible design

- PII scrubber runs before every model call. [TODO: confirm implemented; what it removes]
- Nothing is stored; zero data retention. [TODO: confirm no DB or logs, and the Token Factory ZDR setting]
- Decision support only: a human coordinator makes every decision. No diagnosis, no treatment recommendation, no efficacy claims.
- "Unclear" is a first-class verdict, so the model does not have to guess when the record is silent.
- Every verdict shows its reasoning and the exclusion red flags.
- Demo uses synthetic patients only.
- Data: public Token Factory endpoints carry no contractual EU region. Production would use Nebius EU dedicated endpoints with zero data retention, or on-prem open weights. Nebius states it does not train on customer data. [TODO: link to Nebius statement]
- [TODO: known failure modes seen in eval, e.g. over-confident "met"]

## (6) Public slide link

[TODO: stable URL, see report.md. Test in incognito.]
Deck covers all six criteria: product and user value (slide 3), problem and company potential (2, plus business model on 8), measurable model advantage (6), technical execution and Token Factory use (5), demo clarity (4), responsible design (10); also competition (9), YC RFS (7), roadmap (11). Five minutes including live demo.
