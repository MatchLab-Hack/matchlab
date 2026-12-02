# MatchLab demo video

A motion-graphics demo of MatchLab, 1920 x 1080, 30 fps, about 82 s, English voice-over.
It is a HyperFrames project: `index.html` is the whole composition, rendered frame by frame from one paused GSAP timeline.

## Story

One fictional example patient runs through the whole video: Anna, 58, diffuse-type gastric adenocarcinoma.
Her referral letter is synthetic and says so on the page.

| Time (s) | On screen | Voice-over |
| --- | --- | --- |
| 0.0 - 8.4 | Anna's card ("Fictional example patient"), a nearby trial, the link breaks, "Never screened" | "Anna, fifty-eight, has stomach cancer. A trial nearby could have helped her. Nobody screened her record." |
| 8.4 - 12.0 | Pill with ten dots, eight go dark, source line (PMC7673977) | "Eighty percent of trials miss their recruitment target." |
| 12.0 - 17.6 | Criteria chips pile up | "Nurses still screen every patient by hand." |
| 17.6 - 20.3 | Blue light, the two rings draw, glass app tile, cursor tap, dive | "Introducing MatchLab." |
| 20.3 - 30.2 | Tilted glass panel: Anna's letter, shutter tap, green scan, the summary Super VL wrote on production, name and record blacked out | "Snap a photo of the doctor's letter. Nemotron 3.5 Super VL reads it. Personal data removed from the text before matching." |
| 30.2 - 36.5 | Green orchestrator orb fans specialist orbs out to Anna's six real trials and back; eligible, please check, not relevant | "Super VL reads and orchestrates. Super judges every trial." |
| 36.5 - 41.5 | Anna's real result screen, evidence note, trial card and quoted criterion float out | "Every criterion checked, with quoted evidence." |
| 41.5 - 47.2 | Ask MatchLab: typed question, cursor tap, real cited answer | "Ask MatchLab why." |
| 47.2 - 52.8 | Real agent chat for Anna (three panes, live trace) | "Chat with the agents, and watch them work." |
| 52.8 - 58.5 | Pill counts to +81%, then $0.0049 per patient | "Eighty-one percent better than no model. Half a cent per patient." |
| 58.5 - 67.9 | 50 patient dots fill, 145 s and $0.25 pills, Beck et al. 2020 source | "Fifty patients in under two and a half minutes, for twenty-five cents. Instead of about an hour of chart review." |
| 67.9 - 72.9 | Macro-F1 bars: no AI, GPT-6.2 Sol, Claude Sonnet 5.5, Claude Opus 5.5, Nemotron Super | "On par with Claude Opus, at one thirtieth of the cost." |
| 72.9 - 82.3 | White flash, lockup, URL, "Built on open models and open data" logo bar | "MatchLab. Powered by NVIDIA Nemotron on Nebius Token Factory." |

## Numbers and sources

- Accuracy: the fair-protocol benchmark (`public/eval/bench.json`, one shared protocol, 300 TREC Clinical Trials 2022 patient-trial pairs).
  Nemotron Super 120B, thinking off, direct verdict: macro-F1 0.729 (95% CI 0.675-0.787) at $0.0017 per patient.
  Claude Opus 5.5: 0.728 at $0.049 per patient (p = 1.0, on par; cost ratio about 1/30).
  Claude Sonnet 5.5 0.701, GPT-6.2 Sol 0.622, no AI (BM25) 0.403; 0.729 / 0.403 = +81%.
  0.729 is the demo configuration, not calibration-selected; the video always shows it with "demo configuration" and the /eval link, where all configurations tried are listed.
  The claim that holds either way: Nemotron is on par with Claude Opus 5.5 at about 1/30 of the cost (n = 300, 95% CI about ±5-6 points).
- Cost per patient ($0.0049) and the batch (50 patients, 145 s, $0.25): measured 50-patient production run, demo config.
- Manual review: about one hour for 50 patients (Beck et al. 2020, JCO Clin Cancer Inform, doi:10.1200/CCI.19.00079).
- Recruitment: about 80% of trials miss their enrollment target (PMC7673977).
- Model colours follow the shared palette: Nemotron green, Claude clay, GPT dark grey, no AI light grey; open models filled dot, closed models hollow dot.

## Screens

All app screens are headless captures of https://matchlab-app.pages.dev (production) at 1920 x 1080, 2x pixel density, taken on 2026-12-02.
Anna's synthetic letter (`assets/img/anna-letter.png`) was uploaded on /screen; Nemotron 3.5 Super VL read it ($0.0013, 1.5 s), MatchLab screened her, Ask MatchLab answered, and the case was opened in the agent chat.

## Logos

The closing credits reuse the landing's logo bar ("Built on open models and open data").
The files in `assets/logos/` are copied unmodified from branch `fm/hh-landing` (`public/logos/`, commit ba83da9); sources and terms are in `assets/logos/SOURCES.md`.
NVIDIA and Qwen are shown one-colour through a mask, as the landing does; Nebius and ClinicalTrials.gov keep their original colours; TREC is plain text.
Nominative use only: no partnership, sponsorship or endorsement is implied.
Icons in `assets/img/icon-*.png` were generated with Codex image_gen.

## Files

- `index.html` - composition; scene times derive from the `O`, `S`, `A`, `B`, `T`, `C`, `F` constants (opening on its own clock, the rest offset by `D0`).
- `assets/screens/` - crops of the live app.
- `assets/vo/lines.json` - the voice-over text (ElevenLabs, voice "Relaxing Rachel"); the WAV/MP3 takes are not in git.
- `sound/engine.py` - local sound synthesis (ticks, pops, clicks, chimes, sub booms, drone); `sound/build_mix.py` - the cue sheet, times mirror `index.html`.
- `scripts/master.sh` - loudness master into `assets/soundtrack.m4a`; `scripts/inspect.sh` - format, loudness and contact sheet of a render.

## Rebuild

```bash
python3 -I sound/build_mix.py && bash scripts/master.sh .
npx -y hyperframes@0.8.200 check
npx -y hyperframes@0.8.200 render --quality high --fps 30 --output renders/matchlab-demo.mp4
```

Audio takes, the mastered soundtrack and renders are kept outside git.

## Delivery

Final MP4: `matchlab-demo.mp4` in this folder (82.3 s, 1920 x 1080, 30 fps, H.264 + AAC, 46.9 MB, -14.7 LUFS, no black frames).
A copy is in the team's Google Drive under Content/MatchLab.
