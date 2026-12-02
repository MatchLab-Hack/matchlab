#!/usr/bin/env bash
# Quick technical check of a finished render: format, length, loudness, and a contact sheet to look at.
# usage: inspect.sh <render.mp4> [contact-sheet.jpg]   (sheet defaults to <render>-contact.jpg)
set -euo pipefail

V="${1:?usage: inspect.sh <render.mp4> [contact-sheet.jpg]}"
SHEET="${2:-${V%.*}-contact.jpg}"

ffprobe -v error -show_entries stream=codec_type,width,height,r_frame_rate:format=duration,size -of compact "$V"
ffmpeg -hide_banner -nostdin -i "$V" -af ebur128=peak=true -f null - 2>&1 | awk '/^ +I:/{i=$2} /^ +Peak:/{p=$2} END{print "loudness " i " LUFS, peak " p " dBFS"}'
# one frame per second, 10 x 2 tiles: enough to see every scene of a 20 s demo
ffmpeg -v error -nostdin -y -i "$V" -vf "fps=1,scale=216:-1,tile=10x2" -frames:v 1 "$SHEET"
echo "contact sheet: $SHEET"
