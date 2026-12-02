#!/usr/bin/env python3
"""T4 teacher ensemble: blind rejection sampling. usage: teach.py MODEL OUTCACHE [--limit N] [--only-failed-from CACHE] [--workers W]"""
import argparse, json, os, sys, time
from concurrent.futures import ThreadPoolExecutor
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.environ.get("MATCHLAB_COMMON", os.path.join(HERE, "..", "common")))
import distill as D
from matchlab_common import *
from openai import OpenAI
T3 = os.environ.get("MATCHLAB_T3", os.path.join(HERE, "..", "T3"))
ap = argparse.ArgumentParser()
ap.add_argument("model"); ap.add_argument("cache")
ap.add_argument("--limit", type=int); ap.add_argument("--workers", type=int, default=12)
ap.add_argument("--only-failed-from"); ap.add_argument("--max-tokens", type=int, default=12000)
a = ap.parse_args()
client = OpenAI(base_url=D.BASE_URL, api_key=os.environ["NEBIUS_API_KEY"], timeout=300)
rows = read_jsonl(f"{T3}/prompts_train.jsonl") + read_jsonl(f"{T3}/prompts_val.jsonl")
key = lambda r: (r["patient_id"], r["nct_id"])
if a.only_failed_from:
    ok = {(r["patient_id"], r["nct_id"]) for r in read_jsonl(a.only_failed_from) if r["ok"]}
    rows = [r for r in rows if key(r) not in ok]
if a.limit: rows = rows[:a.limit]
done = {(r["patient_id"], r["nct_id"]) for r in read_jsonl(a.cache)} if os.path.exists(a.cache) else set()
todo = [r for r in rows if key(r) not in done]
print(len(rows), "rows", len(todo), "todo", flush=True)

def call(row):
    gold = LABEL2VERDICT[row["label"]]
    sysmsg = row["messages"][0]["content"] + D.RULES
    msgs = [{"role": "system", "content": sysmsg}, row["messages"][1]]
    err = ""
    for i in range(4):
        try:
            r = client.chat.completions.create(model=a.model, messages=msgs, temperature=0.2, max_tokens=a.max_tokens)
            txt = r.choices[0].message.content or ""
            try: obj = D.parse(txt)
            except Exception: obj = None
            crit, why = D.check(obj, gold, D.note_of(row["messages"][1]["content"]))
            return {"patient_id": row["patient_id"], "nct_id": row["nct_id"], "label": row["label"], "ok": crit is not None, "why": why,
                    "pred": obj.get("verdict") if isinstance(obj, dict) else None, "criteria": crit,
                    "usage": [r.usage.prompt_tokens, r.usage.completion_tokens]}
        except Exception as e:
            err = str(e)[:200]; time.sleep(2 ** i * 2)
    return {"patient_id": row["patient_id"], "nct_id": row["nct_id"], "label": row["label"], "ok": False, "why": "api_error:" + err, "pred": None, "criteria": None, "usage": [0, 0]}

n = 0
with open(a.cache, "a") as f, ThreadPoolExecutor(a.workers) as ex:
    for res in ex.map(call, todo):
        f.write(json.dumps(res, ensure_ascii=False) + "\n"); f.flush(); n += 1
        if n % 50 == 0: print(n, flush=True)
