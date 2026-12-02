# Regulation: where MatchLab sits (one page)

Short version for judges: MatchLab is built as research pre-screening for the trial team, and the investigator makes every eligibility call. That intended purpose is our argument under MDR, and nobody has tested it: no guidance rules on trial matching. If a regulator reads a trial as a therapeutic option for the patient, MatchLab is likely class IIa under MDR Rule 11, and then high-risk AI under the AI Act. We plan for that case. **Classification to be confirmed with a regulatory expert.**

## 1. MDR: is pre-screening software a medical device?

| Question | What the source says | Source |
|---|---|---|
| Does search count? | "Simple search" (retrieving records by matching metadata against search criteria) is not medical device software. But software is not "simple search" "if it contributes to achieving a medical purpose", and the guidance names NLP search as an example. | [MDCG 2019-11 rev.1, June 2025, section 3.1](https://health.ec.europa.eu/document/download/b45335c5-1679-4c71-a91c-fc7a4d37f12b_en) |
| For individual patients? | Decision step 4: software only aggregating population data, or giving generic pathways "not directed to individual patients", is not medical device software. | same, section 3.2 |
| Which class if it is one? | Rule 11: software "intended to provide information which is used to take decisions with diagnosis or therapeutic purposes is classified as class IIa"; IIb if a decision could cause serious deterioration or surgery; III if death or irreversible deterioration. All other software is class I. | same, section 4.2.1 |
| Trial matching named? | No. The guidance never mentions clinical trial matching, so there is no direct ruling either way. | same (full text searched) |

**Honest read.** MatchLab uses NLP and screens one patient at a time, so the "simple search" and "not for individual patients" exits do not clearly apply. The open question is whether trial pre-screening informs a "therapeutic" decision. Our argument: the output feeds a research enrollment decision that the investigator makes under the trial protocol, not a diagnosis or treatment decision. A regulator could still read a trial as a treatment option, which would put us in class IIa.

## 2. EU AI Act: when does medical AI become high-risk?

| Point | What the source says | Source |
|---|---|---|
| The link to MDR | A medical-device AI is high-risk under Art. 6(1) if it is a safety component or itself a medical device **and** needs third-party conformity assessment by a notified body under MDR/IVDR. | [MDCG 2025-6 / AIB 2025-1, June 2025, Q2](https://health.ec.europa.eu/document/download/b78a17d7-e3cd-4943-851d-e02a2f22bbb4_en?filename=mdcg_2025-6_en.pdf) |
| What decides it | "It is rather the classification of a medical device under the MDR/IVDR which determines whether the AI system qualifies as high-risk." | same, Q4 |
| Consequence for us | Class IIa or higher needs a notified body, so the AI Act high-risk rules apply. A self-certified class I device would not meet the notified-body condition of Art. 6(1). Which class we are is the open question in section 1. | our inference from the two rows above |
| Human oversight | Art. 14: high-risk MDAI must be designed to "allow human intervention in critical decision-making processes"; oversight also counts as a risk-control measure. | same, Q18 and Q19 |
| Dates (after the Digital Omnibus on AI, in force 27 July 2026) | Annex III stand-alone high-risk systems: from 2 August 2026 moved to **2 December 2027**. AI in products under Annex I sectoral law, the Art. 6(1) route medical devices take ([MDCG 2025-6 Q2](https://health.ec.europa.eu/document/download/b78a17d7-e3cd-4943-851d-e02a2f22bbb4_en?filename=mdcg_2025-6_en.pdf)): **2 August 2028**. | [Lewis Silkin, 27 Jul 2026](https://www.lewissilkin.com/insights/2026/07/27/the-digital-omnibus-on-ai-enters-into-force-today) (Reg. (EU) 2026/1744, per the OJ link on that page); Regulation text: [EU 2024/1689](https://eur-lex.europa.eu/eli/reg/2024/1689/oj) |

So if MatchLab is a class IIa device, the high-risk AI obligations land on **2 August 2028**, the same track as other medical devices. We plan for that case rather than bet against it.

## 3. GDPR: health data

| Rule | What it means for MatchLab | Source |
|---|---|---|
| Art. 9(1) and 9(2) | Health data is special-category data. Processing needs an exception: explicit consent (9(2)(a)), healthcare (h), public health (i), or scientific research (j) with Art. 89(1) safeguards. | [GDPR, EU 2016/679](https://eur-lex.europa.eu/eli/reg/2016/679/oj) |
| Recital 26 | Pseudonymised data is still personal data. Scrubbing names does not take a note out of GDPR. | same |
| Art. 28 | The hospital is controller. MatchLab is processor and Nebius its sub-processor; each link needs a processor contract (Art. 28(3)). | same |
| Hosting | EU servers alone do not make processing lawful. | same (Art. 9 and 28 apply wherever the server is) |

## 4. How MatchLab stays on the right side (today vs. before a hospital pilot)

| Today (hackathon build) | Before a real pilot |
|---|---|
| Synthetic demo patients only. No real patient data anywhere. | Lawful basis per site: Art. 9(2)(j) research or (a) consent, set by the hospital as controller. |
| Intended purpose written as research pre-screening for the trial team; the investigator decides. | Formal MDR qualification and classification with a regulatory expert; if class IIa, notified body route and AI Act high-risk file for 2 Aug 2028. |
| Human in the loop by design: every criterion verdict shows a quote from the note, "unclear" instead of a guess, and a follow-up question. | Document the oversight in instructions for use (MDCG 2025-6 Q18). |
| Names and identifiers are scrubbed from text before it goes to the screening models (rule-based, [`engine/pii.ts`](../engine/pii.ts)). Still personal data under Recital 26. | Processor contract (Art. 28) with Nebius; account owner turns on Zero Data Retention (below). |
| The MatchLab server stores nothing. The open screening lives in the browser's sessionStorage and goes away when the tab closes ([`app/components/agent-chat/open.ts`](../app/components/agent-chat/open.ts)). | Hospital decides retention and audit logging as controller. |
| Inference on Nebius Token Factory. By default Nebius keeps inputs and outputs "to speed up inference using the Speculative Decoding technique", stored "in Finland (EU), regardless of where real-time processing takes place". With Zero Data Retention on, "no inputs or outputs are retained". Content "is not used to train any models in either mode". ZDR is not confirmed on for our account, so assume default retention. | Pin an EU region. Today the models we call run in US regions (Super VL us-north1, Super 120B us-central1); the stack is EU-hostable. |

Nebius quotes: [Token Factory legal quick guide, sections 3.3, 4.1, 4.2, 5.1](https://docs.tokenfactory.nebius.com/legal/legal-quick-guide).

**Never say:** "not a medical device", "not high-risk", "GDPR-compliant because data is in the EU", "zero data retention" (unless ZDR is confirmed on).

Source note: both MDCG documents, the Lewis Silkin note and the Nebius guide were opened and their quotes checked on 2 Dec 2026. EUR-Lex returns an empty page to automated fetching, so the GDPR rows were checked against the [gdpr-info.eu](https://gdpr-info.eu/art-9-gdpr/) mirror (Art. 9, Art. 28(3), Recital 26) and the AI Act Art. 6(1)/Art. 14 points come from MDCG 2025-6, which quotes them. Art. 89(1) itself was not re-opened.
