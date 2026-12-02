# MatchLab demo video

A short motion-graphics demo of MatchLab, 1920 x 1080, 30 fps, English voice-over.
It is a HyperFrames project: `index.html` is the whole composition, rendered frame by frame from one paused GSAP timeline.

## Story

| Time (s) | On screen | Voice-over |
| --- | --- | --- |
| 0.0 - 3.4 | Pill with ten dots, eight go dark | "80% of trials miss enrollment." |
| 3.4 - 6.9 | Criteria chips pile up | "Nurses still screen every patient by hand." |
| 6.9 - 11.3 | Blue light, the two rings draw, glass app tile, cursor tap, dive | "Introducing MatchLab." |
| 11.3 - 14.3 | Tilted glass panel, synthetic referral letter in a viewfinder, shutter tap | "Snap a photo of the doctor's letter." |
| 14.3 - 18.5 | Green scan line, pseudonymized summary fills in | "Nemotron 3.5 Super VL reads it." |
| 18.5 - 21.3 | Name, date of birth and record number are blacked out, shield pill | "Personal data removed first." |
| 21.3 - 27.6 | Orchestrator orb fans specialist orbs out to six real trial cards and back, verdicts land | "One orchestrator. A specialist for every trial." |
| 27.6 - 32.9 | Real result screen from the live app, evidence note, trial card and "ask next" row float out | "Every criterion checked, with quoted evidence." |
| 32.9 - 38.6 | Ask MatchLab: typed question, cursor tap, real cited answer | "Ask MatchLab why." |
| 38.6 - 44.3 | Glass pill counts to +54%, then $0.0034 per patient | "54% better than no model." / "A third of a cent per patient." |
| 44.3 - 48.9 | Macro-F1 bars: no model, gpt-oss-120b, Nemotron Super, Nemotron Ultra | "Measured on 300 real patient-trial pairs." |
| 48.9 - 57.2 | White flash, lockup, URL | "MatchLab. Powered by NVIDIA Nemotron on Nebius Token Factory." |

Numbers come from the 300-pair TREC CT 2022 eval in `public/eval/trec.json` (macro-F1: no model 0.403, Nemotron Super 0.621, gpt-oss-120b 0.615, Nemotron Ultra 0.634; Nemotron Super $0.003422 per patient, p50 2.9 s).
Screens are headless captures of https://matchlab-app.pages.dev at 1920 x 1080 (2x pixel density), demo patient 11.
The referral letter is synthetic and says so on the page.
Icons were generated with Codex image_gen; no third-party logos or assets are used.

## Files

- `index.html` - composition; all scene times derive from the voice-over starts in the `S`, `B`, `C`, `F` constants.
- `assets/screens/` - crops of the live app.
- `assets/img/` - generated 3D icons.
- `assets/vo/lines.json` - the voice-over text (ElevenLabs, voice "Relaxing Rachel"); the WAV/MP3 takes are not in git.
- `sound/engine.py` - local sound synthesis (ticks, pops, clicks, chimes, sub booms, drone); `sound/build_mix.py` - the cue sheet, times mirror `index.html`.
- `scripts/master.sh` - loudness master into `assets/soundtrack.m4a`; `scripts/inspect.sh` - format, loudness and contact sheet of a render.

## Rebuild

```bash
python3 -I sound/build_mix.py && bash scripts/master.sh .
npx -y hyperframes@0.8.200 check
npx -y hyperframes@0.8.200 render --quality high --fps 30 --output renders/matchlab-demo.mp4
```

Audio takes, the mastered soundtrack and renders are kept outside git; see the delivery note below for the final file.

## Delivery

Final MP4: see the latest status line from the video task.
