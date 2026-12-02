# Demo documents (document-intake robustness benchmark)

Synthetic clinical documents as images, used by the robustness test (e) of the benchmark: Nemotron 3.5 Super VL reads the image (`engine/document.ts`, `POST /api/document`), the summary goes through the normal screening flow, and the result is compared with the ground truth below.
No real patient data: every name, date, address and number is invented.
Everything in English, except documents explicitly marked `"language": "de"` (German doctor's letters for `app/de`).

## Files

One document = one ground-truth JSON plus one to four page images, all directly in `data/demo-docs/`:

```
data/demo-docs/
  doc-01.json          ground truth (schema below)
  doc-01.p1.png        page 1
  doc-01.p2.png        page 2 (optional, up to 4 pages)
  doc-02.json
  doc-02.p1.jpg
  ...
```

- Ids are `doc-01` ... `doc-20` (two digits, zero padded).
- Page images: `<id>.p<page>.png` or `<id>.p<page>.jpg`, pages numbered from 1.
- Format PNG or JPEG, 1200-2400 px on the long side, at most 2 MB per page, at most 8 MB per document (the `/api/document` limits).
- Portrait A4-like layout. Photos of printed pages (slight angle, shadow, blur) are welcome: set `"capture"` accordingly.
- No PDFs (Token Factory takes images only).

## Ground truth: `<id>.json`

```json
{
  "id": "doc-01",
  "kind": "discharge_letter",
  "language": "en",
  "capture": "scan",
  "pages": 1,
  "source_patient": { "dataset": "trec2022", "patient_id": "12" },
  "expected": {
    "age": 64,
    "sex": "female",
    "diagnoses": ["type 2 diabetes mellitus", "chronic kidney disease stage 3"],
    "labs": [{ "name": "HbA1c", "value": "8.1", "unit": "%" }],
    "medications": ["metformin", "lisinopril"],
    "key_findings": ["eGFR 42 mL/min/1.73m2"]
  },
  "expected_verdicts": [
    { "nct_id": "NCT00702650", "verdict": "eligible" },
    { "nct_id": "NCT01234567", "verdict": "not_relevant" }
  ],
  "notes": "Free text: what makes this document hard (handwriting, table, stamp over text, ...)."
}
```

Field rules:

- `kind`: one of `discharge_letter`, `doctor_letter`, `lab_report`, `medication_plan`, `referral`, `other`.
- `language`: `en` or `de`.
- `capture`: `rendered` (clean digital render), `scan` or `photo`.
- `pages`: number of page images.
- `source_patient`: optional. If the document is a rendering of a TREC CT 2022 test patient, give `{"dataset":"trec2022","patient_id":"<id from data/patients.jsonl>"}`; the benchmark then compares the image path against the text path on that patient's six test pairs. Omit it (or `null`) for a free synthetic patient.
- `expected`: the facts a careful reader must extract, same field names as `DocumentResult.extracted` in `engine/document.ts`. Strings are compared case-insensitively after trimming; a diagnosis or medication counts as found when the expected string is contained in an extracted one (or the reverse). Labs match on name, and on value when the value is given. Leave out a field (or use `null` / `[]`) when the document does not state it: never guess.
- `expected_verdicts`: optional. Trial-level verdicts a clinician would give for listed NCT ids, values `eligible`, `excluded`, `not_relevant`. Only list NCT ids that exist in `data/trials/` (or in the app's trial index), so the benchmark can run them.
- `notes`: optional.

## How the benchmark uses them

`python eval/run.py --robustness` reads every `doc-*.json`, sends the pages to the document intake, and reports per document: field recall (age, sex, diagnoses, labs, medications), and, where `source_patient` or `expected_verdicts` are given, verdict agreement with the text path and with the ground truth.
Until these files exist, the benchmark uses its own rendered TREC patient letters (see `eval/README.md`).

## The pack (doc-01 ... doc-20)

Built by `data/demo-docs/bench/make_pack.py`. Every patient, name (German placeholder names such as Musterfrau, marked `(DEMO)`), clinic, address, date (shifted to 2031) and identifier (`DEMO-...`) is invented. No source patients: `source_patient` is `null` for all 20.

| Ids | Kind | Language | Captures |
|---|---|---|---|
| doc-01 ... doc-10 | German doctor's and discharge letters (Arztbrief, Entlassungsbrief): oncology, cardiology, diabetes, neurology, rheumatology, COPD | `de` | rendered, scan, photo in rotation |
| doc-11 ... doc-15 | Lab reports (table with reference ranges and H/L flags) | `en` | rendered, scan, photo in rotation |
| doc-16 ... doc-20 | Medication plans (drug, strength, morning/noon/evening/night, indication) | `en` | rendered, scan, photo in rotation |

Captures: `rendered` is the clean digital page (PNG), `scan` is fax quality (rotated, blurred, speckled, JPEG), `photo` is a phone photo of the printed page (perspective, shadow, blur). 7 rendered, 7 scans, 6 photos.
Ground truth `expected` is in English (diagnoses, lab names, generic drug names), also for the German letters: the reader is expected to translate.
Regenerate with `python data/demo-docs/bench/make_pack.py` (deterministic).

## Super VL reading benchmark on the pack

`npx tsx data/demo-docs/bench/bench.ts` reads every page with `nvidia/Nemotron-3.5-Super-VL` and scores `extracted` against `expected` with the rules above (raw output in `bench/results.json`).
Until `engine/document.ts` / `POST /api/document` are on main, the script uses `bench/reader.ts`, a stand-in with the same model, input and `DocResult` output; `--endpoint http://localhost:3000/api/document` measures the product route instead.

Results, 2026-12-02, stand-in reader:

| Documents | Age | Sex | Diagnoses (strict) | Diagnoses (word overlap) | Labs | Medications |
|---|---|---|---|---|---|---|
| All 20 | 100% (20/20) | 100% (20/20) | 68% (27/40) | 88% (35/40) | 96% (43/45) | 98% (41/42) |
| German doctor's letters (10) | 100% (10/10) | 100% (10/10) | 47% (9/19) | 79% (15/19) | 90% (18/20) | 95% (21/22) |
| Lab reports (5) | 100% (5/5) | 100% (5/5) | 75% (6/8) | 100% (8/8) | 100% (25/25) | n/a |
| Medication plans (5) | 100% (5/5) | 100% (5/5) | 92% (12/13) | 92% (12/13) | n/a | 100% (20/20) |
| Clean render (7) | 100% (7/7) | 100% (7/7) | 60% (9/15) | 80% (12/15) | 93% (14/15) | 100% (19/19) |
| Fax-quality scan (7) | 100% (7/7) | 100% (7/7) | 93% (13/14) | 100% (14/14) | 100% (14/14) | 100% (13/13) |
| Phone photo (6) | 100% (6/6) | 100% (6/6) | 45% (5/11) | 82% (9/11) | 94% (15/16) | 90% (9/10) |

Cost per document: $0.0010 at the Token Factory catalogue price ($0.30 in / $0.90 out per 1M tokens, region us-north1). Latency per document: p50 2.8 s, max 3.7 s. 0 errors.

How to read it:

- Facts are read almost perfectly from every capture, including fax scans and phone photos: age and sex 20/20, labs 96%, medications 98%.
- Strict diagnosis recall is lower because of wording, not reading: "prostate carcinoma" vs "prostate cancer", "diabetes mellitus type 2" vs "type 2 diabetes". The word-overlap column folds these. The remaining misses are German diagnoses the reader left untranslated (for example "Mammakarzinom").
- The reader must be told to answer in English: without that instruction, the first run kept German terms (German letters: diagnoses 16%, medications 68%). Worth checking in `engine/document.ts`.
- 20 documents is a small sample; differences between captures are within noise.
