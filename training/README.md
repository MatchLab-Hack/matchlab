# training/

**The TrialMatch specialist's training code lives in [`training/specialist/`](specialist/)** (moved here on 2026-12-02
from MatchLab-Hack/nemotron-training with its full history, via `git subtree`; owner: Ansor).
Teacher DeepSeek V4.1 Flash, student Qwen3-32B LoRA (NVIDIA Qwen3-Nemotron-32B-RLBFF via `from_checkpoint` where the
platform accepts it), patient split, physician-agreement filter, leak check against the shared test set.
Start with [`specialist/docs/PLAN.md`](specialist/docs/PLAN.md) (decisions, run log, job ids) and
[`specialist/docs/JOURNEY.md`](specialist/docs/JOURNEY.md) (what we learned).

- It reads the shared test set from `data/test/trec2022_300.jsonl` in this repo and never trains on it
  (`specialist/scripts/leak_check.py` must pass before any upload).
- The app's specialist slot hookup: [`specialist/docs/SPECIALIST_HOOKUP.md`](specialist/docs/SPECIALIST_HOOKUP.md).

`archive/` holds our earlier scripts and configs (T1 to T4) as roadmap only.
They are not maintained and not used by the product or the eval.

Never train on the shared test set in `data/test/` (TREC CT 2022).
