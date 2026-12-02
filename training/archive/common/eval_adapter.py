#!/usr/bin/env python3
"""Offline eval on the TREC CT 2022 test set (300 balanced pairs). STUB-level: single prompt, 3-way verdict accuracy.

  NEBIUS_API_KEY=... python eval_adapter.py --model openai/gpt-oss-120b --limit 30     # any OpenAI-compatible model id
  NEBIUS_API_KEY=... python eval_adapter.py --model <dedicated-endpoint model id> --out T3/eval_2022.json

Uses the exact same SYSTEM_PROMPT / user prompt as training (matchlab_common), so a trained adapter served on a
dedicated endpoint is evaluated on the format it was trained on. Reads the 2022 test pairs read-only; never trains on them.
Reports accuracy, macro-F1, confusion matrix, parse failures, token usage. For reasoning models pass --max-tokens >= 4000.
"""
import argparse, json, os, re, sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matchlab_common import *  # noqa

DATA = os.environ.get("MATCHLAB_DATA", os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "data"))


def verdict_of(text):
    m = re.search(r'"verdict"\s*:\s*"(eligible|excluded|not_relevant)"', text or "")
    return m.group(1) if m else None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--base-url", default="https://api.tokenfactory.nebius.com/v1/")
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--max-tokens", type=int, default=6000)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--out", default=None)
    a = ap.parse_args()
    from openai import OpenAI
    client = OpenAI(base_url=a.base_url, api_key=os.environ["NEBIUS_API_KEY"])
    pats = {str(p["id"]): p["text"] for p in read_jsonl(f"{DATA}/patients.jsonl")}
    pairs = read_jsonl(f"{DATA}/pairs.jsonl")[: a.limit]

    def run(p):
        t = json.load(open(f"{DATA}/trials/{p['nct_id']}.json"))
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user_prompt(pats[str(p["patient_id"])], t)}]
        try:
            r = client.chat.completions.create(model=a.model, messages=msgs, temperature=0, max_tokens=a.max_tokens)
            return verdict_of(r.choices[0].message.content), (r.usage.prompt_tokens, r.usage.completion_tokens)
        except Exception as e:  # noqa
            return None, (0, 0)

    with ThreadPoolExecutor(a.workers) as ex:
        res = list(ex.map(run, pairs))
    gold = [LABEL2VERDICT[p["label"]] for p in pairs]
    pred = [r[0] for r in res]
    conf = Counter(zip(gold, pred))
    acc = sum(g == p for g, p in zip(gold, pred)) / len(gold)
    f1s = []
    for c in VERDICTS:
        tp = conf[(c, c)]
        fp = sum(v for (g, p), v in conf.items() if p == c and g != c)
        fn = sum(v for (g, p), v in conf.items() if g == c and p != c)
        f1s.append(2 * tp / (2 * tp + fp + fn) if tp else 0.0)
    out = {"model": a.model, "n": len(gold), "accuracy": round(acc, 4), "macro_f1": round(sum(f1s) / 3, 4),
           "parse_failures": sum(p is None for p in pred), "confusion": {f"{g}->{p}": v for (g, p), v in sorted(conf.items(), key=str)},
           "tokens_in": sum(r[1][0] for r in res), "tokens_out": sum(r[1][1] for r in res)}
    print(json.dumps(out, indent=1))
    if a.out:
        json.dump(out, open(a.out, "w"), indent=1)


if __name__ == "__main__":
    main()
