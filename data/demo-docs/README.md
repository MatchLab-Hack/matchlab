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
