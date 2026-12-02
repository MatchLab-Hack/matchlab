Before any work, read VISION.md and TEAM-TASKS.md completely; they are the source of truth.

# MatchLab agent rules

- One flow only. Do not add a second one.
- Folder ownership follows VISION.md and TEAM-TASKS.md. Stay in your own folders; for anything else, message the owner.
- Never break the `MatchResult` contract in `engine/` (`matchPatient(note, opts?) => Promise<MatchResult>`).
- NVIDIA Nemotron runs the live product (pre-filter and criterion check) on Nebius Token Factory.
- Never commit keys or `.env.local`. Use your own `NEBIUS_API_KEY` in `.env.local`.
- No real patient data, anywhere.
- Everything in English. The only exception is the German doctor's letter as input on `app/de`.
- Code freeze is 14:15 CET.
- Never force-push. Work on your own branch and open a PR to `main`.
- If anything conflicts with VISION.md, stop and ask the owner.
