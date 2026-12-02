"""Render the 50 TREC CT 2022 patient notes (data/patients.jsonl, clinician-written synthetic cases) as
realistic scanned hospital documents: letterhead, slight rotation, blur, noise and fax-quality JPEG,
plus 5 phone-photo variants and a clean digital reference. Every name, address and number on the letterhead is fictional.

    python eval/vision/render.py            -> eval/vision/scans/<id>.jpg and <id>_photo.jpg
"""
import json
import random
import textwrap
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "eval" / "vision" / "scans"
W, H = 1240, 1754  # A4 at 150 dpi
HOSPITALS = [
    ("St. Aurelia General Hospital", "Department of Internal Medicine"),
    ("Havelland University Clinic", "Oncology and Haematology"),
    ("Riverside Teaching Hospital", "Department of Medicine"),
    ("Kestrel Valley Medical Centre", "Outpatient Clinic"),
]
TITLES = ["REFERRAL LETTER", "DISCHARGE SUMMARY", "CLINICAL NOTE", "CONSULTATION REPORT"]
BODY_FONTS = ["times.ttf", "arial.ttf", "cour.ttf"]
PHOTO_IDS = {"1", "11", "21", "31", "41"}


def font(name, size):
    return ImageFont.truetype(name, size)


def page(pid: str, text: str, rnd: random.Random) -> Image.Image:
    im = Image.new("L", (W, H), 255)
    d = ImageDraw.Draw(im)
    name, dept = HOSPITALS[int(pid) % len(HOSPITALS)]
    d.text((90, 40), f"02-DEC-2026 09:{10 + int(pid) % 49:02d}   FROM: +49 30 555 01{int(pid) % 90:02d}   TO: STUDY OFFICE   P.001/001", fill=60, font=font("cour.ttf", 20))
    d.rectangle((90, 90, 150, 150), outline=40, width=4)
    d.text((104, 98), "+", fill=40, font=font("arialbd.ttf", 44))
    d.text((170, 88), name, fill=20, font=font("arialbd.ttf", 38))
    d.text((170, 134), f"{dept}  ·  12 Example Lane, 10115 Berlin  ·  Tel 030 555 0100", fill=70, font=font("arial.ttf", 20))
    d.line((90, 175, W - 90, 175), fill=80, width=2)
    d.text((90, 210), TITLES[int(pid) % len(TITLES)], fill=20, font=font("arialbd.ttf", 30))
    d.text((90, 260), f"Re: patient ref. TC22-{int(pid):02d}        Date: 02/12/2026", fill=30, font=font("arial.ttf", 22))
    fname = BODY_FONTS[int(pid) % len(BODY_FONTS)]
    size = 25
    width = 66 if fname == "cour.ttf" else 88
    lines = []
    for para in ["Dear Colleague,", "", *text.split("\n"), "", "Kind regards,", "", "Dr. M. Example, attending physician"]:
        lines += textwrap.wrap(para, width) or [""]
    y = 330
    for ln in lines:
        d.text((90, y), ln, fill=rnd.randint(10, 45), font=font(fname, size))
        y += int(size * 1.55)
    return im


def fax(im: Image.Image, rnd: random.Random) -> Image.Image:
    im = im.rotate(rnd.uniform(-1.8, 1.8), resample=Image.BICUBIC, fillcolor=255, expand=False)
    im = im.filter(ImageFilter.GaussianBlur(rnd.uniform(0.6, 1.0)))
    px = im.load()
    for _ in range(int(W * H * 0.004)):  # salt-and-pepper speckle
        px[rnd.randrange(W), rnd.randrange(H)] = rnd.choice((0, 40, 255))
    im = im.resize((int(W * 0.8), int(H * 0.8)), Image.BILINEAR)  # fax resolution
    return im.point(lambda v: 0 if v < 70 else (255 if v > 200 else v))


def photo(im: Image.Image, rnd: random.Random) -> Image.Image:
    bg = Image.new("RGB", (int(W * 1.25), int(H * 1.18)), (88, 74, 60))  # wooden desk
    paper = im.convert("RGB")
    bg.paste(paper, (int(W * 0.12), int(H * 0.08)))
    bw, bh = bg.size
    j = lambda: rnd.uniform(-0.035, 0.035)
    quad = (bw * (0.06 + j()), bh * (0.04 + j()), bw * (0.04 + j()), bh * (0.97 + j()), bw * (0.98 + j()), bh * (0.99 + j()), bw * (0.94 + j()), bh * (0.03 + j()))
    out = bg.transform((1200, 1600), Image.QUAD, quad, resample=Image.BICUBIC)
    shade = Image.linear_gradient("L").resize(out.size).rotate(rnd.choice((30, 120, 210)), expand=False, fillcolor=128)
    warm = Image.new("RGB", out.size, (255, 236, 200))
    out = Image.composite(out, Image.blend(out, Image.new("RGB", out.size, (40, 35, 30)), 0.45), shade.point(lambda v: 150 + v * 105 // 255))
    out = Image.blend(out, warm, 0.10)
    return out.filter(ImageFilter.GaussianBlur(1.1))


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    rows = [json.loads(l) for l in (ROOT / "data" / "patients.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    for r in rows:
        pid = str(r["id"])
        rnd = random.Random(f"matchlab-vision-{pid}")
        clean = page(pid, r["text"], rnd)
        clean.save(OUT / f"{pid}_clean.png")  # digital reference for the benchmark
        fax(clean, rnd).save(OUT / f"{pid}.jpg", quality=35)
        if pid in PHOTO_IDS:
            photo(clean, rnd).save(OUT / f"{pid}_photo.jpg", quality=70)
    print(f"rendered {len(rows)} fax scans + {len(PHOTO_IDS)} phone photos to {OUT}")
    medication_plan()


# Synthetic medication plan for demo patient 12 (hypertension, osteoarthritis, asbestos exposure); drugs are illustrative.
MEDS = [
    ("Amlodipine", "5 mg", "1", "0", "0", "0", "blood pressure"),
    ("Ramipril", "5 mg", "1", "0", "0", "0", "blood pressure"),
    ("Ibuprofen", "400 mg", "0", "1", "0", "0", "knee pain, with food"),
    ("Pantoprazole", "20 mg", "1", "0", "0", "0", "stomach protection"),
    ("Salbutamol inhaler", "100 mcg", "-", "-", "-", "-", "2 puffs as needed"),
]


def medication_plan():
    rnd = random.Random("matchlab-vision-medplan")
    im = Image.new("L", (W, H), 255)
    d = ImageDraw.Draw(im)
    d.text((90, 80), "Riverside Teaching Hospital", fill=20, font=font("arialbd.ttf", 38))
    d.text((90, 128), "Department of Medicine  ·  12 Example Lane, 10115 Berlin", fill=70, font=font("arial.ttf", 20))
    d.line((90, 170, W - 90, 170), fill=80, width=2)
    d.text((90, 205), "MEDICATION PLAN", fill=20, font=font("arialbd.ttf", 32))
    d.text((90, 260), "Patient ref. TC22-12   ·   47-year-old man   ·   Date: 02/12/2026", fill=30, font=font("arial.ttf", 22))
    d.text((90, 300), "Diagnoses: hypertension, osteoarthritis, chronic asbestos exposure with pleural thickening", fill=30, font=font("arial.ttf", 22))
    cols = [90, 400, 540, 640, 720, 810, 900]
    y = 370
    for i, h in enumerate(["Drug", "Strength", "Morn.", "Noon", "Eve.", "Night", "Notes"]):
        d.text((cols[i], y), h, fill=20, font=font("arialbd.ttf", 22))
    d.line((90, y + 36, W - 90, y + 36), fill=60, width=2)
    for row in MEDS:
        y += 58
        for i, v in enumerate(row):
            d.text((cols[i], y), v, fill=rnd.randint(10, 45), font=font("arial.ttf", 22))
        d.line((90, y + 40, W - 90, y + 40), fill=190, width=1)
    d.text((90, y + 100), "Allergies: none known.   Smoker, 1 pack per day.", fill=30, font=font("arial.ttf", 22))
    d.text((90, y + 160), "Dr. M. Example, attending physician", fill=40, font=font("times.ttf", 24))
    fax(im, rnd).convert("L").save(ROOT / "public" / "demo-docs" / "medication-plan.png", optimize=True)


if __name__ == "__main__":
    main()
