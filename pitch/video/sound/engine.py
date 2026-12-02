"""Sound engine for the MatchLab demo video: drone + synced sound effects + voice-over.

Everything is synthesized locally with numpy, so a mix costs nothing.
The palette: a tick per word, sub booms on the big moments only, pops for things that land,
a dry click for cursor taps, chimes for success and the lockup, and a quiet open-fifth
drone underneath that opens its filter where the picture moves fast.
There are deliberately no whooshes and no glitch bursts.

Use it from a per-project build_mix.py:

    m = Mix(duration=20.0)
    m.add(m.tick(), 0.30, gain=0.10)        # cues first
    m.voice("../assets/vo/01-hook.wav", 0.30)
    m.drone(level=[...], cutoff=[...])      # after the voices, so it can duck under them
    m.finish("out")                         # reverb on the effects, stems, mix-raw.wav

Order matters for reproducibility: every source draws from one seeded random generator,
so the same cue list in the same order always gives the same mix.
"""
import os
import subprocess
import wave

import numpy as np

SR = 48000


class Mix:
    def __init__(self, duration, seed=11):
        self.duration = duration
        self.N = int(SR * duration)
        self.rng = np.random.default_rng(seed)
        self.time = np.arange(self.N) / SR
        self.buses = {k: np.zeros((2, self.N)) for k in ("drone", "sfx", "boom", "vo")}
        self.vo_windows = []

    # ---------------- placing sounds ----------------

    def add(self, sig, t, gain=1.0, pan=0.0, bus="sfx"):
        """Mix a mono signal in at time t with equal-power panning (-1 left, +1 right)."""
        sig = np.asarray(sig, dtype=float) * gain
        i = int(round(t * SR))
        n = min(len(sig), self.N - i)
        if n <= 0:
            return
        gl = np.cos((pan + 1) * np.pi / 4) * np.sqrt(2)
        gr = np.sin((pan + 1) * np.pi / 4) * np.sqrt(2)
        self.buses[bus][0, i:i + n] += sig[:n] * gl
        self.buses[bus][1, i:i + n] += sig[:n] * gr

    def ramp(self, points):
        """Piecewise-linear automation over the whole film from [(t, value), ...]."""
        xs, ys = zip(*points)
        return np.interp(self.time, xs, ys)

    # ---------------- sound sources ----------------

    @staticmethod
    def _tt(d):
        return np.arange(int(d * SR)) / SR

    def tick(self, freq=3200.0, dur=0.04, bright=1.0):
        """Tiny glassy tick: one per appearing word, typing, counter steps, dots."""
        t = self._tt(dur)
        n = self.rng.standard_normal(len(t))
        click = np.diff(n, prepend=0) * np.exp(-t / 0.0012) * 0.35 * bright
        blip = np.sin(2 * np.pi * freq * t) * np.exp(-t / 0.007)
        return click + blip

    def boom(self, dur=2.4, f_hi=120.0, f_lo=38.0):
        """Sub boom with a soft click and a low tail: only for the 3-4 biggest moments."""
        t = self._tt(dur)
        f = f_lo + (f_hi - f_lo) * np.exp(-t / 0.07)
        body = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.6) * (1 - np.exp(-t / 0.002))
        n = self.rng.standard_normal(len(t))
        spec = np.fft.rfft(n)
        fr = np.fft.rfftfreq(len(n), 1 / SR)
        click = np.fft.irfft(spec / (1 + (fr / 1800) ** 4), len(n)) * np.exp(-t / 0.012) * 0.5
        tail = np.fft.irfft(spec / (1 + (fr / 160) ** 4), len(n)) * np.exp(-t / 0.9) * 2.5
        return np.tanh(1.4 * body) / np.tanh(1.4) + click + tail

    def pop(self, f0=320.0, f1=760.0, dur=0.16):
        """Rounded pop: a pill, chip, ring, icon or mascot landing."""
        t = self._tt(dur)
        f = f1 + (f0 - f1) * np.exp(-t / 0.03)
        s = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-t / 0.05) * (1 - np.exp(-t / 0.001))
        c = self.tick(2600, 0.02, 0.6) * 0.25
        s[:len(c)] += c
        return s

    def chime(self, freqs, dur=2.5):
        """Bell chord: success (counter hits 100 %, send) and the final lockup."""
        t = self._tt(dur)
        s = np.zeros(len(t))
        for f in freqs:
            for ratio, amp, dec in ((1.0, 1.0, 0.9), (2.0, 0.35, 0.5), (3.01, 0.12, 0.3)):
                s += amp * np.sin(2 * np.pi * f * ratio * t + self.rng.uniform(0, 6.28)) * np.exp(-t / dec)
        return s * (1 - np.exp(-t / 0.004)) / len(freqs)

    def click(self):
        """Cursor tap: a short dry press, no tail."""
        s = self.pop(900, 1300, 0.05) * 0.3
        c = self.tick(2200, 0.03, 1.2)
        s[:len(c)] += c
        return s

    # ---------------- voice-over ----------------

    def voice(self, path, t):
        """Place one voice-over line: light compression, levelled to the same loudness, no reverb."""
        raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-af", "highpass=f=80,acompressor=threshold=-22dB:ratio=2.5:attack=5:release=90",
                              "-ar", str(SR), "-ac", "1", "-f", "f32le", "-"], capture_output=True, check=True).stdout
        v = np.frombuffer(raw, dtype=np.float32).astype(float)
        voiced = np.abs(v) > 0.01
        rms = np.sqrt((v[voiced] ** 2).mean())
        v = v / rms * 10 ** (-18 / 20)
        self.add(v, t, bus="vo")
        self.vo_windows.append((t, t + len(v) / SR))

    # ---------------- drone ----------------

    def drone(self, level, cutoff, third=None, norm=None, db=-27.0):
        """Open-fifth drone on C with slow filter movement; call it after every voice() line.

        level  - [(t, gain)] automation; it ducks itself under each voice-over line.
        cutoff - [(t, Hz)] low-pass automation; open it (up to ~1700 Hz) where the picture rushes,
                 that carries the motion instead of a whoosh.
        third  - optional [(t, amount)]: the major third joins when the lockup lands (resolution).
        norm   - (start, end) seconds used to level the drone; default skips 3 s at both ends.
        """
        time, N = self.time, self.N
        lv = self.ramp(level)
        cut = self.ramp(cutoff)
        cut = cut * (1 + 0.15 * np.sin(2 * np.pi * time / 7.0))
        duck = np.ones(N)
        for a, b in self.vo_windows:
            duck = np.minimum(duck, np.interp(time, [a - 0.2, a, b, b + 0.35], [1, 0.55, 0.55, 1], left=1, right=1))
        lv = lv * duck

        out = np.zeros((2, N))
        notes = [(65.41, 0.55), (98.0, 0.38), (130.81, 0.3), (196.0, 0.17), (261.63, 0.07)]
        for f, amp in notes:
            for det, pan in ((-7, -0.6), (0, 0.0), (6, 0.6)):
                ff = f * 2 ** (det / 1200)
                voice = np.zeros(N)
                for h in range(1, 60):
                    fh = ff * h
                    if fh > 3200:
                        break
                    w = amp / h / (1 + (fh / cut) ** 4)
                    voice += w * np.sin(2 * np.pi * fh * time + self.rng.uniform(0, 6.28))
                gl, gr = np.cos((pan + 1) * np.pi / 4), np.sin((pan + 1) * np.pi / 4)
                out[0] += voice * gl
                out[1] += voice * gr
        if third:
            th = self.ramp(third)
            for f, amp in ((164.81, 0.14), (329.63, 0.07), (659.26, 0.025)):
                v = sum(amp / h * np.sin(2 * np.pi * f * h * time) for h in (1, 2, 3))
                out += v * th
        out *= lv
        a, b = norm or (3.0, self.duration - 3.0)
        out /= np.sqrt((out[:, int(a * SR):int(b * SR)] ** 2).mean()) + 1e-9
        self.buses["drone"] = out * 10 ** (db / 20)

    # ---------------- room and output ----------------

    def _reverb(self, x, decay=0.45, length=1.6, wet=0.22):
        n = int(length * SR)
        t = np.arange(n) / SR
        out = np.zeros_like(x)
        size = 1 << int(np.ceil(np.log2(self.N + n)))
        for ch in range(2):
            ir = self.rng.standard_normal(n) * np.exp(-t / decay)
            ir = np.convolve(ir, np.ones(6) / 6, "same")
            ir /= np.sqrt((ir ** 2).sum())
            y = np.fft.irfft(np.fft.rfft(x[ch], size) * np.fft.rfft(ir, size), size)[:self.N]
            out[ch] = x[ch] + wet * y
        return out

    def _write(self, path, x):
        x = np.clip(x, -1, 1)
        pcm = (x.T * 32767).astype("<i2").tobytes()
        with wave.open(path, "wb") as w:
            w.setnchannels(2)
            w.setsampwidth(2)
            w.setframerate(SR)
            w.writeframes(pcm)

    def finish(self, out_dir):
        """Room on the effects (never on the voice), then stems and mix-raw.wav for master.sh."""
        self.buses["sfx"] = self._reverb(self.buses["sfx"])
        os.makedirs(out_dir, exist_ok=True)
        b = self.buses
        mix = b["drone"] + b["sfx"] * 0.9 + b["boom"] * 0.55 + b["vo"]
        for k in b:
            self._write(os.path.join(out_dir, f"stem-{k}.wav"), b[k] / max(1.0, np.abs(b[k]).max()))
        self._write(os.path.join(out_dir, "mix-raw.wav"), mix / max(1.0, np.abs(mix).max() / 0.95))
        print("vo windows", [(round(a, 2), round(c, 2)) for a, c in self.vo_windows])
        print("peak raw", np.abs(mix).max())
