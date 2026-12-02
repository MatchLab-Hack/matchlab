"""Cue sheet for the MatchLab demo soundtrack. The engine lives in engine.py.

Every time below mirrors index.html (the `S`, `B`, `C`, `F` scene clock and the event times in build()).
When a word, pill, chip, cursor tap or lockup appears there, it gets its sound here at the same second.
Change the picture, change the cue.

Run:  python3 -I sound/build_mix.py  ->  sound/out/mix-raw.wav, then scripts/master.sh makes assets/soundtrack.m4a
"""
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)  # the engine sits next to this file, also under python3 -I

from engine import Mix  # noqa: E402

VO_DIR = os.path.join(HERE, "..", "assets", "vo")

# scene clock, same as index.html: the opening runs on the main clock (O), everything after it on the
# child clock (S, A, B, T, C, F), which starts D0 seconds later.
D0 = 8.4
O = dict(a=0.5, b=4.5, c=6.6, h=8.5)
S = dict(vo1=0.45, vo2=3.6, vo3=9.2, vo4=11.9, vo5=14.7, vo6=18.5, vo7=21.8, vo8=28.1, vo9=33.1)
A = 38.8
B = A + 5.6
T = B + 5.7
C = T + 9.4
F = C + 5.0
END = F + 9.4

m = Mix(duration=D0 + END)
rng = m.rng

# m.add / m.voice take child-clock times below; OFF is 0 only for the opening block.
OFF = 0.0
_add, _voice = m.add, m.voice
m.add = lambda sig, t, gain=1.0, pan=0.0, bus="sfx": _add(sig, t + OFF, gain=gain, pan=pan, bus=bus)
m.voice = lambda path, t: _voice(path, t + OFF)

# ---------------- opening (main clock) ----------------

oa, ob, oc, oh = O["a"], O["b"], O["c"], O["h"]
for t in ([oa + d for d in (0, 1.06, 2.29, 2.5, 2.95)] + [ob + d for d in (0, 0.12, 0.38, 0.86, 1.22, 1.32, 1.52)]
          + [oc + d for d in (0, 0.28, 0.6, 0.98)] + [oh + d for d in (0, 0.6, 0.74, 1.12, 1.46, 1.7, 2.04)]):
    m.add(m.tick(rng.uniform(2900, 3500)), t, gain=0.09, pan=rng.uniform(-0.15, 0.15))
m.add(m.boom(), 0.3, gain=0.8, bus="boom")
m.add(m.pop(240, 560, 0.22), 0.6, gain=0.18, pan=-0.3)          # Anna's card
for i in range(2):
    m.add(m.pop(320, 780, 0.12), oa + 2.4 + i * 0.18, gain=0.09, pan=-0.3)
m.add(m.pop(260, 620, 0.2), 4.65, gain=0.16, pan=0.4)            # the trial card
for i in range(6):
    m.add(m.tick(3600 + i * 180, 0.03, 0.4), ob + 0.86 + i * 0.1, gain=0.045, pan=-0.2 + i * 0.1)   # the link draws
m.add(m.boom(1.6, 90, 38), oc + 0.3, gain=0.35, bus="boom")       # the link breaks, softly
m.add(m.pop(200, 420, 0.18), oc + 1.0, gain=0.14, pan=-0.3)      # "never screened"
m.add(m.pop(300, 700), oh + 0.58, gain=0.18, pan=0.1)            # dots pill
for i in range(8):
    m.add(m.tick(1600 - i * 60, 0.05, 0.5), oh + 1.4 + i * 0.09, gain=0.06, pan=-0.4 + i * 0.1)
for name, t in (("00a-anna", oa), ("00b-trial", ob), ("00c-never", oc), ("01-hook", oh)):
    m.voice(os.path.join(VO_DIR, f"{name}.wav"), t)

OFF = D0

# ---------------- cues (child clock) ----------------

v1, v2, v3, v4, v5, v6, v7, v8, v9 = (S[k] for k in ("vo1", "vo2", "vo3", "vo4", "vo5", "vo6", "vo7", "vo8", "vo9"))
WORDS = (
    [v2 + d for d in (0, 0.34, 0.74, 1.1, 1.54, 1.9, 2.18)]
    + [v3, v3 + 0.56]
    + [v4 + d for d in (0, 0.26, 0.42, 0.68, 0.98, 1.08, 1.54)]
    + [v5 + d for d in (0, 0.5, 1.62, 1.94, 2.62, 3.24)]
    + [v6 + d for d in (0, 0.34, 0.76, 1.18, 1.62, 1.74, 1.96, 2.4)]
    + [v7 + d for d in (0, 0.36, 1.02, 1.44, 1.9, 3.64, 3.96, 4.36, 4.92)]
    + [v8 + d for d in (0, 0.28, 0.72, 1.32, 2.52, 2.86)]
    + [v9, v9 + 0.44, v9 + 1.02]
    + [A + d for d in (0.2, 0.46, 0.7, 0.84, 1.16, 1.76, 1.96, 2.22)]
    + [B + d for d in (0.3, 1.14, 1.4, 1.66, 1.82)]
    + [B + d for d in (3.0, 3.24, 3.4, 4.17, 4.4)]
    + [T + d for d in (0.3, 0.64, 1.1, 1.52, 1.72, 2.4, 3.62, 3.8, 4.3)]
    + [T + d for d in (6.28, 6.5, 6.72, 6.94, 7.12, 7.5, 7.88, 8.04)]
    + [C + d for d in (0.3, 0.48, 0.74, 1.0, 1.26, 2.48, 2.66, 3.42, 3.5, 3.6)]
    + [F + d for d in (1.3, 2.1, 2.46, 2.92, 3.66, 3.76, 4.66, 5.06)]
)
for t in WORDS:
    m.add(m.tick(rng.uniform(2900, 3500)), t, gain=0.09, pan=rng.uniform(-0.15, 0.15))

# Sub booms: logo rings close, numbers, lockup. The dive gets a softer one (the opening boom is above).
m.add(m.boom(2.6, 140, 36), 8.3, gain=1.0, bus="boom")
m.add(m.boom(1.8, 110, 40), 11.27, gain=0.55, bus="boom")
m.add(m.boom(2.4, 130, 38), B + 0.3, gain=0.8, bus="boom")
m.add(m.boom(3.0, 150, 34), F + 0.3, gain=1.0, bus="boom")

# S2: criteria chips pile up.
for i in range(6):
    m.add(m.pop(rng.uniform(300, 360), rng.uniform(720, 840), 0.13), v2 + 0.45 + i * 0.22, gain=0.11, pan=(-0.45, 0.45)[i % 2])

# S3: rings draw (tiny ticks around the circle), tile forms, intro words, tap.
for i in range(10):
    f = i / 9
    m.add(m.tick(4000 + f * 1400, 0.03, 0.4), 7.05 + f * 1.2, gain=0.045, pan=-0.6 + f * 1.2)
m.add(m.pop(340, 820, 0.14), 9.03, gain=0.16)
m.add(m.chime([1567.98], 0.7), 9.05, gain=0.035)
m.add(m.click(), 10.7, gain=0.16)
m.add(m.tick(1500, 0.02, 0.6), 10.77, gain=0.05)

# S4: letter drops, brackets, shutter tap, flash.
m.add(m.pop(240, 560, 0.2), 11.6, gain=0.18, pan=-0.3)
m.add(m.pop(320, 760, 0.12), 12.33, gain=0.12, pan=-0.2)
m.add(m.click(), 14.0, gain=0.18, pan=-0.2)
m.add(m.chime([2093.0], 0.5), 14.05, gain=0.03, pan=-0.2)

# S5: summary card, model chip, scan, summary rows.
m.add(m.pop(260, 620, 0.2), v5 + 0.15, gain=0.18, pan=0.3)
for i in range(12):
    m.add(m.tick(2400 + i * 90, 0.025, 0.5), v5 + 0.7 + i * 0.16, gain=0.03, pan=-0.3)
for i, d in enumerate((1.3, 1.7, 2.1, 2.5, 2.9)):
    m.add(m.pop(rng.uniform(320, 380), rng.uniform(760, 880), 0.12), v5 + d, gain=0.1, pan=0.35)
m.add(m.chime([1318.51], 0.6), v5 + 3.3, gain=0.035, pan=0.3)

# S6 privacy: three redaction swipes, shield.
for i, d in enumerate((0.76, 0.91, 1.06)):
    m.add(m.tick(900 + i * 120, 0.06, 0.6), v6 + d, gain=0.07, pan=-0.35)
m.add(m.pop(260, 600, 0.2), v6 + 0.85, gain=0.18, pan=-0.3)

# Orchestrator: orb lands, cards, specialists fan out and back, verdicts.
m.add(m.pop(200, 480, 0.24), 21.75, gain=0.22)
for i in range(6):
    m.add(m.pop(rng.uniform(320, 380), rng.uniform(760, 880), 0.1), 22.55 + i * 0.08, gain=0.07, pan=(-0.5, 0.5)[i // 3])
OUT0, IN0 = 23.6, 25.6
for i in range(6):
    m.add(m.tick(3800 + i * 160, 0.03, 0.5), OUT0 + i * 0.07 + 0.6, gain=0.05, pan=(-0.6, 0.6)[i // 3])
for i in range(6):
    m.add(m.tick(3000 - i * 120, 0.03, 0.5), IN0 + i * 0.07 + 0.5, gain=0.05, pan=(-0.6, 0.6)[i // 3] * 0.4)
for i in range(6):
    m.add(m.pop(330, 900, 0.1), IN0 + 0.55 + i * 0.08, gain=0.08, pan=(-0.5, 0.5)[i // 3])
m.add(m.chime([1046.5, 1568.0], 1.2), IN0 + 0.6, gain=0.06)

# S7 criteria: panel, three cards.
m.add(m.pop(220, 520, 0.2), 27.7, gain=0.14)
for t, p in ((29.25, -0.4), (29.55, 0.35), (30.3, 0.35)):
    m.add(m.pop(rng.uniform(260, 320), rng.uniform(640, 760), 0.16), t, gain=0.13, pan=p)

# S8 ask: typing, tap, answer, citations.
for i in range(len("What is missing to qualify?")):
    m.add(m.tick(rng.uniform(1900, 2600), 0.03, 0.7), 34.35 + i * 0.033, gain=0.03, pan=rng.uniform(-0.1, 0.1))
m.add(m.click(), 35.55, gain=0.16, pan=0.4)
m.add(m.pop(260, 620, 0.2), 35.88, gain=0.16)
m.add(m.pop(330, 860, 0.1), 36.35, gain=0.08, pan=-0.2)
m.add(m.pop(330, 860, 0.1), 36.65, gain=0.08, pan=-0.2)
m.add(m.chime([1318.51], 0.6), 37.0, gain=0.035)

# S8b agent chat: panel lands; the camera leans into the trace.
m.add(m.pop(220, 520, 0.2), A, gain=0.14)
m.add(m.chime([1567.98], 0.8), A + 2.4, gain=0.03, pan=0.5)

# S9b batch: dots light up one by one, three pills, source.
m.add(m.pop(240, 560, 0.2), T + 0.1, gain=0.14)
for i in range(50):
    if i % 2 == 0:
        m.add(m.tick(2600 + i * 24, 0.025, 0.5), T + 0.6 + 2.7 * i / 49, gain=0.03, pan=-0.5 + i / 49)
for t in (T + 1.7, T + 3.4, T + 5.5):
    m.add(m.pop(rng.uniform(280, 340), rng.uniform(700, 820), 0.16), t, gain=0.14)
m.add(m.chime([1046.5, 1568.0], 1.2), T + 3.3, gain=0.06)

# S9 numbers: pill, ratchet with the counter ease, chime at +54 %; coin.
m.add(m.pop(220, 520, 0.2), B + 0.1, gain=0.16, pan=-0.3)
P0, P1 = B + 0.3, B + 1.85
last = 0
for f in range(int((P1 - P0) * 300) + 1):
    t = P0 + f / 300
    v = 81 * (1 - (1 - min(1.0, (t - P0) / (P1 - P0))) ** 3)
    step = int(v // 4)
    if step > last:
        last = step
        m.add(m.tick(1500 + step * 26, 0.03, 0.9), t, gain=0.05 + 0.03 * step / 20, pan=-0.2 + 0.4 * step / 20)
m.add(m.chime([1046.5, 1568.0], 1.6), P1, gain=0.1)
m.add(m.pop(260, 640, 0.2), B + 2.88, gain=0.18)
m.add(m.chime([1567.98], 0.8), B + 2.95, gain=0.04)

# S10 compare: chart lands, four bars, highlight.
m.add(m.pop(220, 520, 0.2), C + 0.15, gain=0.14)
for i in range(5):
    m.add(m.tick(1800 + i * 200, 0.04, 0.7), C + 0.5 + i * 0.22, gain=0.06, pan=-0.3 + i * 0.15)
m.add(m.chime([1318.51], 0.7), C + 2.7, gain=0.045)

# Finale: lockup chord, URL tick.
m.add(m.chime([523.25, 659.25, 783.99, 1046.5], 2.4), F + 0.3, gain=0.16)
m.add(m.pop(260, 600, 0.2), F + 0.35, gain=0.16)
m.add(m.tick(2400, 0.04, 0.4), F + 5.6, gain=0.05)
for i in range(5):  # credits logos settle in
    m.add(m.tick(2000 + 120 * i, 0.035, 0.35), F + 6.25 + i * 0.12, gain=0.035)

# ---------------- voice-over (file name in assets/vo, start second) ----------------

VO = [("02-problem", v2), ("03-intro", v3), ("04-upload", v4), ("05-read", v5), ("06-private", v6),
      ("07-roles", v7), ("08-criteria", v8), ("09-ask", v9), ("09b-agents", A + 0.2), ("10-better", B + 0.3), ("11-cost", B + 3.0),
      ("11b-batch", T + 0.3), ("12-opus", C + 0.3), ("13-lockup", F + 0.3)]
for name, t in VO:
    m.voice(os.path.join(VO_DIR, f"{name}.wav"), t)

# ---------------- drone (after the voice, so it ducks under it); automation on the main clock ----------------

def sh(points):
    return [(t + D0, v) for t, v in points]


m.drone(
    level=[(0, 0), (0.4, 0.75), (D0 - 0.5, 0.8)]
    + sh([(0.2, 0.8), (6.6, 0.8), (7.0, 1.0), (11.0, 1.05), (11.6, 0.8), (21.2, 0.85), (22.0, 0.95), (27.0, 0.85),
          (A, 0.9), (B - 0.5, 0.95), (B + 0.3, 1.1), (T, 1.0), (C - 0.3, 0.95), (C + 0.3, 0.85), (F - 0.4, 1.1), (F + 1.2, 1.0),
          (END - 1.5, 0.9), (END, 0)]),
    cutoff=[(0, 520), (D0 - 0.5, 600)]
    + sh([(0.2, 560), (6.6, 600), (7.6, 1100), (11.0, 1300), (11.6, 700), (21.0, 800), (23.4, 1200), (26.4, 900), (32.4, 800),
          (A + 0.7, 1100), (A + 4.0, 900), (B, 1300), (B + 2.0, 1500), (T + 0.6, 1400), (T + 3.3, 1600), (C, 900), (F, 1500), (END, 1100)]),
    third=[(0, 0), (D0 + F + 0.3, 0), (D0 + F + 0.95, 1), (D0 + END, 0.6)],
)

m.finish(os.path.join(HERE, "out"))
