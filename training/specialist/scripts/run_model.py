"""Run a Token Factory model over a pair split: teacher generation and benchmark evaluation.

  python scripts/run_model.py --split dev --limit 60 --tag pilot_think
  python scripts/run_model.py --split train --tag teacher --retry-misses
  python scripts/run_model.py --split test --model moonshotai/Kimi-K3.1-Pro --system student --tag kimi
  python scripts/run_model.py --testset matchlab300 --model moonshotai/Kimi-K3.1-Pro --system student --tag kimi
  python scripts/run_model.py --testset matchlab300 --model nvidia/Nemotron-3.5-Super-VL --system student --fewshot 2 --rules-file data/rules.txt --tag vl_taught
  python scripts/run_model.py --split train --hint --only-misses "data/runs/teacher*_train*.jsonl" \
      --model deepseek-ai/DeepSeek-V4.1-Flash-1017-fast --tag hinted     # hard cases: teacher sees the physicians' label

--hint (training/dev splits only, never a test set) appends the physicians' label to the user message and asks the
teacher to name the deciding criterion; it has its own cache key. Rows it produces carry "hinted": true, and
build_sft.py keeps them only when they pass validate() and agree with the physicians.

--testset matchlab300 runs the shared 300-pair TREC 2022 headline set from MatchLab-Hack/matchlab
(see trialmatch/testsets.py for where the file is read from) and writes data/runs/<tag>_matchlab300.jsonl.

Caching, two layers:
  1. Disk: every response stored in data/cache/responses.sqlite keyed by the exact request,
     so re-runs and crashes cost nothing.
  2. Provider prompt cache: requests are grouped patient by patient; the first request of each
     patient warms the cache (system + patient note prefix), then that patient's trials run in parallel.
"""
import argparse
import asyncio
import collections
import hashlib
import json
import os
import random
import sqlite3
import sys
import time
from pathlib import Path

from openai import AsyncOpenAI

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from trialmatch import testsets  # noqa: E402
from trialmatch.core import (STUDENT_SYSTEM, TEACHER_SYSTEM, parse_output,  # noqa: E402
                             user_message, validate)
from trialmatch.learned import ExampleBank, build_messages  # noqa: E402
from trialmatch.specialist import logprob_confidence  # noqa: E402

# $ per 1M tokens: (input, cached input, output). Cached prices are estimates where not published.
PRICES = {
    "deepseek-ai/DeepSeek-V4.1-Flash-1017": (0.30, 0.03, 1.20),
    "nvidia/Nemotron-3.5-Super-VL": (0.30, 0.03, 0.90),
    "moonshotai/Kimi-K3.1-Pro": (2.00, 0.20, 10.00),
    "zai-org/GLM-5.4": (1.40, 0.26, 4.40),
    "nvidia/Nemotron-3_5-Lightning": (0.06, 0.01, 0.24),
    "nvidia/Nemotron-3-Ultra-550b-a55b": (1.00, 0.10, 3.00),
    "Qwen/Qwen3-30B-A3B-Instruct-2507": (0.10, 0.01, 0.30),
    "gpt-5.5": (5.00, 0.50, 30.00),  # OpenAI list price, Dec 2026
    "gpt-5.4": (2.50, 0.25, 15.00),
    "gpt-6.2-sol": (2.00, 0.10, 10.00),  # most sources; one table says $1/$5
    "gpt-6.2-sol-healthcare": (3.00, 0.30, 15.00),  # price not published: conservative guess
}
# -fast variant: price not looked up; the Meter's conservative default (1.00, 0.10, 3.00) applies.

# Label-specific hints, written from the error analysis of the unhinted teacher (docs/JOURNEY.md): relevance in both
# directions, "unknown" where physicians inferred a failure, over-exclusion on thin evidence, and truncation.
HINT_BY_LABEL = {
    "eligible": "the patient HAS the trial's target condition (relevant=true) and fails no criterion. A criterion "
                "fails only if the note clearly shows it: inclusion not_met, or exclusion met. Anything the note "
                "does not settle is unknown, which does not exclude.",
    "excluded": "the patient HAS the trial's target condition (relevant=true) but fails at least one criterion: an "
                "inclusion the note contradicts, or an exclusion the note shows applies. Physicians use reasonable "
                "clinical inference from stated diagnoses, stage, treatments, age and sex; a criterion that such "
                "inference settles is not unknown.",
    "not_relevant": "the patient does NOT have the condition or population this trial targets (relevant=false); a "
                    "related, nearby or past condition is not enough.",
}
HINT = ("\n\nREVIEWER HINT: the physicians who judged this pair labelled it \"{gold}\": {why} Find the criterion (or "
        "the relevance question) that decides this, re-read the patient note for it, and give your full answer. "
        "Every verdict must still be justified by the note. The label is known, so keep your reasoning short and "
        "focused on the deciding point. Add \"deciding\": \"<criterion id, or relevance>\" to the JSON object.")


def matched_pairs(pattern):
    """(year, topic, nct_id) of every pair that some run file matching the glob(s) already got right."""
    done = set()
    for pat in pattern.split(","):
        for f in sorted(ROOT.glob(pat.strip())):
            for line in open(f):
                r = json.loads(line)
                if r.get("match"):
                    done.add((r["year"], r["topic"], r["nct_id"]))
    return done


def load_env():
    for line in (ROOT / ".env").read_text().splitlines():
        if "=" in line and not line.startswith("#"):
            k, v = line.split("=", 1)
            os.environ.setdefault(k.strip(), v.strip())


class Cache:
    def __init__(self, path):
        path.parent.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(path, timeout=60)  # several runs may share the cache in parallel
        self.db.execute("pragma journal_mode=wal")
        self.db.execute("create table if not exists r (k text primary key, v text)")

    def get(self, k):
        row = self.db.execute("select v from r where k=?", (k,)).fetchone()
        return json.loads(row[0]) if row else None

    def put(self, k, v):
        self.db.execute("insert or replace into r values (?,?)", (k, json.dumps(v)))
        self.db.commit()


class Meter:
    def __init__(self, model, budget):
        self.p = PRICES.get(model, (1.0, 0.1, 3.0))
        self.budget, self.usd, self.calls, self.cached_hits = budget, 0.0, 0, 0
        self.tok = collections.Counter()

    def add(self, usage):
        pin, pcache, pout = self.p
        prompt = usage.get("prompt_tokens") or 0
        cached = ((usage.get("prompt_tokens_details") or {}).get("cached_tokens")) or 0
        out = usage.get("completion_tokens") or 0
        self.usd += ((prompt - cached) * pin + cached * pcache + out * pout) / 1e6
        self.tok.update(prompt=prompt, cached=cached, out=out)
        self.calls += 1

    def over(self):
        return self.usd >= self.budget

    def line(self):
        hit = self.tok["cached"] / max(1, self.tok["prompt"])
        return (f"${self.usd:.3f} | api calls {self.calls} | disk-cache hits {self.cached_hits} | "
                f"prompt-cache {hit:.0%} | out tok/call {self.tok['out'] / max(1, self.calls):.0f}")


async def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", help="data/pairs_<split>.jsonl: train, dev or test (Ansor's 450-pair 2022 set)")
    ap.add_argument("--testset", choices=[testsets.NAME], help="shared headline test set; replaces --split")
    ap.add_argument("--testset-path", help="local trec2022_300.jsonl (default: data/cache copy, else gh download)")
    ap.add_argument("--model", default="deepseek-ai/DeepSeek-V4.1-Flash-1017")
    ap.add_argument("--base-url", default="https://api.tokenfactory.nebius.com/v1/")
    ap.add_argument("--api-key-env", default="NEBIUS_API_KEY", help="env var holding the bearer token (VLLM_API_KEY for Modal)")
    ap.add_argument("--system", choices=["teacher", "student"], default="teacher")
    ap.add_argument("--thinking", choices=["on", "off", "default"], default="on")
    ap.add_argument("--temperature", type=float, default=0.3)
    ap.add_argument("--max-tokens", type=int, default=6000)
    ap.add_argument("--cache-salt", default="", help="part of the cache key: name the adapter/weights behind --model "
                    "(the same served name can front different adapters)")
    ap.add_argument("--logprobs", action="store_true", help="ask the server for label-token logprobs -> row confidence/probs")
    ap.add_argument("--reasoning-effort", default="low", help="OpenAI reasoning models only (api.openai.com)")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--concurrency", type=int, default=24)
    ap.add_argument("--parallel-patients", type=int, default=4)
    ap.add_argument("--retry-misses", action="store_true", help="one retry at temp 0.8 when label != gold or invalid")
    ap.add_argument("--budget", type=float, default=15.0, help="hard stop in USD for this run")
    ap.add_argument("--fewshot", type=int, default=0, help="student only: k verified DeepSeek examples per case")
    ap.add_argument("--bank", default="data/bank.jsonl")
    ap.add_argument("--rules-file", default="", help="student only: learned rules appended to the system prompt")
    ap.add_argument("--hint", action="store_true", help="teacher sees the physicians' label (train/dev hard cases only)")
    ap.add_argument("--only-misses", default="", help="glob(s), comma-separated: skip pairs any of these runs matched")
    ap.add_argument("--gold-only", default="", help="only pairs with this physician label (e.g. excluded)")
    ap.add_argument("--retry-errors-of", default="", help="run file: only pairs whose row there is an API error")
    ap.add_argument("--tag", required=True)
    a = ap.parse_args()
    if bool(a.split) == bool(a.testset):
        ap.error("give exactly one of --split or --testset")
    if a.hint and (a.testset or a.split not in ("train", "train2", "dev") or a.system != "teacher" or a.retry_misses):
        ap.error("--hint is only for --split train/train2/dev with the teacher system, without --retry-misses")

    load_env()
    client = AsyncOpenAI(base_url=a.base_url, api_key=os.environ[a.api_key_env], timeout=300, max_retries=4)
    if a.testset:
        a.split = a.testset
        pairs, trials, topics = testsets.load(a.testset_path)
    else:
        trials = {}
        for name in ("trials.jsonl", "trials_extra.jsonl"):  # extra = trials parsed for pairs_train2
            if (ROOT / "data" / name).exists():
                for line in open(ROOT / "data" / name):
                    t = json.loads(line)
                    trials[t["nct_id"]] = t
        topics = json.loads((ROOT / "data/topics.json").read_text())
        pairs = [json.loads(l) for l in open(ROOT / f"data/pairs_{a.split}.jsonl")]
    pairs = [p for p in pairs if p["nct_id"] in trials]
    if a.limit:  # balanced random sample across labels and patients (fixed seed, so re-runs hit the cache)
        by = collections.defaultdict(list)
        for p in pairs:
            by[p["gold"]].append(p)
        for v in by.values():
            random.Random(0).shuffle(v)
        pairs = [p for trio in zip(*by.values()) for p in trio][: a.limit]
    if a.gold_only:
        pairs = [p for p in pairs if p["gold"] == a.gold_only]
    if a.retry_errors_of:
        errs = {(r["year"], r["topic"], r["nct_id"]) for r in map(json.loads, open(ROOT / a.retry_errors_of))
                if str(r.get("why_invalid") or "").startswith("error:")}
        pairs = [p for p in pairs if (p["year"], p["topic"], p["nct_id"]) in errs]
        print(f"--retry-errors-of: {len(pairs)} pairs had an API error", flush=True)
    if a.only_misses:
        done = matched_pairs(a.only_misses)
        before = len(pairs)
        pairs = [p for p in pairs if (p["year"], p["topic"], p["nct_id"]) not in done]
        print(f"--only-misses: {before - len(pairs)} pairs already matched, {len(pairs)} left", flush=True)

    system = TEACHER_SYSTEM if a.system == "teacher" else STUDENT_SYSTEM
    if a.system == "teacher" and (a.rules_file or a.fewshot):
        sys.exit("--fewshot / --rules-file are for the student (Super VL) only")
    rules = (ROOT / a.rules_file).read_text() if a.rules_file else ""
    bank = ExampleBank.load(ROOT / a.bank) if a.fewshot else None
    extra = {}
    if a.thinking != "default":
        extra["chat_template_kwargs"] = {"thinking": a.thinking == "on", "enable_thinking": a.thinking == "on"}
    cache = Cache(ROOT / "data/cache/responses.sqlite")
    meter = Meter(a.model, a.budget)
    sem = asyncio.Semaphore(a.concurrency)
    out_path = ROOT / f"data/runs/{a.tag}_{a.split}.jsonl"
    out_path.parent.mkdir(parents=True, exist_ok=True)
    results = []
    t0 = time.time()

    async def call(p, attempt):
        trial = trials[p["nct_id"]]
        note = topics[p["year"]][p["topic"]]
        if a.system == "teacher":
            user = user_message(note, trial) + (HINT.format(gold=p["gold"], why=HINT_BY_LABEL[p["gold"]]) if a.hint else "")
            messages = [{"role": "system", "content": system}, {"role": "user", "content": user}]
        else:
            exs = bank.search(note, trial, a.fewshot, exclude_topic=(p["year"], p["topic"])) if bank else []
            messages = build_messages(note, trial, rules, exs)
        temp = a.temperature if attempt == 0 else 0.8
        key = hashlib.sha256(json.dumps([a.model, a.base_url, messages, temp, extra, a.max_tokens, attempt] + (["hint"] if a.hint else []) + (["logprobs"] if a.logprobs else []) + ([a.cache_salt] if a.cache_salt else [])).encode()).hexdigest()
        hit = cache.get(key)
        if hit is None:
            if meter.over():
                return None
            async with sem:
                t = time.time()
                if "api.openai.com" in a.base_url:  # reasoning models: no temperature, max_completion_tokens
                    r = await client.chat.completions.create(
                        model=a.model, max_completion_tokens=a.max_tokens, reasoning_effort=a.reasoning_effort,
                        messages=messages)
                else:
                    lp = {"logprobs": True, "top_logprobs": 5} if a.logprobs else {}
                    r = await client.chat.completions.create(
                        model=a.model, temperature=temp, max_tokens=a.max_tokens,
                        messages=messages,
                        extra_body=extra or None, **lp)
                hit = {"content": r.choices[0].message.content or "", "finish": r.choices[0].finish_reason,
                       "usage": r.usage.model_dump() if r.usage else {}, "latency": time.time() - t}
                lpc = getattr(r.choices[0], "logprobs", None)
                if a.logprobs and lpc is not None and lpc.content:
                    hit["logprobs"] = [{"token": c.token, "logprob": c.logprob,
                                        "top_logprobs": [{"token": x.token, "logprob": x.logprob} for x in (c.top_logprobs or [])]}
                                       for c in lpc.content]
            cache.put(key, hit)
            meter.add(hit["usage"])
        else:
            meter.cached_hits += 1
        obj = parse_output(hit["content"])
        ok, why = validate(obj, trial)
        conf = {}
        if hit.get("logprobs") and isinstance(obj, dict) and obj.get("label") in ("eligible", "excluded", "not_relevant"):
            lc = logprob_confidence({"logprobs": {"content": hit["logprobs"]}}, obj["label"], obj.get("relevant"))
            probs = lc.get("probs")
            conf = {"probs": probs, "confidence": (probs or {}).get(obj["label"], lc.get("p_label_tokens"))}
        return {**p, **conf, "attempt": attempt, "hinted": a.hint, "valid": ok, "why_invalid": None if ok else why,
                "pred": obj.get("label") if isinstance(obj, dict) else None,
                "match": ok and obj["label"] == p["gold"], "output": obj, "finish": hit["finish"],
                "latency": hit["latency"], "usage": hit["usage"]}

    async def one(p):
        try:
            r = await call(p, 0)
            if r and a.retry_misses and not r["match"]:
                r2 = await call(p, 1)
                r = r2 if r2 and r2["match"] else r
        except Exception as e:  # keep going; record the failure
            r = {**p, "valid": False, "why_invalid": f"error: {str(e)[:200]}", "match": False, "pred": None}
        if r:
            results.append(r)

    groups = collections.defaultdict(list)
    for p in pairs:
        groups[(p["year"], p["topic"])].append(p)

    async def patient(ps):
        await one(ps[0])                       # warm the provider prompt cache for this patient
        await asyncio.gather(*(one(p) for p in ps[1:]))
        done = len(results)
        print(f"  {done}/{len(pairs)} | {time.time() - t0:5.0f}s | {meter.line()}", flush=True)

    psem = asyncio.Semaphore(a.parallel_patients)

    async def guarded(ps):
        async with psem:
            await patient(ps)

    await asyncio.gather(*(guarded(ps) for ps in groups.values()))

    with open(out_path, "w") as f:
        for r in results:
            f.write(json.dumps(r) + "\n")
    meta = ROOT / "data/runs/models.json"
    mm = json.loads(meta.read_text()) if meta.exists() else {}
    mm[a.tag] = a.model
    meta.write_text(json.dumps(mm, indent=1))
    n = len(results)
    valid = sum(r["valid"] for r in results)
    match = sum(r["match"] for r in results)
    print(f"\nDONE {a.tag}/{a.split}: {n} pairs | valid {valid / max(1, n):.1%} | label = physicians {match / max(1, n):.1%}")
    print("invalid reasons:", dict(collections.Counter(r["why_invalid"] for r in results if not r["valid"])))
    per = collections.defaultdict(lambda: [0, 0])
    for r in results:
        per[r["gold"]][0] += r["match"]
        per[r["gold"]][1] += 1
    print("agreement by gold label:", {k: f"{m}/{t}" for k, (m, t) in per.items()})
    print("cost:", meter.line(), "| wall", f"{time.time() - t0:.0f}s", "| saved", out_path.relative_to(ROOT))
    if meter.over():
        print(f"STOPPED AT BUDGET ${a.budget}")


if __name__ == "__main__":
    asyncio.run(main())
