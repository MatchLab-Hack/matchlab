# MatchLab - stage checklist (one screen)

Stage computer only, no own laptop, incognito window. Live app https://matchlab-app.pages.dev, slides https://matchlab-app.pages.dev/pitch.

## 2-5 minutes before going on stage
- [ ] Open https://matchlab-app.pages.dev/agent once and run ONE example patient to warm the app (cold start about 20 s, warm about 7 s). Leave the tab open.
- [ ] Open https://matchlab-app.pages.dev/pitch in a second incognito tab, press F for fullscreen, check slide 1 shows.
- [ ] Open /eval and /screen in two more tabs (no login needed). Notifications off, volume on. Voice: [TODO: on/off per the 13:45 check; if on, test the mic once, 3-minute cap per session].
- [ ] Sample patient and the letter photo ready: the example buttons on /agent and /screen, German letter on /de. Synthetic data only.
- [ ] Backup video: pitch/video/matchlab-demo.mp4 in the repo (82 s, 1080p, with voice-over; also in the team Google Drive under Content/MatchLab) - copy it to a USB stick or open it from Drive on the stage computer, test once with sound.

## Fallback if the API or Wi-Fi is slow (switch within 10 seconds)
- Add `?demo=safe` to the URL: https://matchlab-app.pages.dev/agent?demo=safe and /screen?demo=safe. It replays recorded production responses for the demo patients and documents with their recorded latency (the flag stays for the tab; `?demo=live` switches back).
- If that fails too: play the backup video, narrate over it.

## Click order and timing (5:00 including live demo)
| Time | What is on screen | Who says what |
|---|---|---|
| 0:00-1:00 | /pitch slides 1-2: $500k per day of delay, ~80% of trials miss enrollment, nurses screen by hand | [TODO: speaker 1 - proposal: Batu] |
| 1:00-3:30 | Switch to the /agent tab: example patient or letter photo -> trials, met / violated / unclear with quoted evidence, one "unclear" follow-up question; then /screen or the batch view: 50 patients in under 2.5 minutes for 25 cents | [TODO: demo speaker + clicker - proposal: Youssef clicks, Batu narrates, or the other way round] |
| 3:30-4:30 | /pitch or /eval: 0.729 macro-F1 (demo configuration), on par with Claude Opus 5.5 at 1/30 of the cost, no model 0.403; Super VL reads and orchestrates, Super judges | [TODO: speaker - proposal: Batu] |
| 4:30-5:00 | /pitch company slides: hospital free, sponsors pay per qualified referral; ask; URL | [TODO: speaker - proposal: Ansor or Batu] |

Rules: one flow only, no new clicks off script, say "demo configuration" with 0.729, never say "cascade", never say a fine-tuned model runs in the product. Voice is speech only; Nemotron decides. Stop at 4:50 even if the slides are not finished.
