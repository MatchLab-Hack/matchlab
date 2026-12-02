"""Edit a raw Playwright recording into the landing loop source.

Usage: python3 -I build.py <takeDir> <projDir>
Reads <takeDir>/raw.webm and marks.json; writes <projDir>/edited.mp4, first.jpg and cues.js.
Only one long wait (screening) is tightened, with a visible speed ramp; nothing else is changed.
"""
import json
import subprocess
import sys
from pathlib import Path

take, proj = Path(sys.argv[1]), Path(sys.argv[2])
proj.mkdir(parents=True, exist_ok=True)
m = json.loads((take / "marks.json").read_text())
SPEED = 4.0

a = max(0.0, m["ready"] - 0.4)
r0 = m["screen"] + 2.6          # agents fanning out stay at real speed
r1 = m["result"] - 0.9          # back to real speed just before the result lands
end = m["end"]
segs = [(a, r0, 1.0)]
if r1 - r0 > 2.0:
    segs += [(r0, r1, SPEED), (r1, end, 1.0)]
else:
    segs += [(r0, end, 1.0)]

parts, labels = [], []
for i, (s, e, sp) in enumerate(segs):
    parts.append(f"[0:v]trim=start={s:.3f}:end={e:.3f},setpts=(PTS-STARTPTS)/{sp}[v{i}]")
    labels.append(f"[v{i}]")
fc = ";".join(parts) + f";{''.join(labels)}concat=n={len(segs)}:v=1:a=0,fps=30,format=yuv420p[out]"
out = proj / "edited.mp4"
subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(take / "raw.webm"), "-filter_complex", fc, "-map", "[out]",
                "-c:v", "libx264", "-preset", "medium", "-crf", "14", str(out)], check=True)
subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(out), "-frames:v", "1", "-q:v", "2", str(proj / "first.jpg")], check=True)


def ed(t):
    """Map a raw time to the edited timeline."""
    acc = 0.0
    for s, e, sp in segs:
        if t <= e:
            return acc + max(0.0, t - s) / sp
        acc += (e - s) / sp
    return acc


dur = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", str(out)],
                           capture_output=True, text=True, check=True).stdout.strip())
cues = {k: round(ed(v), 3) for k, v in m.items() if k != "boxes"}
cues["rampStart"] = round(ed(r0), 3) if len(segs) == 3 else None
cues["rampEnd"] = round(ed(r1), 3) if len(segs) == 3 else None
cues["duration"] = round(dur, 3)
cues["speed"] = SPEED
cues["boxes"] = m.get("boxes", {})
(proj / "cues.js").write_text("window.CUES = " + json.dumps(cues, indent=2) + ";\n")
print(json.dumps({k: v for k, v in cues.items() if k != "boxes"}))
