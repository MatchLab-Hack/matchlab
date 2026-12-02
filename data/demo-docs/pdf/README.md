# Demo PDFs for stage uploads (/agent)

Fully fictional, A4, clinic layout, marked "Synthetic demo document - fictional patient".
Facts follow TREC CT 2022 test topics so the cached trial pool has real hits; names, places, dates and IDs are invented.
Sources in `src/` (HTML + `doc.css`), rendered with headless Chrome (`--print-to-pdf`); PNG previews next to each PDF.
Copies for serving: `public/demo-docs/pdf/`.

| File | Patient (TREC 2022 topic) | Should trigger |
| --- | --- | --- |
| `discharge-letter-en.pdf` | 11, 63 M, diffuse-type gastric adenocarcinoma, ECOG 1, labs with ranges | Eligible: neoadjuvant chemoradiation trial in locally advanced proximal gastric cancer (NCT03631615). Excluded: healthy-volunteer trials. Unclear: criteria the letter does not settle (e.g. exact tumour location or prior treatment windows) become follow-up questions. |
| `arztbrief-de.pdf` | 6, 61 M, German Arztbrief, epithelioid pleural mesothelioma, haemorrhagic pleural effusion, heavy smoker | Eligible: pleural ultrasonography in lung cancer (NCT01141946), bedside thoracentesis (NCT02436850). Excluded: cryobiopsy for pleural effusion (NCT03828903). Unclear: lung function is pending, so function-based criteria become questions. |
| `lab-pathology-report.pdf` | 49, 50 F, lab + muscle biopsy report: dermatomyositis, anti-Jo-1 and anti-MDA5 positive, dysphagia | Eligible: swallowing studies (NCT00001220, NCT01570023). Excluded: ustekinumab in polymyositis/dermatomyositis (NCT03981744). Unclear: interstitial lung disease not yet assessed (no CT or lung function). |
