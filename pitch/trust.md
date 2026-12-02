# Trust slide: 6 bullets

Slide text first, then the one-line version for the written submission, then what backs it (checked in the code read-only on 2 Dec 2026).

## 1. Identifiers scrubbed before screening
- **Slide:** Names and identifiers are scrubbed from text before it goes to the screening models.
- **Submission:** A rule-based scrubber removes emails, phone numbers, record and insurance numbers, dates of birth, street addresses and titled names (for example "Mr", "Dr", "Frau") from the note before retrieval and screening.
- **Backing:** [`engine/pii.ts`](../engine/pii.ts), called first in `matchPatient` ([`engine/index.ts`](../engine/index.ts)). It is regex, so a bare name with no title or "Name:" label can get through. For document photos, Super VL reads the image first and the scrubber runs on the extracted text. Scrubbed data is still personal data under GDPR Recital 26.

## 2. "Unclear" instead of a guess
- **Slide:** When the note doesn't say, MatchLab answers "unclear" and asks the follow-up question.
- **Submission:** Every criterion is met, violated or unclear; unclear comes with the question a coordinator should ask the patient or the record.
- **Backing:** `status: "met" | "violated" | "unclear"` and `question` ("follow-up question when status is unclear") in [`engine/index.ts`](../engine/index.ts).

## 3. A quote for every verdict
- **Slide:** Every verdict cites the note. 87% of quotes are word-for-word.
- **Submission:** Each criterion verdict shows its evidence from the note; on the TREC 2022 benchmark, 903 of 1,033 quotes (87%) appear verbatim in the note.
- **Backing:** `faithfulness` in [`public/eval/bench.json`](../public/eval/bench.json): 300 answers with content, 1,033 quotes, 903 verbatim, rate 0.8742 (row `cf-super-120b-nothink`). The other 13% are paraphrases, which the reviewer can see next to the note.

## 4. We keep no database of patient notes
- **Slide:** We keep no database of patient notes. Results live in the user's browser tab.
- **Submission:** The app has no database or file storage for notes; the agent API streams are sent with `no-store`, and the agent chat keeps its session in the browser tab only. Our inference provider, Nebius, says it does not train on customer content. By default it keeps inputs and outputs for speculative decoding, stored in Finland, unless Zero Data Retention is switched on for the account. ZDR is not confirmed on for our account.
- **Backing:** grep of `engine/` and `app/` for kv, d1, database, redis, blob, `writeFile`, localStorage, cache writes: none on the request path. `sessionStorage` only in the browser ([`app/components/agent-chat/open.ts`](../app/components/agent-chat/open.ts)). `writeFileSync` appears only in the offline sponsor precompute script on synthetic patients. One opt-in debug log (`ASK_DEBUG` in [`engine/ask.ts`](../engine/ask.ts)) is off by default. Nebius: [content "is not used to train any models in either mode"; by default inputs and outputs are kept for speculative decoding and "stored in Finland (EU)"; with ZDR, "no inputs or outputs are retained"](https://docs.tokenfactory.nebius.com/legal/legal-quick-guide) (sections 3.3, 4.1, 4.2, 5.1). Voice demo runs on OpenAI Realtime with synthetic patients only (`app/api/realtime/session/lib.ts`).

## 5. Open weights, auditable
- **Slide:** Open-weight NVIDIA Nemotron models: a hospital can inspect them and run them on its own servers.
- **Submission:** Screening runs on open-weight NVIDIA Nemotron models on Nebius Token Factory, so the same models can be self-hosted or moved to an EU region; the stack is EU-hostable.
- **Backing:** every model on the screening path is `open: true` in [`engine/models.ts`](../engine/models.ts). Not EU-hosted today: Super VL runs in us-north1, Super 120B in us-central1.

## 6. A human always decides
- **Slide:** MatchLab pre-screens. The investigator decides who is eligible.
- **Submission:** MatchLab is decision support for the trial team; it ranks trials and shows evidence, and a physician makes every eligibility call.
- **Backing:** `DISCLAIMER` in [`app/brand.ts`](../app/brand.ts): "Decision support for trial coordinators, the physician decides." Designed along the lines of AI Act Art. 14 human oversight (which binds high-risk systems; our classification is still to be confirmed), see [regulation.md](regulation.md).

## Wording the app gets wrong (for the captain, not for the slide)
- [`app/brand.ts`](../app/brand.ts) says "No data is stored." and [`app/components/agent-chat/AgentChat.tsx`](../app/components/agent-chat/AgentChat.tsx) says "nothing is stored on the server". True for our app, but Nebius keeps prompts by default unless ZDR is on.
- `AgentChat.tsx` says "Personal data is removed before every model call." Not exact: the scrubber is regex, and photos reach Super VL before scrubbing.
