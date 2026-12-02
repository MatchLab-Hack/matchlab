"""Self-check for eval/baselines.py scoring: python eval/test_baselines.py"""
import os, sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from baselines import pctl, scores  # noqa: E402

g = ["eligible", "eligible", "excluded", "excluded", "not_relevant", "not_relevant"]
p = ["eligible", None, "eligible", "excluded", "not_relevant", "excluded"]
acc, mf1, per, _ = scores(g, p)
assert acc == 0.5, acc
# eligible: tp1 fp1 fn1 -> f1 .5; excluded: tp1 fp1 fn1 -> .5; not_relevant: tp1 fp0 fn1 -> .6667 (None counts as wrong, no class)
assert abs(mf1 - (0.5 + 0.5 + 0.6667) / 3) < 1e-4, mf1
assert per["not_relevant"] == {"precision": 1.0, "recall": 0.5, "f1": 0.6667}, per
assert pctl([1, 2, 3, 4], 50) == 2 and pctl([1, 2, 3, 4], 95) == 4 and pctl([], 50) is None
print("ok")
