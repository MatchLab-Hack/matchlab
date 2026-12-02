# Configs tried (all on TREC 2021 calibration, 150 pairs, 30 patients)

Model `nvidia/nemotron-3-super-120b-a12b`, thinking off, protocol A; only the system prompt changes. Exact prompts in `variants.json`, per-pair answers in `calib/<variant>.jsonl`.
Every config below was scored on 2021 only. TREC 2022 was run once, with the frozen config (`frozen.json`, committed before that run).

| Config | 2021 acc | 2021 macro-F1 | Confusion (gold rows NR/EX/EL; pred NR/EX/EL/invalid) |
|---|---|---|---|
| base (product verdict prompt, rerun) | 0.653 | 0.652 | [36,7,7,0] [8,27,15,0] [4,11,35,0] |
| order (relevance first, age/sex -> excluded) | 0.633 | 0.635 | [34,8,7,1] [9,29,12,0] [9,9,32,0] |
| order-missing (order + "missing information is not a violation") | 0.640 | 0.641 | [34,10,6,0] [4,31,15,0] [9,10,31,0] |
| order-strict (order + check specific inclusion requirements) | 0.647 | 0.647 | [37,6,7,0] [6,33,10,1] [8,15,27,0] |
| trec-defs (official TREC CT label definitions + "target condition absent -> not_relevant") | 0.593 | 0.568 | [40,2,8,0] [19,14,17,0] [12,3,35,0] |
| trec-defs-rules (trec-defs + age/sex, core inclusion, not-enough-info rules) | 0.600 | 0.600 | [37,7,6,0] [10,25,15,0] [9,11,28,2] |
| **vote3 = majority of base, order-missing, order-strict (no majority: base)** | **0.667** | **0.668** | [36,7,7,0] [4,32,14,0] [8,10,32,0] |

All 20 three-prompt majority votes over the 6 prompts were also scored offline from the stored answers (no extra calls); vote3 had the best macro-F1 (next: order-strict + trec-defs + order 0.666, base + order-missing + order 0.660).
That is a selection among 26 configs on 150 pairs: the +1.5 point gain of vote3 over base on 2021 is about 2 pairs and well inside the noise (95% CI half-width about 7 points).

Frozen: vote3. 2021 spend for all runs above: about $0.30.
