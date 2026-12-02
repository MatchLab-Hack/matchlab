"""Build the synthetic document pack in data/demo-docs/: 10 German doctor's letters, 5 lab reports, 5 medication plans.
Every patient, name, clinic, date and identifier is invented (placeholder names, dates shifted to 2031, DEMO ids).
Captures rotate: rendered (clean), scan (fax quality), photo (phone photo of a printed page).

    python data/demo-docs/bench/make_pack.py   -> data/demo-docs/doc-01.json + doc-01.p1.png|jpg ... doc-20
"""
import json
import random
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

OUT = Path(__file__).resolve().parents[1]
W, H = 1240, 1754  # A4 at 150 dpi


def font(name, size):
    return ImageFont.truetype(name, size)


# ---------- invented patients ----------
# German letters: dx/findings are (German as printed, English ground truth); labs (printed name, gt name, value, unit).
DE = [
    dict(kind="discharge_letter", name="Musterfrau, Erika", age=64, sex="female",
         dx=[("Mammakarzinom links, pT2 pN1 M0, G2", "breast cancer"), ("Arterielle Hypertonie", "hypertension")],
         hist="Tastbefund links seit 3 Monaten. Mammographie und Stanzbiopsie: invasiv-duktales Karzinom, Östrogenrezeptor positiv, HER2-negativ. Brusterhaltende Operation mit Sentinel-Lymphknotenbiopsie komplikationslos.",
         findings=[("Östrogenrezeptor positiv", "estrogen receptor positive"), ("HER2-negativ", "HER2-negative"), ("ECOG 1", "ECOG 1")],
         labs=[("CA 15-3", "CA 15-3", "38", "U/ml"), ("eGFR", "eGFR", "78", "ml/min/1,73m²")],
         meds=[("Letrozol 2,5 mg", "1-0-0", "letrozole"), ("Ramipril 5 mg", "1-0-0", "ramipril")],
         plan="Vorstellung im Tumorboard, adjuvante Strahlentherapie geplant."),
    dict(kind="doctor_letter", name="Testmann, Jonas", age=58, sex="male",
         dx=[("Nicht-kleinzelliges Lungenkarzinom (Adenokarzinom) rechter Oberlappen, Stadium IIIB", "non-small cell lung cancer"), ("COPD GOLD 2", "COPD")],
         hist="Raucher mit 40 Packungsjahren. Husten und Gewichtsverlust von 6 kg seit 2 Monaten. Molekularpathologie: EGFR Exon-19-Deletion, PD-L1 10 %.",
         findings=[("EGFR Exon-19-Deletion", "EGFR exon 19 deletion"), ("ECOG 1", "ECOG 1"), ("40 Packungsjahre", "40 pack-years")],
         labs=[("CRP", "CRP", "14", "mg/l"), ("LDH", "LDH", "310", "U/l")],
         meds=[("Osimertinib 80 mg", "1-0-0", "osimertinib"), ("Tiotropium 18 µg", "1-0-0", "tiotropium")],
         plan="Beginn der zielgerichteten Therapie, Verlaufs-CT in 8 Wochen."),
    dict(kind="discharge_letter", name="Beispiel, Hannelore", age=71, sex="female",
         dx=[("Herzinsuffizienz mit reduzierter Ejektionsfraktion (HFrEF)", "heart failure"), ("Vorhofflimmern, permanent", "atrial fibrillation"), ("Chronische Niereninsuffizienz G3a", "chronic kidney disease")],
         hist="Aufnahme mit Dyspnoe NYHA III und Beinödemen. Rekompensation unter intravenöser Diurese, Gewichtsabnahme 4 kg.",
         findings=[("LVEF 30 %", "LVEF 30%"), ("NYHA III", "NYHA III")],
         labs=[("NT-proBNP", "NT-proBNP", "2350", "pg/ml"), ("eGFR", "eGFR", "52", "ml/min/1,73m²"), ("Kalium", "potassium", "4.8", "mmol/l")],
         meds=[("Sacubitril/Valsartan 49/51 mg", "1-0-1", "sacubitril"), ("Bisoprolol 5 mg", "1-0-0", "bisoprolol"), ("Apixaban 5 mg", "1-0-1", "apixaban"), ("Torasemid 10 mg", "1-0-0", "torasemide")],
         plan="Kontrolle von Kalium und Kreatinin in einer Woche beim Hausarzt."),
    dict(kind="doctor_letter", name="Mustermann, Max", age=49, sex="male",
         dx=[("Diabetes mellitus Typ 2", "type 2 diabetes"), ("Adipositas Grad I (BMI 34)", "obesity"), ("Nicht-alkoholische Fettlebererkrankung", "non-alcoholic fatty liver disease")],
         hist="Seit 6 Jahren bekannter Diabetes, unzureichende Einstellung unter Metformin-Monotherapie. Keine diabetische Retinopathie.",
         findings=[("BMI 34", "BMI 34")],
         labs=[("HbA1c", "HbA1c", "8.4", "%"), ("LDL-Cholesterin", "LDL", "142", "mg/dl"), ("ALT (GPT)", "ALT", "68", "U/l")],
         meds=[("Metformin 1000 mg", "1-0-1", "metformin"), ("Empagliflozin 10 mg", "1-0-0", "empagliflozin")],
         plan="Ernährungsberatung, HbA1c-Kontrolle in 3 Monaten."),
    dict(kind="doctor_letter", name="Probe, Lena", age=35, sex="female",
         dx=[("Multiple Sklerose, schubförmig remittierender Verlauf", "multiple sclerosis")],
         hist="Zweiter Schub mit Sensibilitätsstörung des rechten Beins. MRT: sechs T2-Läsionen, eine kontrastmittelaufnehmend.",
         findings=[("EDSS 2,0", "EDSS 2.0"), ("schubförmig remittierend", "relapsing-remitting")],
         labs=[("25-OH-Vitamin D", "vitamin D", "18", "ng/ml")],
         meds=[("Dimethylfumarat 240 mg", "1-0-1", "dimethyl fumarate"), ("Colecalciferol 20.000 I.E.", "wöchentlich", "colecalciferol")],
         plan="Wiedervorstellung in der MS-Ambulanz in 3 Monaten."),
    dict(kind="discharge_letter", name="Demo, Klaus", age=67, sex="male",
         dx=[("Prostatakarzinom, Gleason 4+3=7, ossär metastasiert", "prostate cancer")],
         hist="PSA-Anstieg unter Androgendeprivation. Skelettszintigraphie: drei Knochenmetastasen (LWK 3, Becken).",
         findings=[("Gleason-Score 7", "Gleason score 7"), ("Knochenmetastasen", "bone metastases"), ("ECOG 0", "ECOG 0")],
         labs=[("PSA", "PSA", "14.2", "ng/ml"), ("Testosteron", "testosterone", "0.3", "ng/ml")],
         meds=[("Enzalutamid 160 mg", "1-0-0", "enzalutamide"), ("Leuprorelin 22,5 mg", "alle 3 Monate s.c.", "leuprorelin")],
         plan="Fortführung der Therapie, PSA-Kontrolle in 6 Wochen."),
    dict(kind="doctor_letter", name="Fiktiv, Sabine", age=56, sex="female",
         dx=[("Rheumatoide Arthritis, seropositiv", "rheumatoid arthritis")],
         hist="Morgensteifigkeit über 60 Minuten, Synovitis beider Handgelenke. Unzureichendes Ansprechen auf Methotrexat seit 6 Monaten.",
         findings=[("DAS28 4,6", "DAS28 4.6"), ("seropositiv", "seropositive")],
         labs=[("CRP", "CRP", "22", "mg/l"), ("Anti-CCP-Antikörper", "anti-CCP", "180", "U/ml")],
         meds=[("Methotrexat 15 mg", "1x wöchentlich", "methotrexate"), ("Folsäure 5 mg", "1x wöchentlich", "folic acid")],
         plan="Eskalation auf eine Biologika-Therapie wird empfohlen."),
    dict(kind="doctor_letter", name="Platzhalter, Werner", age=73, sex="male",
         dx=[("Idiopathisches Parkinson-Syndrom, Hoehn und Yahr Stadium 2", "Parkinson's disease"), ("Arterielle Hypertonie", "hypertension")],
         hist="Rigor und Ruhetremor rechts seit 2 Jahren, gutes Ansprechen auf L-Dopa. Keine Halluzinationen.",
         findings=[("Hoehn und Yahr Stadium 2", "Hoehn and Yahr stage 2"), ("MoCA 26/30", "MoCA 26")],
         labs=[("TSH", "TSH", "1.9", "mU/l")],
         meds=[("Levodopa/Benserazid 100/25 mg", "1-1-1", "levodopa"), ("Amlodipin 5 mg", "1-0-0", "amlodipine")],
         plan="Physiotherapie fortführen, Kontrolle in 6 Monaten."),
    dict(kind="discharge_letter", name="Muster, Petra", age=44, sex="female",
         dx=[("Sigmakarzinom pT3 pN1 M1 (hepatisch)", "colorectal cancer"), ("Z. n. Sigmaresektion", "sigmoid resection")],
         hist="Diagnose nach Hämatochezie. Molekularpathologie: KRAS-Wildtyp, MSS. Zwei Lebermetastasen im CT.",
         findings=[("KRAS-Wildtyp", "KRAS wild-type"), ("Lebermetastasen", "liver metastases"), ("ECOG 0", "ECOG 0")],
         labs=[("CEA", "CEA", "46", "ng/ml"), ("Bilirubin", "bilirubin", "0.9", "mg/dl")],
         meds=[("Pantoprazol 20 mg", "1-0-0", "pantoprazole")],
         plan="Beginn einer Chemotherapie nach FOLFOX-Schema in der onkologischen Ambulanz."),
    dict(kind="discharge_letter", name="Exempel, Dieter", age=61, sex="male",
         dx=[("COPD GOLD 3 mit akuter Exazerbation", "COPD"), ("Koronare Herzkrankheit", "coronary artery disease")],
         hist="Ehemaliger Raucher (45 Packungsjahre). Aufnahme mit Dyspnoe und purulentem Sputum, Besserung unter Steroiden und Antibiose.",
         findings=[("FEV1 42 % des Solls", "FEV1 42%"), ("45 Packungsjahre", "45 pack-years")],
         labs=[("CRP", "CRP", "35", "mg/l"), ("Eosinophile", "eosinophils", "300", "/µl")],
         meds=[("Tiotropium/Olodaterol 2,5/2,5 µg", "2 Hübe morgens", "tiotropium"), ("Prednisolon 40 mg", "1-0-0 für 5 Tage", "prednisolone"), ("ASS 100 mg", "1-0-0", "aspirin")],
         plan="Pneumologische Rehabilitation beantragt."),
]

LABS = [  # (age, sex, clinical info (gt diagnoses), rows: (test, value, unit, reference, flag))
    dict(age=62, sex="male", dx=["type 2 diabetes", "chronic kidney disease"],
         rows=[("HbA1c", "7.9", "%", "4.0-5.6", "H"), ("Creatinine", "1.6", "mg/dL", "0.7-1.3", "H"), ("eGFR", "44", "mL/min/1.73m2", ">60", "L"), ("Potassium", "5.1", "mmol/L", "3.5-5.0", "H"), ("Urine albumin/creatinine", "310", "mg/g", "<30", "H")]),
    dict(age=47, sex="female", dx=["iron deficiency anemia", "suspected celiac disease"],
         rows=[("Hemoglobin", "9.8", "g/dL", "12.0-15.5", "L"), ("MCV", "72", "fL", "80-100", "L"), ("Ferritin", "6", "ng/mL", "15-150", "L"), ("tTG-IgA", "85", "U/mL", "<10", "H"), ("CRP", "3", "mg/L", "<5", "")]),
    dict(age=55, sex="male", dx=["chronic hepatitis C"],
         rows=[("ALT", "112", "U/L", "<45", "H"), ("AST", "96", "U/L", "<35", "H"), ("Bilirubin", "1.8", "mg/dL", "0.2-1.2", "H"), ("Albumin", "3.2", "g/dL", "3.5-5.2", "L"), ("Platelets", "118", "10^3/uL", "150-400", "L"), ("HCV RNA", "1200000", "IU/mL", "not detected", "H")]),
    dict(age=68, sex="female", dx=["hypothyroidism", "hyperlipidemia"],
         rows=[("TSH", "8.9", "mU/L", "0.4-4.0", "H"), ("Free T4", "0.7", "ng/dL", "0.9-1.7", "L"), ("LDL cholesterol", "168", "mg/dL", "<116", "H"), ("HDL cholesterol", "41", "mg/dL", ">45", "L"), ("Triglycerides", "210", "mg/dL", "<150", "H")]),
    dict(age=39, sex="male", dx=["HIV infection"],
         rows=[("CD4 count", "520", "cells/uL", "500-1500", ""), ("HIV-1 RNA", "<20", "copies/mL", "not detected", ""), ("ALT", "31", "U/L", "<45", ""), ("Creatinine", "0.9", "mg/dL", "0.7-1.3", "")]),
]

MEDS = [  # (age, sex, diagnoses, rows: (drug, strength, morning, noon, evening, night, indication), gt names)
    dict(age=78, sex="female", dx=["atrial fibrillation", "heart failure", "osteoporosis"],
         rows=[("Apixaban", "2.5 mg", "1", "0", "1", "0", "atrial fibrillation"), ("Bisoprolol", "2.5 mg", "1", "0", "0", "0", "heart rate"), ("Furosemide", "40 mg", "1", "0", "0", "0", "heart failure"), ("Alendronate", "70 mg", "weekly", "", "", "", "osteoporosis"), ("Vitamin D3", "1000 IU", "1", "0", "0", "0", "osteoporosis")]),
    dict(age=66, sex="male", dx=["COPD", "hypertension", "gout"],
         rows=[("Tiotropium", "18 mcg", "1", "0", "0", "0", "COPD"), ("Salbutamol", "100 mcg", "as needed", "", "", "", "shortness of breath"), ("Amlodipine", "10 mg", "1", "0", "0", "0", "blood pressure"), ("Allopurinol", "300 mg", "1", "0", "0", "0", "gout")]),
    dict(age=52, sex="female", dx=["breast cancer", "depression"],
         rows=[("Tamoxifen", "20 mg", "1", "0", "0", "0", "breast cancer"), ("Sertraline", "50 mg", "1", "0", "0", "0", "depression"), ("Zolpidem", "5 mg", "as needed", "", "", "", "sleep")]),
    dict(age=70, sex="male", dx=["type 2 diabetes", "coronary artery disease", "hyperlipidemia"],
         rows=[("Metformin", "850 mg", "1", "0", "1", "0", "diabetes"), ("Insulin glargine", "20 units", "0", "0", "0", "1", "diabetes"), ("Clopidogrel", "75 mg", "1", "0", "0", "0", "after stent"), ("Aspirin", "100 mg", "1", "0", "0", "0", "after stent"), ("Atorvastatin", "40 mg", "0", "0", "1", "0", "cholesterol")]),
    dict(age=31, sex="female", dx=["epilepsy", "migraine"],
         rows=[("Levetiracetam", "1000 mg", "1", "0", "1", "0", "epilepsy"), ("Lamotrigine", "100 mg", "1", "0", "1", "0", "epilepsy"), ("Sumatriptan", "50 mg", "as needed", "", "", "", "migraine")]),
]

CLINICS_DE = ["Klinikum Demostadt", "St.-Beispiel-Krankenhaus Musterhausen", "Universitätsklinikum Fiktivberg"]
CLINICS_EN = ["Riverside Teaching Hospital", "Kestrel Valley Medical Centre", "Havelland Demo Laboratory"]


# ---------- page layout ----------
class Page:
    def __init__(self, rnd):
        self.im, self.rnd, self.y = Image.new("L", (W, H), 255), rnd, 70
        self.d = ImageDraw.Draw(self.im)

    def text(self, s, size=23, bold=False, gap=1.5, x=90, width=None, face="arial"):
        f = font(f"{face}{'bd' if bold else ''}.ttf", size)
        for ln in textwrap.wrap(s, width or int(1060 / (size * 0.5))) or [""]:
            self.d.text((x, self.y), ln, fill=self.rnd.randint(10, 40), font=f)
            self.y += int(size * gap)

    def rule(self):
        self.d.line((90, self.y + 4, W - 90, self.y + 4), fill=80, width=2)
        self.y += 22

    def space(self, n=14):
        self.y += n

    def table(self, header, rows, cols):
        for i, h in enumerate(header):
            self.d.text((cols[i], self.y), h, fill=20, font=font("arialbd.ttf", 21))
        self.y += 34
        self.d.line((90, self.y, W - 90, self.y), fill=60, width=2)
        self.y += 12
        for r in rows:
            for i, v in enumerate(r):
                self.d.text((cols[i], self.y), v, fill=self.rnd.randint(10, 45), font=font("arial.ttf", 21))
            self.y += 46
            self.d.line((90, self.y - 10, W - 90, self.y - 10), fill=200, width=1)


def letterhead(p, clinic, dept, de):
    p.text(clinic, 36, bold=True, gap=1.3)
    p.text(f"{dept}  ·  {'Beispielweg 12, 12345 Demostadt  ·  Tel. 0000 555 0100' if de else '12 Example Lane, Demotown  ·  Tel 000 555 0100'}", 19, gap=1.2)
    p.rule()


def german_letter(spec, i, rnd):
    p = Page(rnd)
    sie = spec["sex"] == "female"
    letterhead(p, CLINICS_DE[i % 3], ["Klinik für Innere Medizin", "Onkologisches Zentrum", "Klinik für Neurologie"][i % 3], True)
    p.text("Entlassungsbrief" if spec["kind"] == "discharge_letter" else "Arztbrief", 30, bold=True)
    p.text(f"Pat.: {spec['name']} (DEMO), geb. 01.01.19XX   ·   Fall-Nr. DEMO-{4100 + i}   ·   Datum: {10 + i}.03.2031", 20)
    p.space()
    p.text("Sehr geehrte Frau Kollegin, sehr geehrter Herr Kollege,", 23)
    p.text(f"wir berichten über {'Ihre Patientin Frau' if sie else 'Ihren Patienten Herrn'} {spec['name'].split(',')[0]}, {spec['age']} Jahre, "
           f"{'die' if sie else 'der'} sich vom {2 + i}.03. bis {8 + i}.03.2031 in unserer Behandlung befand.", 23)
    p.space()
    p.text("Diagnosen:", 23, bold=True)
    for de, _ in spec["dx"]:
        p.text(f"–  {de}", 23, x=110)
    p.space()
    p.text("Anamnese und Verlauf:", 23, bold=True)
    p.text(spec["hist"], 23)
    p.space()
    p.text("Befunde:", 23, bold=True)
    p.text("; ".join(f for f, _ in spec["findings"]) + ".", 23)
    p.text("Labor: " + ", ".join(f"{n} {v.replace('.', ',')} {u}" for n, _, v, u in spec["labs"]) + ".", 23)
    p.space()
    p.text("Medikation bei Entlassung:" if spec["kind"] == "discharge_letter" else "Aktuelle Medikation:", 23, bold=True)
    for m, dose, _ in spec["meds"]:
        p.text(f"{m}   {dose}", 23, x=110)
    p.space()
    p.text("Procedere: " + spec["plan"], 23)
    p.space(24)
    p.text("Mit freundlichen kollegialen Grüßen", 23)
    p.space(10)
    p.text("Dr. med. A. Beispiel, Oberärztin", 23, face="times")
    expected = dict(age=spec["age"], sex=spec["sex"], diagnoses=[en for _, en in spec["dx"]],
                    labs=[dict(name=gt, value=v, unit=u.replace(",", ".")) for _, gt, v, u in spec["labs"]],
                    medications=[g for _, _, g in spec["meds"]], key_findings=[en for _, en in spec["findings"]])
    return p.im, expected


def lab_report(spec, i, rnd):
    p = Page(rnd)
    letterhead(p, CLINICS_EN[2], "Clinical Laboratory", False)
    p.text("LABORATORY REPORT", 30, bold=True)
    p.text(f"Patient ref. DEMO-L{700 + i}   ·   {spec['age']}-year-old {spec['sex']}   ·   Collected: {4 + i}/05/2031 08:{10 + i:02d}", 20)
    p.text("Clinical information: " + ", ".join(spec["dx"]), 21)
    p.space(18)
    p.table(["Test", "Result", "Unit", "Reference", "Flag"], spec["rows"], [90, 520, 680, 880, 1080])
    p.space(30)
    p.text("Validated by: Dr. Q. Example, laboratory physician. Values outside the reference range are flagged H or L.", 19)
    expected = dict(age=spec["age"], sex=spec["sex"], diagnoses=spec["dx"], labs=[dict(name=t, value=v, unit=u) for t, v, u, _, _ in spec["rows"]],
                    medications=[], key_findings=[])
    return p.im, expected


def medication_plan(spec, i, rnd):
    p = Page(rnd)
    letterhead(p, CLINICS_EN[i % 2], "General Practice", False)
    p.text("MEDICATION PLAN", 30, bold=True)
    p.text(f"Patient ref. DEMO-M{900 + i}   ·   {spec['age']}-year-old {spec['sex']}   ·   Printed: {12 + i}/06/2031", 20)
    p.text("Diagnoses: " + ", ".join(spec["dx"]), 21)
    p.space(18)
    p.table(["Drug", "Strength", "Morn.", "Noon", "Eve.", "Night", "For"], spec["rows"], [90, 380, 540, 660, 740, 820, 910])
    p.space(30)
    p.text("Allergies: none known.  Bring this plan to every appointment.", 20)
    expected = dict(age=spec["age"], sex=spec["sex"], diagnoses=spec["dx"], labs=[],
                    medications=[r[0].lower() for r in spec["rows"]], key_findings=[])
    return p.im, expected


# ---------- capture effects ----------
def fax(im, rnd):
    im = im.rotate(rnd.uniform(-1.8, 1.8), resample=Image.BICUBIC, fillcolor=255)
    im = im.filter(ImageFilter.GaussianBlur(rnd.uniform(0.6, 0.9)))
    px = im.load()
    for _ in range(int(W * H * 0.004)):
        px[rnd.randrange(W), rnd.randrange(H)] = rnd.choice((0, 40, 255))
    im = im.resize((int(W * 0.85), int(H * 0.85)), Image.BILINEAR)
    return im.point(lambda v: 0 if v < 70 else (255 if v > 200 else v))


def photo(im, rnd):
    bg = Image.new("RGB", (int(W * 1.25), int(H * 1.18)), (88, 74, 60))
    bg.paste(im.convert("RGB"), (int(W * 0.12), int(H * 0.08)))
    bw, bh = bg.size
    j = lambda: rnd.uniform(-0.03, 0.03)
    quad = (bw * (0.07 + j()), bh * (0.04 + j()), bw * (0.05 + j()), bh * (0.97 + j()), bw * (0.98 + j()), bh * (0.99 + j()), bw * (0.95 + j()), bh * (0.03 + j()))
    out = bg.transform((1350, 1800), Image.QUAD, quad, resample=Image.BICUBIC)
    shade = Image.linear_gradient("L").resize(out.size).rotate(rnd.choice((30, 120, 210)), fillcolor=128)
    out = Image.composite(out, Image.blend(out, Image.new("RGB", out.size, (40, 35, 30)), 0.45), shade.point(lambda v: 150 + v * 105 // 255))
    out = Image.blend(out, Image.new("RGB", out.size, (255, 236, 200)), 0.10)
    return out.filter(ImageFilter.GaussianBlur(1.0))


def main():
    docs = [("de", german_letter, s) for s in DE] + [("en", lab_report, s) for s in LABS] + [("en", medication_plan, s) for s in MEDS]
    for n, (lang, make, spec) in enumerate(docs, start=1):
        did = f"doc-{n:02d}"
        rnd = random.Random(f"matchlab-demo-docs-{did}")
        im, expected = make(spec, n, rnd)
        capture = ["rendered", "scan", "photo"][(n - 1) % 3]
        for old in OUT.glob(f"{did}.p1.*"):
            old.unlink()
        if capture == "rendered":
            im.save(OUT / f"{did}.p1.png", optimize=True)
        elif capture == "scan":
            fax(im, rnd).save(OUT / f"{did}.p1.jpg", quality=40)
        else:
            photo(im, rnd).save(OUT / f"{did}.p1.jpg", quality=75)
        kind = spec.get("kind") or ("lab_report" if make is lab_report else "medication_plan")
        gt = dict(id=did, kind=kind, language=lang, capture=capture, pages=1, source_patient=None, expected=expected,
                  notes={"rendered": "Clean digital render.", "scan": "Fax quality: rotated, blurred, speckled, JPEG.", "photo": "Phone photo of the printed page: perspective, shadow, blur."}[capture]
                  + (" German doctor's letter." if lang == "de" else "") + (" Table layout." if make is not german_letter else ""))
        (OUT / f"{did}.json").write_text(json.dumps(gt, ensure_ascii=False, indent=2) + "\n", encoding="utf8")
    print(f"wrote {len(docs)} documents to {OUT}")


if __name__ == "__main__":
    main()
