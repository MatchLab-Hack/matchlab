# research/ - training data plan from the Tavily research swarm (2 Dec 2026)

- `DATA_PLAN.md`: verified report: usable datasets with download commands and leak checks against TREC CT 2022, Nemotron synthetic-augmentation plan, ranked training recipes, precedents for the pitch, NVIDIA and EU angles, and what not to use (leaks, licences, DUAs).
- `scripts/build_2023.py`: TREC CT 2023 (araag2 `2023_processed` parquet) to MatchLab training rows, same schema as `training/common/build_data.py`; drops the 300 eval NCT ids and never loads 2022 configs.
- `scripts/leak.py`: text-overlap leak test (13-word / 8-word shingles plus vocabulary overlap) of candidate patient texts against the 50 TREC CT 2022 topics.

Headline actions: raise TREC 2021 sampling (`build_data.py --per-label 60`), add TREC 2023 at no more than 30% of the mix, LoRA lr 1e-4, r16, alpha 32, about 1 epoch. Do not use Panacea TrialInstruct: its rationales for labels 0 and 1 argue for the wrong class.
