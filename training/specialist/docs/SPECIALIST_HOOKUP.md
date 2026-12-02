# Hooking the TrialMatch specialist into MatchLab

**What it does.** One call per (patient, candidate trial). The fine-tuned specialist (LoRA of
`nvidia/Qwen3-Nemotron-32B-RLBFF`) judges every numbered criterion and returns
`{"relevant", "criteria":[{"id","v","why"}], "label"}`. The client turns that into what MatchLab's slot wants,
a `SpecialistVerdict` with `verdict` and `confidence`. Confidence comes from token logprobs: the softmax over the
three label values at the label token, and for triage also P(relevant) at the `relevant` token. Triage and judge
share one call (cached), so the judge costs nothing extra.

**Where it plugs in (matchlab).** `runSpecialist` → `callLive` in `engine/orchestrator/specialist.ts:104-135`. The
existing live call sends the old Qwen3-8B prompt (`specialist-format.ts`) with `max_tokens: 16` and reads `{"verdict"}`.
Our model needs its own training prompt and about 200-450 output tokens, so the change is in code as well as config.

## The change (2 lines + env)

1. Copy `integrations/matchlab/specialist.ts.txt` to `engine/orchestrator/trialmatch.ts`.
2. In `engine/orchestrator/specialist.ts`:
   ```ts
   import { callTrialMatch, isTrialMatch } from "./trialmatch";          // with the other imports
   // in callLive(), right after `const c = specialistConfig(kind);`
   if (isTrialMatch()) return callTrialMatch(kind, patient, t, c);
   ```
3. Env (Cloudflare / `.env.local`):
   ```
   MATCHLAB_SPECIALIST_FORMAT=trialmatch
   MATCHLAB_TRIAGE_URL=<base url, with or without /v1>   MATCHLAB_JUDGE_URL=<same>
   MATCHLAB_TRIAGE_MODEL=<served model name>             MATCHLAB_JUDGE_MODEL=<same>
   MATCHLAB_TRIAGE_TOKEN=<key, if the endpoint needs one> MATCHLAB_JUDGE_TOKEN=<same>
   MATCHLAB_TRIAGE_TIMEOUT_MS=90000                      MATCHLAB_JUDGE_TIMEOUT_MS=90000
   ```
   With `serve/modal_app.py`: URL = `Specialist.get_url()`, model = `trialmatch` (the LoRA; `base` is the bare
   model), token = the `VLLM_API_KEY` from the `trialmatch-vllm` Modal secret.
   Optional: `MATCHLAB_SPECIALIST_MAX_TOKENS` (1536; prompt + this must fit the 8,192-token serving context),
   `MATCHLAB_SPECIALIST_THINKING` (`off` | `on` | `default`,
   default `off`, sent as `chat_template_kwargs`), `MATCHLAB_SPECIALIST_TOP_LOGPROBS` (5).
   Unset `MATCHLAB_SPECIALIST_FORMAT` to go back to the old behaviour.

## Latency and cost (placeholders until the endpoint exists)

| | estimate | basis |
|---|---|---|
| prompt | ~750 tokens | median training prompt, 2,970 chars |
| output | ~200 tokens median, ~450 p90 | training targets, 717 / 1,640 chars |
| latency per trial | TBD (guess 5-15 s on one H100, 10 in parallel) | measure with the smoke test below |
| cost | TBD: Modal bills GPU-seconds, not tokens | set `MATCHLAB_TRIAGE_IN_PER_1M` / `_OUT_PER_1M` once known |

## Disagreements and failures

- The specialist's verdict feeds `combine()` (`engine/orchestrator/reconcile.ts:57`). When it and the Super VL deep
  check disagree on eligibility, the trial is flagged "unclear, please check" and `ask_nurse` writes the follow-up
  question. Super VL's verdict wins unless the judge reaches `MATCHLAB_JUDGE_OVERRIDE`.
- Triage drops a trial only for `not_relevant` with confidence ≥ `MATCHLAB_TRIAGE_GATE` (0.9). The triage
  confidence is min(label probability, P(relevant)), because relevance is decided at the first token.
- Unreadable or truncated output gives confidence 0, the app's "no signal" value: it never gates or disagrees, and
  Super VL decides. HTTP errors and timeouts throw, so the Nemotron stand-in answers, as before.
- No logprobs from the endpoint (or HTTP 400 on them): the call is retried without them, and confidence is 1.0 for
  a readable label.

## Testing

- Offline (no network): `.venv/bin/python -m unittest discover -s tests -v`. This checks that the TS prompt matches
  the Python training prompt byte for byte (all 300 matchlab300 pairs when `MATCHLAB300_PATH` is set) and covers
  the logprob maths, the slot shaping and the failure paths.
- Live endpoint, once it exists (sends 12 pairs, nothing else):
  `SPECIALIST_BASE_URL=<url>/v1 SPECIALIST_MODEL=<name> SPECIALIST_API_KEY=<key> .venv/bin/python -m trialmatch.specialist --n 12`
  It prints each verdict, confidence, P(relevant), strict-validity, latency, and an accuracy and p50 line.
- In the app: `curl <url>/v1/models` should list the model name. Then run a patient in agent mode. Trace rows should
  show the model name with `live: true`, and the judge rows should show cost 0 because they reuse the triage call.
