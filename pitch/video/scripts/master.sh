#!/usr/bin/env bash
# Masters a demo's sound/out/mix-raw.wav into assets/soundtrack.m4a.
# Gain to a raw target, brickwall limiter, AAC 256k. The default target lands near -15 LUFS integrated
# with the peak around -1 dBFS, which is where the approved reveal sits.
# usage: master.sh [project-dir] [raw-target-LUFS, default -14.4]
set -euo pipefail

P="${1:-.}"
TARGET="${2:--14.4}"
RAW="$P/sound/out/mix-raw.wav"
OUT="$P/sound/out/mix.wav"
M4A="$P/assets/soundtrack.m4a"
[ -f "$RAW" ] || { echo "missing $RAW - run sound/build_mix.py first" >&2; exit 1; }

L=$(ffmpeg -hide_banner -nostdin -i "$RAW" -af ebur128 -f null - 2>&1 | awk '/^ +I:/{v=$2} END{print v}')
G=$(python3 -I -c "print(round($TARGET-($L),2))")
ffmpeg -v error -nostdin -y -i "$RAW" -af "volume=${G}dB,alimiter=limit=0.79:level=false" "$OUT"
read -r I PK < <(ffmpeg -hide_banner -nostdin -i "$OUT" -af ebur128=peak=true -f null - 2>&1 | awk '/^ +I:/{i=$2} /^ +Peak:/{p=$2} END{print i, p}')
ffmpeg -v error -nostdin -y -i "$OUT" -c:a aac -b:a 256k "$M4A"

echo "raw $L LUFS, gain $G dB -> $I LUFS integrated, peak $PK dBFS -> $M4A"
if ! python3 -I -c "import sys; sys.exit(0 if $PK <= -0.9 else 1)"; then
  echo "WARNING: peak above -1 dBFS; rerun with a lower target (e.g. -15.0)" >&2
fi
