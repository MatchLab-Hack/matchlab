# MatchLab pitch deck

The pitch we present is the app route `/pitch` (`app/pitch/`): 9 slides in the landing's design tokens and fonts, with a "Live demo" button into `/agent?from=pitch`.
This folder is the static backup copy of the deck.

Static, self-contained HTML deck: 12 slides, 16:9 at 1920x1080, one slide per jury criterion plus the story slides.
No CDN, no build step, no network calls: `index.html`, `deck.css`, `deck.js` and `assets/` are everything.

## Present

Open `index.html` in a browser (or the hosted URL once the captain approves it), then press F for fullscreen.

| Key | Action |
|---|---|
| Right, Space, Enter, PageDown, click right two thirds | next slide |
| Left, Backspace, PageUp, click left third | previous slide |
| Home / End | first / last slide |
| N | speaker notes (the 5-minute script, with timings) |
| F | fullscreen |
| R | replay the current slide's animation |
| `#5` in the URL | jump to slide 5 |

`prefers-reduced-motion` shows every slide in its final state without movement.

## Slides and criteria

| # | Slide | Criterion |
|---|---|---|
| 1 | Hook: Anna (fictional example patient), 80% miss recruitment, time saved | - |
| 2 | Problem and market | Problem and company potential, 20% |
| 3 | Introducing MatchLab, product on a tilted glass panel | Product and user value, 25% |
| 4 | Live demo, three steps | Demo clarity, 10% |
| 5 | Orb architecture: Super VL reads and orchestrates, Super judges | Technical execution and Token Factory use, 20% |
| 6 | TREC CT 2022 leaderboard, counting pills | Measurable model advantage, 20% |
| 7 | Why open models (YC RFS quotes) | - |
| 8 | Business model | Company potential |
| 9 | Competition | - |
| 10 | Responsible design | Responsible design, 5% |
| 11 | Roadmap | - |
| 12 | Lockup and ask | - |

## Where the content comes from

- Eval numbers: `public/eval/bench.json` (fair protocol: 300 TREC CT 2022 pairs, same prompt and schema for every model, macro-F1 with 95% CIs and significance tests); the rows live in `deck.js` (`EVAL`).
- Time saved (slide 1): a measured 50-patient batch on production (145 s, $0.25) against Beck et al. 2020 (about 1 hour by hand).
- Demo trials on slide 5: a real result from the live agent chat (demo patient 3), in `deck.js` (`TRIALS`).
- Screenshots in `assets/shots/`: the production app at 1920x1080 (Super VL document intake, result page, agent chat), demo data only.
- Icons in `assets/icons/`: generated for this deck (Codex image_gen), no third-party marks.
- Logo bar on slide 5: the landing's official files, unmodified, nominative use only; sources and terms in `assets/logos/SOURCES.md`.
- Fonts: Cal Sans (SIL Open Font License, `assets/fonts/OFL.txt`).

Open placeholders are marked `TODO` on the slide itself and in the notes; search for `TODO` before presenting.

## Deploy (only after the captain's go)

Not deployed yet.
A separate static Cloudflare Pages project with a neutral name keeps the app untouched:

```bash
npx wrangler pages project create matchlab-deck --production-branch main
npx wrangler pages deploy pitch/deck --project-name matchlab-deck --branch main --commit-dirty=true
```

The deck is then at `https://matchlab-deck.pages.dev`.
Check it in a private window before sharing the link.
