# Vision intake benchmark: Nemotron 3.5 Super VL reads scanned patient records

2026-12-02T10:49:33.472Z. Inputs: the 50 TREC CT 2022 patient notes (clinician-written synthetic cases) rendered by `eval/vision/render.py` as hospital letters (fictional letterhead), plus 5 phone-photo variants. No OCR step: the page image goes straight to `nvidia/Nemotron-3.5-Super-VL` on Nebius Token Factory.

## Field extraction from the image

| Input | Docs | Age | Sex | Diagnosis recall | Lab value recall | Numeric value recall | Word recall | Cost / doc | Latency p50 / p95 | Errors |
|---|---|---|---|---|---|---|---|---|---|---|
| Fax scan (rotated, blurred, speckled, JPEG q35) | 50 | 98.0% | 98.0% | 85.6% | 78.6% | 99.9% | 99.9% | $0.0015 | 4.2 s / 6.0 s | 0 |
| Phone photo (perspective, shadow, blur) | 5 | 100.0% | 100.0% | 77.8% | 100.0% | 100.0% | 100.0% | $0.0017 | 4.3 s / 4.5 s | 0 |

Age and sex: exact match against the source note (regex gold). Diagnosis and lab recall: share of the diagnoses / lab values that the same model extracts from the clean source text that it also extracts from the image. Numeric value recall: share of all numbers in the source note found in the transcribed note. Word recall: bag-of-words recall of the transcription. Cost uses a placeholder Super VL price.

## End to end: verdicts from the image vs from the text

Same match prompt (`eval/trec/pipeline.ts` directStage, nvidia/nemotron-3-super-120b-a12b), TREC CT 2022 pairs.

| Input | Pairs | Verdict agreement image vs text | Accuracy from text | Accuracy from image |
|---|---|---|---|---|
| Fax scan | 300/300 | 87.7% | 62.0% | 61.0% |
| Phone photo | 30/30 | 90.0% | 66.7% | 63.3% |
| Noise floor: text, second run | 300/300 | 84.7% | 62.0% | 61.3% (second text run) |

Matching cost for all pair inputs: $0.438. Agreement below 100% also contains run-to-run variance of the match model at temperature 0: the noise-floor row runs the same text twice.

Flags raised by the model: 0 "unreadable" items, 0 low-confidence facts.
