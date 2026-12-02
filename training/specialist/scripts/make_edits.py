"""One-fact edits: counterfactual training pairs written and verified by DeepSeek.

  python scripts/make_edits.py --limit 5 --budget 0.5                 # smoke run
  python scripts/make_edits.py --limit 900 --budget 12 --concurrency 16

Source pairs: blind DeepSeek teacher answers on 2021 training pairs that are verified eligible
(gold == eligible and the teacher agreed). Trials in matchlab300, pairs_test or pairs_shared are skipped.

Per source, a deterministic plan (seeded) picks an edit type and a target criterion:
  to_excluded      make the patient fail inclusion Ik or meet exclusion Ek (checkable ones first:
                   age, sex, a lab threshold, a date inside a window)
  to_not_relevant  near-miss diagnosis: the target condition is replaced by a nearby one
  stays_eligible   (~25%) a mention that looks excluding but is not (outside the window, denied,
                   family history only)
Two DeepSeek calls per source, both by DeepSeek (no training text is written by hand or by Claude):
  1. edit    (thinking off): returns the full edited note with one minimal edit + intended label as JSON
  2. verify  (thinking on, blind): TEACHER_SYSTEM + user_message(edited note, trial), no hint
Kept only if the blind verdict gives the intended label, validate() passes, the deciding criterion has the
intended verdict, age/sex edits check out in code, the edit is small (difflib) and it is not a near-duplicate.

Output: data/runs/edits_train.jsonl in the run-file schema (year, topic, nct_id, gold, valid, match, output)
plus source="edit", edit_type, deciding, kind, orig_topic and the edited note ("note").
topic is "<orig>-e<k>", so per-patient grouping keeps edits of one patient together and apart from the original.
Every response is stored in data/cache/responses.sqlite (keys prefixed "edit"/"verify"), so reruns are free.
"""
import argparse
import asyncio
import collections
import difflib
import hashlib
import json
import os
import random
import re
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from scripts.run_model import PRICES, Cache, Meter  # noqa: E402
from trialmatch import testsets  # noqa: E402
from trialmatch.core import (TEACHER_SYSTEM, parse_output, render_trial,  # noqa: E402
                             user_message, validate)

MODEL = "deepseek-ai/DeepSeek-V4.1-Flash-1017-fast"
# The -fast tier is not in run_model.PRICES; estimate it at 2x the base Flash price until confirmed.
PRICES.setdefault(MODEL, tuple(2 * x for x in PRICES["deepseek-ai/DeepSeek-V4.1-Flash-1017"]))

EDIT_TYPES = ("to_excluded", "to_not_relevant", "stays_eligible")
TARGET_LABEL = {"to_excluded": "excluded", "to_not_relevant": "not_relevant", "stays_eligible": "eligible"}
FALLBACK = "deepseek-ai/DeepSeek-V4.1-Flash-1017"
MAX_CHANGED_SENTENCES = 2
MAX_CHANGED_CHARS = 450

# ------------------------------------------------------------------ criterion kinds
_KINDS = (
    ("age", re.compile(r"\b(age[sd]?|years? (old|of age)|y/?o)\b", re.I)),
    ("sex", re.compile(r"\b(male|female|men|women|man|woman|pregnan\w*|postmenopausal)\b", re.I)),
    ("lab", re.compile(r"([<>≤≥]=?\s*\d|\d+(\.\d+)?\s*(mg|g/dl|mmol|µmol|umol|mm\s*hg|%|x\s*10|/mm3|/l|iu|u/l)\b)", re.I)),
    ("window", re.compile(r"\b(within|past|last|prior|previous|preceding)\s+(\d+|one|two|three|six|twelve)\s*(day|week|month|year)s?\b", re.I)),
)
CHECKABLE = ("age", "sex", "lab", "window")


def kind_of(text):
    for name, rx in _KINDS:
        if rx.search(text or ""):
            return name
    return "other"


# ------------------------------------------------------------------ planning
def plan_for(src, trial, seed=0):
    """Deterministic plan for one source pair: edit type, deciding criterion, its text and kind."""
    rng = random.Random(f"{seed}|{src['year']}|{src['topic']}|{src['nct_id']}")
    verdicts = {c.get("id"): c.get("v") for c in (src.get("output") or {}).get("criteria", [])}
    inc = [(f"I{i+1}", t) for i, t in enumerate(trial["inclusion"]) if verdicts.get(f"I{i+1}") == "met"]
    exc = [(f"E{i+1}", t) for i, t in enumerate(trial["exclusion"])
           if verdicts.get(f"E{i+1}") in ("not_met", "unknown")]
    r = rng.random()
    etype = "stays_eligible" if r < 0.25 else "to_not_relevant" if r < 0.45 else "to_excluded"
    if etype == "stays_eligible" and not exc:
        etype = "to_not_relevant"
    if etype == "to_excluded" and not (inc or exc):
        etype = "to_not_relevant"

    def pick(cands):
        checkable = [c for c in cands if kind_of(c[1]) in CHECKABLE]
        return rng.choice(checkable or cands)

    if etype == "to_not_relevant":
        return {"edit_type": etype, "deciding": "relevant", "criterion": "the trial's target condition: " +
                (", ".join(trial["conditions"]) or trial["title"]), "kind": "diagnosis", "how": "near_miss_diagnosis"}
    if etype == "stays_eligible":
        cid, text = pick(exc)
        kind = kind_of(text)
        how = "outside_window" if kind == "window" else rng.choice(("denied", "family_history", "resolved_long_ago"))
        return {"edit_type": etype, "deciding": cid, "criterion": text, "kind": kind, "how": how}
    # to_excluded: checkable criteria from either side first, then any
    pool = [("fail_inclusion", c) for c in inc] + [("meet_exclusion", c) for c in exc]
    checkable = [p for p in pool if kind_of(p[1][1]) in CHECKABLE]
    how, (cid, text) = rng.choice(checkable or pool)
    return {"edit_type": etype, "deciding": cid, "criterion": text, "kind": kind_of(text), "how": how}


def select_sources(rows, trials, banned_ncts, limit, seed=0, per_trial=2):
    """Verified-eligible 2021 pairs, spread across patients (round robin) and trials (cap per trial)."""
    ok = [r for r in rows if r.get("year") == "2021" and r.get("gold") == "eligible" and r.get("match")
          and r.get("valid") and r["nct_id"] in trials and r["nct_id"] not in banned_ncts]
    by_pt = collections.defaultdict(list)
    for r in sorted(ok, key=lambda r: (r["topic"], r["nct_id"])):
        by_pt[r["topic"]].append(r)
    rng = random.Random(seed)
    for v in by_pt.values():
        rng.shuffle(v)
    order = sorted(by_pt)
    rng.shuffle(order)
    out, used = [], collections.Counter()
    while any(by_pt.values()) and (not limit or len(out) < limit):
        for t in order:
            while by_pt[t]:
                r = by_pt[t].pop()
                if used[r["nct_id"]] < per_trial:
                    used[r["nct_id"]] += 1
                    out.append(r)
                    break
            if limit and len(out) >= limit:
                break
    return out


# ------------------------------------------------------------------ prompts (abstract: no example notes or answers)
EDIT_SYSTEM = """You create counterfactual test cases for clinical trial screening.
You get a real patient note, a clinical trial with numbered criteria, and an edit plan.
Rewrite the note with ONE minimal, realistic, clinically coherent edit so the intended screening outcome holds:
- change or add at most two sentences; keep every other sentence word for word;
- match the note's style, tense, abbreviations and level of detail;
- the edit must be the decisive fact for the named criterion and must not change any other criterion's verdict;
- do not mention the trial, screening or eligibility in the note.
Edit kinds:
- fail_inclusion: the patient clearly no longer satisfies the named inclusion criterion (for age or sex change the stated age or sex consistently everywhere it appears; for a lab threshold give a value on the wrong side; for a time window put the event inside or outside it as needed).
- meet_exclusion: the note now clearly states a fact that satisfies the named exclusion criterion.
- near_miss_diagnosis: the patient no longer has the trial's target condition; replace it with a nearby, plausible condition that a careless screener could confuse with it, and adjust only the sentence(s) that state it.
- outside_window / denied / family_history / resolved_long_ago: add a mention that looks related to the named exclusion criterion but does NOT satisfy it (the event falls outside its time window, the patient denies it, only a relative has it, or it resolved long before any window). The patient must stay eligible.
Reply with JSON only:
{"edited_note": "<full edited note>", "label": "eligible|excluded|not_relevant", "deciding": "<criterion id or relevant>", "changed": "<the edited or added sentence(s) only>"}"""


def edit_messages(note, trial, plan):
    want = TARGET_LABEL[plan["edit_type"]]
    user = (f"PATIENT NOTE:\n{note.strip()}\n\n{render_trial(trial)}\n\nEDIT PLAN:\n"
            f"edit kind: {plan['how']}\ncriterion: {plan['deciding']} ({plan['criterion']})\n"
            f"intended label after the edit: {want}\ndeciding: {plan['deciding']}")
    return [{"role": "system", "content": EDIT_SYSTEM}, {"role": "user", "content": user}]


# ------------------------------------------------------------------ code checks
_AGE = re.compile(r"\b(\d{1,3})[- ]?(?:year|yr|y/?o\b|-y-o)", re.I)
_FEM = re.compile(r"\b(woman|female|girl|lady|she|her|mrs|ms)\b", re.I)
_MAL = re.compile(r"\b(man|male|boy|gentleman|he|his|him|mr)\b", re.I)


def parse_age(note):
    m = _AGE.search(note or "")
    return int(m.group(1)) if m else None


def parse_sex(note):
    f, m = len(_FEM.findall(note or "")), len(_MAL.findall(note or ""))
    return "Female" if f > m else "Male" if m > f else None


def _limit(s):
    m = re.match(r"\s*(\d+)\s*(year|month|week|day)", s or "", re.I)
    if not m:
        return None
    return int(m.group(1)) / {"year": 1, "month": 12, "week": 52, "day": 365}[m.group(2).lower()]


def fits_trial(age, sex, trial):
    """None if unknown; else whether age and sex fit the trial's header limits."""
    lo, hi = _limit(trial.get("min_age")), _limit(trial.get("max_age"))
    ok = True
    if age is not None:
        ok &= (lo is None or age >= lo) and (hi is None or age <= hi)
    if sex and trial.get("sex") in ("Male", "Female"):
        ok &= sex == trial["sex"]
    return ok


def demographic_check(orig, edited, trial, plan):
    """Age/sex sanity in code. Returns (ok, reason)."""
    a0, a1, s0, s1 = parse_age(orig), parse_age(edited), parse_sex(orig), parse_sex(edited)
    if plan["edit_type"] == "to_excluded" and plan["kind"] in ("age", "sex"):
        if plan["kind"] == "age" and plan["how"] == "fail_inclusion":
            if a1 is None or a1 == a0:
                return False, "age_not_changed"
            lo, hi = _limit(trial.get("min_age")), _limit(trial.get("max_age"))
            if (lo or hi) and fits_trial(a1, None, trial) and not re.search(r"\d", plan["criterion"]):
                return False, "age_still_in_range"
        if plan["kind"] == "sex" and plan["how"] == "fail_inclusion" and s1 == s0 and a1 == a0:
            return False, "sex_not_changed"
        return True, "ok"
    # every other edit must keep the demographics untouched
    if a0 is not None and a1 != a0:
        return False, "age_changed"
    if s0 is not None and s1 != s0:
        return False, "sex_changed"
    return True, "ok"


_SENT = re.compile(r"(?<=[.!?])\s+")


def sentences(text):
    return [s.strip() for s in _SENT.split(" ".join((text or "").split())) if s.strip()]


def edit_size(orig, edited):
    """(changed sentences on the edited side, changed characters) via difflib."""
    a, b = sentences(orig), sentences(edited)
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    n_sent, n_chars = 0, 0
    for op, i1, i2, j1, j2 in sm.get_opcodes():
        if op == "equal":
            continue
        n_sent += max(i2 - i1, j2 - j1)
        x, y = " ".join(a[i1:i2]), " ".join(b[j1:j2])
        cm = difflib.SequenceMatcher(a=x, b=y, autojunk=False)
        n_chars += sum(max(i2_ - i1_, j2_ - j1_) for op_, i1_, i2_, j1_, j2_ in cm.get_opcodes() if op_ != "equal")
    return n_sent, n_chars


def small_edit(orig, edited, max_sent=MAX_CHANGED_SENTENCES, max_chars=MAX_CHANGED_CHARS):
    if not edited or not edited.strip():
        return False, "empty"
    n_sent, n_chars = edit_size(orig, edited)
    if n_sent == 0:
        return False, "no_change"
    if n_sent > max_sent:
        return False, f"too_many_sentences({n_sent})"
    if n_chars > max_chars:
        return False, f"too_many_chars({n_chars})"
    return True, "ok"


def changed_text(orig, edited):
    a, b = sentences(orig), sentences(edited)
    sm = difflib.SequenceMatcher(a=a, b=b, autojunk=False)
    return " ".join(" ".join(b[j1:j2]) for op, i1, i2, j1, j2 in sm.get_opcodes() if op != "equal")


def dedup_key(row):
    return row["nct_id"], " ".join(re.findall(r"\w+", changed_text(row["orig_note"], row["note"]).lower()))


def drop_near_duplicates(rows):
    seen, out = set(), []
    for r in rows:
        k = dedup_key(r)
        if k in seen:
            continue
        seen.add(k)
        out.append(r)
    return out


def verdict_ok(obj, plan):
    """The blind verdict on the deciding criterion must match the intent."""
    want = TARGET_LABEL[plan["edit_type"]]
    if obj.get("label") != want:
        return False, f"label {obj.get('label')} != {want}"
    if plan["edit_type"] == "to_not_relevant":
        return (obj.get("relevant") is False), "relevant_not_false"
    v = {c.get("id"): c.get("v") for c in obj.get("criteria", [])}.get(plan["deciding"])
    if plan["edit_type"] == "to_excluded":
        need = "not_met" if plan["deciding"].startswith("I") else "met"
        return v == need, f"deciding {plan['deciding']}={v}, want {need}"
    return v != "met", f"deciding {plan['deciding']}={v}"  # stays_eligible: label already eligible


def make_row(src, plan, k, note, obj, orig_note):
    return {"split": "train", "year": src["year"], "topic": f"{src['topic']}-e{k}", "nct_id": src["nct_id"],
            "gold": TARGET_LABEL[plan["edit_type"]], "valid": True, "match": True,
            "pred": obj["label"], "output": obj, "source": "edit", "edit_type": plan["edit_type"],
            "edit_how": plan["how"], "kind": plan["kind"], "deciding": plan["deciding"],
            "orig_topic": src["topic"], "note": note, "orig_note": orig_note}


# ------------------------------------------------------------------ pipeline
def load_env(root):
    for line in (root / ".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


def banned_trials(root, testset_path=None):
    banned = set()
    for name in ("pairs_test.jsonl", "pairs_shared.jsonl"):
        p = root / "data" / name
        if p.exists():
            banned |= {json.loads(l)["nct_id"] for l in open(p) if l.strip()}
    path = testset_path or (root / "data/cache/trec2022_300.jsonl")
    banned |= {r["nct_id"] for r in testsets.read_rows(path)}
    return banned


class Runner:
    """Cached chat calls. Tries the -fast model first; on a provider error (e.g. 529 overloaded) falls back to the
    base Flash model. Each model has its own cache key and price meter; the budget covers both."""

    def __init__(self, client, cache, budget, concurrency, models=(MODEL, FALLBACK)):
        self.client, self.cache, self.models = client, cache, [m for m in models if m]
        self.meters = {m: Meter(m, budget) for m in self.models}
        self.budget, self.cached_hits, self.fallbacks = budget, 0, 0
        self.sem = asyncio.Semaphore(concurrency)

    @property
    def usd(self):
        return sum(m.usd for m in self.meters.values())

    def over(self):
        return self.usd >= self.budget

    def key(self, tag, model, messages, temperature, extra, max_tokens):
        return hashlib.sha256(json.dumps([tag, model, messages, temperature, extra, max_tokens]).encode()).hexdigest()

    async def chat(self, tag, messages, thinking, temperature, max_tokens):
        extra = {"chat_template_kwargs": {"thinking": thinking, "enable_thinking": thinking}}
        for model in self.models:  # a cached answer from any model is free
            hit = self.cache.get(self.key(tag, model, messages, temperature, extra, max_tokens))
            if hit is not None:
                self.cached_hits += 1
                return hit
        err = None
        for i, model in enumerate(self.models):
            if self.over():
                return None
            try:
                async with self.sem:
                    t = time.time()
                    r = await self.client.chat.completions.create(
                        model=model, temperature=temperature, max_tokens=max_tokens,
                        messages=messages, extra_body=extra)
            except Exception as e:  # overloaded / server error: try the next model
                err = e
                continue
            hit = {"content": r.choices[0].message.content or "", "finish": r.choices[0].finish_reason,
                   "usage": r.usage.model_dump() if r.usage else {}, "latency": time.time() - t, "model": model}
            self.cache.put(self.key(tag, model, messages, temperature, extra, max_tokens), hit)
            self.meters[model].add(hit["usage"])
            self.fallbacks += i > 0
            return hit
        raise err

    def line(self):
        calls = sum(m.calls for m in self.meters.values())
        per = " | ".join(f"{k.split('/')[-1]}: {m.calls} calls ${m.usd:.3f}" for k, m in self.meters.items())
        return f"${self.usd:.3f} | api calls {calls} ({per}) | disk-cache hits {self.cached_hits} | ~${self.usd / max(1, calls):.4f}/call"


async def process(runner, src, k, plan, trial, orig_note):
    """Returns (row or None, reason)."""
    hit = await runner.chat("edit", edit_messages(orig_note, trial, plan), False, 0.7, 4000)
    if hit is None:
        return None, "budget"
    e = parse_output(hit["content"])
    if not e or not isinstance(e.get("edited_note"), str):
        return None, "edit_unparseable"
    note = e["edited_note"].strip()
    if e.get("label") != TARGET_LABEL[plan["edit_type"]] or str(e.get("deciding")) != plan["deciding"]:
        return None, "edit_disagrees_with_plan"
    ok, why = small_edit(orig_note, note)
    if not ok:
        return None, f"size:{why.split('(')[0]}"
    ok, why = demographic_check(orig_note, note, trial, plan)
    if not ok:
        return None, f"demo:{why}"
    vmsgs = [{"role": "system", "content": TEACHER_SYSTEM}, {"role": "user", "content": user_message(note, trial)}]
    hit = await runner.chat("verify", vmsgs, True, 0.3, 8000)
    if hit is None:
        return None, "budget"
    obj = parse_output(hit["content"])
    ok, why = validate(obj, trial)
    if not ok:
        return None, f"verify_invalid:{why}"
    ok, why = verdict_ok(obj, plan)
    if not ok:
        return None, "verify_" + ("label" if why.startswith("label") else "deciding")
    return make_row(src, plan, k, note, obj, orig_note), "kept"


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--root", default=str(ROOT), help="checkout holding data/ and .env (default: this repo)")
    ap.add_argument("--run", default="data/runs/teacherfin_train.jsonl")
    ap.add_argument("--out", default="data/runs/edits_train.jsonl")
    ap.add_argument("--testset-path", help="local trec2022_300.jsonl (default: data/cache copy)")
    ap.add_argument("--model", default=MODEL)
    ap.add_argument("--fallback-model", default=FALLBACK, help="used when --model errors (e.g. 529); '' to disable")
    ap.add_argument("--base-url", default="https://api.tokenfactory.nebius.com/v1/")
    ap.add_argument("--limit", type=int, default=0, help="number of source pairs to try")
    ap.add_argument("--per-trial", type=int, default=2)
    ap.add_argument("--concurrency", type=int, default=16)
    ap.add_argument("--budget", type=float, default=5.0, help="hard stop in USD for this run")
    ap.add_argument("--seed", type=int, default=0)
    a = ap.parse_args()

    root = Path(a.root)
    from openai import AsyncOpenAI
    load_env(root)
    client = AsyncOpenAI(base_url=a.base_url, api_key=os.environ["NEBIUS_API_KEY"], timeout=300, max_retries=1)
    trials = {json.loads(l)["nct_id"]: json.loads(l) for l in open(root / "data/trials.jsonl")}
    topics = json.loads((root / "data/topics.json").read_text())
    rows = [json.loads(l) for l in open(root / a.run)]
    srcs = select_sources(rows, trials, banned_trials(root, a.testset_path), a.limit, a.seed, a.per_trial)
    print(f"sources: {len(srcs)} from {len({s['topic'] for s in srcs})} patients, {len({s['nct_id'] for s in srcs})} trials")

    runner = Runner(client, Cache(root / "data/cache/responses.sqlite"), a.budget, a.concurrency,
                    (a.model, a.fallback_model))
    k_of = collections.Counter()
    jobs = []
    for s in srcs:
        k_of[s["topic"]] += 1
        jobs.append((s, k_of[s["topic"]], plan_for(s, trials[s["nct_id"]], a.seed)))
    t0 = time.time()
    reasons, plans_ct = collections.Counter(), collections.Counter(p["edit_type"] for _, _, p in jobs)

    async def one(s, k, p):
        try:
            return await process(runner, s, k, p, trials[s["nct_id"]], topics[s["year"]][s["topic"]])
        except Exception as e:  # keep going; record the failure
            return None, f"error:{type(e).__name__}:{str(e)[:60]}"

    results = await asyncio.gather(*(one(*j) for j in jobs))
    kept = []
    for (s, k, p), (row, why) in zip(jobs, results):
        reasons[why] += 1
        if row:
            kept.append(row)
    before = len(kept)
    kept = drop_near_duplicates(kept)
    reasons["near_duplicate"] += before - len(kept)
    reasons["kept"] -= before - len(kept)
    out = root / a.out
    out.parent.mkdir(parents=True, exist_ok=True)
    with open(out, "w") as f:
        for r in kept:
            r = {k: v for k, v in r.items() if k != "orig_note"}
            f.write(json.dumps(r, ensure_ascii=False) + "\n")
    by_type = collections.Counter(r["edit_type"] for r in kept)
    print(f"\nDONE: kept {len(kept)}/{len(jobs)} ({len(kept) / max(1, len(jobs)):.0%}) | planned {dict(plans_ct)} | kept {dict(by_type)}")
    print("reasons:", dict(reasons))
    print("cost:", runner.line(), f"| fallbacks {runner.fallbacks} | wall {time.time() - t0:.0f}s | saved {out}")
    if runner.over():
        print(f"STOPPED AT BUDGET ${a.budget}")


if __name__ == "__main__":
    asyncio.run(main())
