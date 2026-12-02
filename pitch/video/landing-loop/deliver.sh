#!/bin/zsh
# Render the live-recording loop and encode the landing + pitch files.
# Usage: deliver.sh <tag>
set -e
L=/Users/batu/.firstmate-secondmate-hackathon/data/hh-video/loop
J=$L/live
O=$L/out-$1
mkdir -p $O
( cd $J && npx -y hyperframes@0.8.200 render --quality high --fps 30 --output $O/master.mp4 > $O/render.log 2>&1 )
# landing: 1600 wide, silent, small
ffmpeg -nostdin -v error -y -i $O/master.mp4 -an -vf "scale=1600:-2:flags=lanczos" -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -profile:v high -movflags +faststart $O/demo-loop.mp4
ffmpeg -nostdin -v error -y -i $O/master.mp4 -an -vf "scale=1600:-2:flags=lanczos" -c:v libvpx-vp9 -b:v 0 -crf 42 -row-mt 1 -deadline good -cpu-used 2 $O/demo-loop.webm
# pitch: 1080p, higher quality, silent
ffmpeg -nostdin -v error -y -i $O/master.mp4 -an -c:v libx264 -preset slow -crf 20 -pix_fmt yuv420p -movflags +faststart $O/landing-loop-1080p.mp4
# poster: first result frame
T=$(python3 -I -c "import json,re;s=open('$J/cues.js').read();print(json.loads(s[s.index('{'):s.rindex('}')+1])['result']+0.6)")
ffmpeg -nostdin -v error -y -ss $T -i $O/master.mp4 -frames:v 1 -vf "scale=1600:-2:flags=lanczos" -q:v 3 $O/poster.jpg
stat -f "%z %N" $O/demo-loop.mp4 $O/demo-loop.webm $O/landing-loop-1080p.mp4 $O/poster.jpg
