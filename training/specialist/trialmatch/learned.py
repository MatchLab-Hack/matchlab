"""The learned layers around a frozen Nemotron 3.5 Super VL.

Token Factory cannot change Super VL's weights, so we train what surrounds it:
  1. ExampleBank : DeepSeek-written, physician-verified worked examples, retrieved per case (BM25).
  2. rules       : instructions learned from Super VL's own mistakes (scripts/learn_rules.py).
  3. DecisionHead: a small logistic-regression head fit on physician labels that turns Super VL's
                   per-criterion verdicts into the final label (replaces hand-set thresholds).
"""
from __future__ import annotations

import json
import math
import re
from collections import Counter
from pathlib import Path

import numpy as np

from .core import LABELS, STUDENT_SYSTEM, compact, user_message

_TOK = re.compile(r"[a-z0-9]+")
STOP = set("the a an of and or to in with for on at by is are was were be been has have had not no patient patients "
           "years year old who which that this from as any other than more less within prior history".split())


def toks(s: str) -> list[str]:
    return [t for t in _TOK.findall(s.lower()) if t not in STOP and len(t) > 2]


def case_text(note: str, trial: dict) -> str:
    """What makes two cases similar: the trial's condition and population plus the patient's main problems."""
    focus = " ".join([trial["title"], " ".join(trial["conditions"])])
    return " ".join([focus, focus, focus, " ".join(trial["inclusion"][:3]), note[:300]])


# ---------------------------------------------------------------- 1. example bank
class ExampleBank:
    def __init__(self, rows: list[dict]):
        self.rows = rows
        self.docs = [Counter(toks(r["key"])) for r in rows]
        self.len = [sum(d.values()) for d in self.docs]
        self.avg = sum(self.len) / max(1, len(self.len))
        df = Counter(t for d in self.docs for t in d)
        n = len(self.docs)
        self.idf = {t: math.log(1 + (n - c + 0.5) / (c + 0.5)) for t, c in df.items()}

    @classmethod
    def load(cls, path: Path) -> "ExampleBank":
        return cls([json.loads(l) for l in open(path)])

    def search(self, note: str, trial: dict, k: int, exclude_topic: tuple | None = None,
               balance: bool = True) -> list[dict]:
        q = Counter(toks(case_text(note, trial)))
        scored = []
        for i, d in enumerate(self.docs):
            r = self.rows[i]
            if exclude_topic and (r["year"], r["topic"]) == exclude_topic:
                continue
            if r["nct_id"] == trial["nct_id"]:
                continue
            s = 0.0
            for t, qf in q.items():
                f = d.get(t)
                if f:
                    s += self.idf[t] * f * 2.2 / (f + 1.2 * (0.25 + 0.75 * self.len[i] / self.avg))
            scored.append((s, i))
        scored.sort(reverse=True)
        out, seen = [], set()
        for _, i in scored:  # prefer different labels so the examples show contrast, not one answer
            lab = self.rows[i]["gold"]
            if balance and lab in seen and len(seen) < 3 and len(out) < k - 1:
                continue
            out.append(self.rows[i])
            seen.add(lab)
            if len(out) == k:
                break
        return out


def build_bank_rows(teacher_rows, topics, trials, max_chars=9000):
    """Keep only teacher answers that are valid and agree with the physicians; store them ready to drop into a prompt."""
    out = []
    for r in teacher_rows:
        if not (r.get("valid") and r.get("match")):
            continue
        note, trial = topics[r["year"]][r["topic"]], trials[r["nct_id"]]
        user = user_message(note, trial)
        if len(user) > max_chars:  # long examples cost more than they teach
            continue
        out.append({"year": r["year"], "topic": r["topic"], "nct_id": r["nct_id"], "gold": r["gold"],
                    "key": case_text(note, trial), "user": user, "assistant": compact(r["output"])})
    return out


def build_messages(note: str, trial: dict, rules: str = "", examples: list[dict] | None = None) -> list[dict]:
    system = STUDENT_SYSTEM + (f"\n\nLearned rules (from past mistakes):\n{rules.strip()}" if rules.strip() else "")
    msgs = [{"role": "system", "content": system}]
    for ex in examples or []:
        msgs += [{"role": "user", "content": ex["user"]}, {"role": "assistant", "content": ex["assistant"]}]
    msgs.append({"role": "user", "content": user_message(note, trial)})
    return msgs


# ---------------------------------------------------------------- 3. decision head
FEATURES = ["bias", "relevant", "said_eligible", "said_excluded", "said_not_relevant",
            "inc_not_met", "exc_met", "inc_met_frac", "inc_unknown_frac", "exc_unknown_frac", "log_n_criteria"]


def features(obj: dict | None) -> list[float]:
    if not isinstance(obj, dict):
        return [1.0] + [0.0] * (len(FEATURES) - 1)
    crit = [c for c in obj.get("criteria", []) if isinstance(c, dict)]
    inc = [c for c in crit if str(c.get("id", "")).startswith("I")]
    exc = [c for c in crit if str(c.get("id", "")).startswith("E")]
    lab = obj.get("label")
    frac = lambda xs, v: sum(c.get("v") == v for c in xs) / len(xs) if xs else 0.0  # noqa: E731
    return [1.0, float(obj.get("relevant") is True), float(lab == "eligible"), float(lab == "excluded"),
            float(lab == "not_relevant"), min(3.0, sum(c.get("v") == "not_met" for c in inc)),
            min(3.0, sum(c.get("v") == "met" for c in exc)), frac(inc, "met"), frac(inc, "unknown"),
            frac(exc, "unknown"), math.log1p(len(crit))]


class DecisionHead:
    """Multinomial logistic regression, L2-regularised, plain numpy. Small enough to port to TypeScript as JSON."""

    def __init__(self, W=None):
        self.W = np.zeros((len(FEATURES), len(LABELS))) if W is None else np.asarray(W)

    def fit(self, X, y, l2=0.05, lr=0.5, steps=3000):
        X, Y = np.asarray(X), np.eye(len(LABELS))[[LABELS.index(v) for v in y]]
        w = Y.sum(0)
        cw = (len(y) / (len(LABELS) * np.maximum(w, 1)))[None, :]  # class-balanced loss
        for _ in range(steps):
            P = self.proba(X)
            g = X.T @ ((P - Y) * cw) / len(X) + l2 * np.r_[[0], np.ones(len(FEATURES) - 1)][:, None] * self.W
            self.W -= lr * g
        return self

    def proba(self, X):
        z = np.asarray(X) @ self.W
        z -= z.max(1, keepdims=True)
        e = np.exp(z)
        return e / e.sum(1, keepdims=True)

    def predict(self, X):
        return [LABELS[i] for i in self.proba(X).argmax(1)]

    def to_json(self):
        return {"features": FEATURES, "labels": list(LABELS), "W": self.W.round(5).tolist()}
