# training/

Training lives in https://github.com/MatchLab-Hack/nemotron-training (owner: Ansor).
Teacher DeepSeek-V4.1-Flash, student NVIDIA Qwen3-Nemotron-32B-RLBFF via from_checkpoint on Token Factory, patient split, gold filter.

The crew does not train and never pushes to that repo.

`archive/` holds our earlier scripts and configs (T1 to T4) as roadmap only.
They are not maintained and not used by the product or the eval.

Never train on the shared test set in `data/test/` (TREC CT 2022).
