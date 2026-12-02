# Error analysis: Super 120B thinking off on TREC 2021 (calibration only)

Source: `public/eval/raw-calib/super-120b-nothink.jsonl` and `super-vl-nothink.jsonl` (150 TREC 2021 pairs, 30 patients, 50 per class), protocol A.
No TREC 2022 per-pair result was looked at before the prompt was frozen.

## Confusion (rows gold, columns predicted)

| Super 120B nothink (acc 0.653) | not_relevant | excluded | eligible |
|---|---|---|---|
| not_relevant | 36 | 7 | 7 |
| excluded | 9 | 26 | **15** |
| eligible | 6 | 8 | 36 |

| Super VL nothink (acc 0.593) | not_relevant | excluded | eligible |
|---|---|---|---|
| not_relevant | 36 | 10 | 4 |
| excluded | 8 | 37 | 5 |
| eligible | 5 | **29** | 16 |

The two models fail in opposite directions on the excluded/eligible boundary (120B too lenient, VL too strict), so that boundary is the main lever.

## Failure patterns (52 errors of Super 120B, read one by one from the model's own reason)

1. **Excluded called eligible (15).** The model checks the general disease and "no exclusion clearly violated", then stops. It skips the trial's specific inclusion requirements (subtype, stage, partition, required prior therapy, setting) that the note shows the patient does not have.
2. **Relevance and exclusion mixed up (NR to excluded 7, excluded to NR 9).** For a trial on a different disease the model answers "excluded" because the patient has one of that trial's exclusion features (esophageal varices, thyroid dysfunction, multiple myeloma, prior cervical cancer). The reverse also happens.
3. **Age/population limits called not_relevant (3 of the 9 excluded to NR).** Adult patient, pediatric trial on the same condition: the model says not_relevant, the TREC judges say excluded.
4. **Missing information treated as a violation (part of eligible to excluded, 8).** "Requires stable glatiramer for 6 months, not mentioned", "requires DYNEPO, not mentioned".
5. **Loose relevance (NR to eligible 7).** Generic registries or symptom trials (dyspnea, ESRD registry, hypothyroidism in a different age group) accepted on a surface match.

## Changes tried (system prompt only; model, user message, parser, max_tokens, temperature, thinking off unchanged)

See `variants.json` (exact text) and `configs-tried.md` (scores).

| Change | Targets pattern | 2021 effect vs base (acc 0.653) |
|---|---|---|
| Relevance first, age/sex -> excluded (`order`) | 2, 3 | 0.633: fixes some excluded cases, breaks eligible ones |
| + missing info is not a violation (`order-missing`) | 4 | 0.640: excluded to NR falls 8 to 4, NR to excluded rises |
| + check specific inclusion requirements (`order-strict`) | 1 | 0.647: excluded to eligible falls 15 to 10, eligible to excluded rises 11 to 15 |
| Official TREC definitions (`trec-defs`, `trec-defs-rules`) | 2 | 0.593 / 0.600: "excluded" read as "exclusion criteria only", excluded recall collapses |
| **Majority vote of base, order-missing, order-strict (`vote3`)** | 1, 2, 4 | **0.667 / F1 0.668**: the three prompts err on different pairs, the vote keeps the agreement |

Single-prompt rules only move errors between cells; on 2021 no single prompt beats the product prompt.
The variants are nearly unbiased in different directions, so a 3-prompt majority vote is the frozen change (3 parallel calls per pair, about 3x cost).

## TREC 2022 (one run of the frozen vote3, after the commit that froze it)

| | acc (95% CI) | macro-F1 (95% CI) | $/patient | p50 / p95 |
|---|---|---|---|---|
| vote3 (this) | 0.700 (0.643 to 0.757) | 0.700 (0.645 to 0.756) | 0.0056 | 2.49 s / 3.39 s |
| super-nothink (product prompt, trec.json) | 0.733 (0.680 to 0.790) | 0.729 (0.675 to 0.787) | 0.0017 | 0.69 s / 1.27 s |
| Claude Opus 5.5 (trec.json) | 0.730 (0.680 to 0.780) | 0.728 (0.680 to 0.779) | 0.049 | 1.87 s / 3.94 s |

Result: the change does not transfer. On 2022 the base member of the vote alone scores 0.737 (same as the stored row), but the two rule prompts score 0.670 and 0.667, so the vote lands at 0.700, below both the product prompt and Opus (CIs overlap; no paired test run).
The 2021 gain was about 2 pairs of 150 and was noise. Recommendation: keep the product prompt; the per-pair file can still join an ensemble.
Latency is inflated by a congested Token Factory queue during this run (2021 reruns of the unchanged base prompt also showed p50 about 8.8 s) and by waiting for the slowest of 3 calls.
Spend: 2021 calibration runs about $0.30, the 2022 run $0.279, total about $0.58 of the $3 cap.
