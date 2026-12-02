#!/usr/bin/env python3
"""Zero-shot baselines on the TREC CT 2022 test set (300 pairs), same prompt and scoring as training/archive/common/eval_adapter.py.

  python eval/baselines.py --model nvidia/Nemotron-3_5-Lightning          # one model -> eval/baselines/<slug>.json
  python eval/baselines.py --report                                         # BASELINES.md table, eval/external/zs-*, public/eval/trec.json rows

Prompt = matchlab_common.SYSTEM_PROMPT + user_prompt (identical to the fine-tune runs), parse = eval_adapter.verdict_of,
temperature 0, max_tokens 6000 (eval_adapter default). Adds what eval_adapter lacks: retry/backoff, latency, per-class
precision/recall, invalid rate, $ per 1,000 pairs from usage tokens x catalogue prices, a resumable per-pair log.
Key: NEBIUS_API_KEY from the environment or ../.env (never printed). OPENAI_API_KEY / ANTHROPIC_API_KEY for frontier slots.
"""
import argparse, json, math, os, random, re, sys, time, urllib.request
from collections import Counter
from concurrent.futures import ThreadPoolExecutor

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "training", "archive", "common"))
from matchlab_common import SYSTEM_PROMPT, user_prompt, LABEL2VERDICT, VERDICTS, read_jsonl  # noqa: E402
from eval_adapter import verdict_of  # noqa: E402

DATA = os.path.join(ROOT, "data")
OUT = os.path.join(ROOT, "eval", "baselines")
EXT = os.path.join(ROOT, "eval", "external")
NEBIUS = "https://api.tokenfactory.nebius.com/v1/"
PROVIDERS = {  # model prefix -> (base_url, key env); frontier slots use OpenAI-compatible endpoints
    "claude-": ("https://api.anthropic.com/v1/", "ANTHROPIC_API_KEY"),
    "gpt-": ("https://api.openai.com/v1/", "OPENAI_API_KEY"),
}
# USD per 1M tokens (input, output). Token Factory: live from models_info at run time, this snapshot (2026-12-02) is the fallback.
# Frontier prices: set from the provider's public price page when the run happens.
PRICES = {
    "nvidia/Nemotron-3_5-Lightning": (0.06, 0.24), "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": (0.06, 0.24),
    "nvidia/nemotron-3-super-120b-a12b": (0.3, 0.9), "nvidia/Nemotron-3-Ultra-550b-a55b": (1.0, 3.0),
    "openai/gpt-oss-120b": (0.15, 0.6), "Qwen/Qwen3.8-27B": (0.45, 3.0), "nvidia/Nemotron-3.5-Super-VL": (0.3, 0.9),
}
DEFAULT_MODELS = list(PRICES)
ADAPT = {}  # model -> request changes a provider forced (dropped temperature, max_completion_tokens); recorded in the summary


def load_env():
    p = os.path.join(os.path.dirname(ROOT), ".env")
    if os.path.exists(p):
        for line in open(p, encoding="utf-8"):
            k, sep, v = line.strip().partition("=")
            if sep and v and not k.startswith("#"):
                os.environ.setdefault(k, v)


def catalogue_prices():
    try:
        req = urllib.request.Request("https://tokenfactory.nebius.com/api/public/models_info", headers={"User-Agent": "Mozilla/5.0"})
        info = json.load(urllib.request.urlopen(req, timeout=20))
        out = {}
        for m in info:
            for f in m.get("flavors", []):
                if f.get("label") == "cheap" or f["model_id"] not in out:
                    out[f["model_id"]] = (f["input_price_per_million_tokens"], f["output_price_per_million_tokens"], [r["name"] for r in f.get("regions", [])])
        return out
    except Exception as e:  # noqa
        print(f"models_info fetch failed ({e}); using price snapshot", file=sys.stderr)
        return {}


def slug(model):
    return re.sub(r"[^A-Za-z0-9._-]+", "_", model)


def client_for(model):
    from openai import OpenAI
    for pre, (url, key) in PROVIDERS.items():
        if model.startswith(pre):
            return OpenAI(base_url=url, api_key=os.environ[key], max_retries=0, timeout=300)
    return OpenAI(base_url=NEBIUS, api_key=os.environ["NEBIUS_API_KEY"], max_retries=0, timeout=300)


def call(client, model, msgs, max_tokens, extra=None, tries=6):
    """Bounded retry with exponential backoff + jitter on rate limits, 5xx, timeouts. Latency = the successful attempt."""
    err = None
    for i in range(tries):
        t0 = time.perf_counter()
        kw = {"temperature": 0, "max_tokens": max_tokens}
        for change in ADAPT.get(model, ()):
            if change == "no_temperature":
                kw.pop("temperature", None)
            if change == "max_completion_tokens" and "max_tokens" in kw:
                kw["max_completion_tokens"] = kw.pop("max_tokens")
        try:
            r = client.chat.completions.create(model=model, messages=msgs, extra_body=extra, **kw)
            ms = (time.perf_counter() - t0) * 1000
            ch = r.choices[0]
            u = r.usage
            return {"content": ch.message.content, "finish": ch.finish_reason, "latency_ms": round(ms, 1),
                    "tin": u.prompt_tokens if u else 0, "tout": u.completion_tokens if u else 0, "attempts": i + 1}
        except Exception as e:  # noqa
            err = f"{type(e).__name__}: {str(e)[:200]}"
            status = getattr(e, "status_code", None)
            msg = str(e).lower()
            fix = "no_temperature" if "temperature" in msg else "max_completion_tokens" if "max_completion_tokens" in msg else None
            if status == 400 and fix:  # provider rejects a parameter: adapt (once per model, any thread), retry now
                if fix not in ADAPT.setdefault(model, []):
                    ADAPT[model].append(fix)
                continue
            if status is not None and status < 500 and status not in (408, 409, 429):
                break  # 400/401/404: not retryable
            time.sleep(min(60, 2 ** i * 2) + random.random())
    return {"error": err, "attempts": tries}


def run_model(model, workers, max_tokens, limit=None, tag=None, extra=None):
    os.makedirs(os.path.join(OUT, "pairs"), exist_ok=True)
    log = os.path.join(OUT, "pairs", f"{slug(tag or model)}.jsonl")
    done = {}
    if os.path.exists(log):  # resume: keep successful rows, retry errors
        for r in read_jsonl(log):
            if "error" not in r:
                done[(r["patient_id"], r["nct_id"])] = r
    pats = {str(p["id"]): p["text"] for p in read_jsonl(os.path.join(DATA, "patients.jsonl"))}
    pairs = read_jsonl(os.path.join(DATA, "pairs.jsonl"))[:limit]
    todo = [p for p in pairs if (str(p["patient_id"]), p["nct_id"]) not in done]
    client = client_for(model)
    print(f"{tag or model}: {len(pairs)} pairs, {len(done)} cached, {len(todo)} to run", flush=True)

    def one(p):
        t = json.load(open(os.path.join(DATA, "trials", f"{p['nct_id']}.json"), encoding="utf-8"))
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user_prompt(pats[str(p["patient_id"])], t)}]
        r = call(client, model, msgs, max_tokens, extra)
        row = {"patient_id": str(p["patient_id"]), "nct_id": p["nct_id"], "label": p["label"], "gold": LABEL2VERDICT[p["label"]]}
        if "error" in r:
            row.update(pred=None, error=r["error"], attempts=r["attempts"])
        else:
            row.update(pred=verdict_of(r["content"]), finish=r["finish"], latency_ms=r["latency_ms"], tokens_in=r["tin"],
                       tokens_out=r["tout"], attempts=r["attempts"])
            if row["pred"] is None:
                row["raw_head"] = (r["content"] or "")[:300]
        return row

    with ThreadPoolExecutor(workers) as ex, open(log, "a", encoding="utf-8") as f:
        for i, row in enumerate(ex.map(one, todo), 1):
            done[(row["patient_id"], row["nct_id"])] = row
            f.write(json.dumps(row, ensure_ascii=False) + "\n")
            f.flush()
            if i % 25 == 0:
                print(f"  {model}: {i}/{len(todo)}", flush=True)
    return [done.get((str(p["patient_id"]), p["nct_id"])) for p in pairs]


def pctl(xs, q):
    if not xs:
        return None
    s = sorted(xs)
    return s[min(len(s) - 1, max(0, -(-q * len(s) // 100) - 1))]  # nearest-rank, same as eval/trec/metrics.ts


def scores(gold, pred):
    """Same as eval_adapter: an invalid/None prediction is wrong and belongs to no predicted class."""
    conf = Counter(zip(gold, pred))
    per, f1s = {}, []
    for c in VERDICTS:
        tp = conf[(c, c)]
        fp = sum(v for (g, p), v in conf.items() if p == c and g != c)
        fn = sum(v for (g, p), v in conf.items() if g == c and p != c)
        per[c] = {"precision": round(tp / (tp + fp), 4) if tp + fp else 0.0, "recall": round(tp / (tp + fn), 4) if tp + fn else 0.0,
                  "f1": round(2 * tp / (2 * tp + fp + fn), 4) if tp else 0.0}
        f1s.append(2 * tp / (2 * tp + fp + fn) if tp else 0.0)
    acc = sum(g == p for g, p in zip(gold, pred)) / len(gold)
    return acc, sum(f1s) / 3, per, conf


def bootstrap(rows, fn, B=1000, seed=20221202):
    """Patient-cluster bootstrap 95% CI, as the app's eval (eval/trec/metrics.ts)."""
    groups = {}
    for r in rows:
        groups.setdefault(r["patient_id"], []).append(r)
    keys = sorted(groups)
    rnd = random.Random(seed)
    stats = sorted(fn([x for _ in keys for x in groups[rnd.choice(keys)]]) for _ in range(B))
    return {"value": fn(rows), "lo": stats[int(0.025 * (B - 1))], "hi": stats[math.ceil(0.975 * (B - 1))]}


def summarize(model, rows, price, regions=None):
    gold = [r["gold"] for r in rows]
    pred = [r["pred"] for r in rows]
    acc, mf1, per, conf = scores(gold, pred)
    ok = [r for r in rows if "error" not in r]
    lat = [r["latency_ms"] for r in ok]
    tin, tout = sum(r["tokens_in"] for r in ok), sum(r["tokens_out"] for r in ok)
    cost = (tin * price[0] + tout * price[1]) / 1e6 if price else None
    n = len(rows)
    return {
        "model": model, "n": n, "accuracy": round(acc, 4), "macro_f1": round(mf1, 4),
        "parse_failures": sum(p is None for p in pred),  # eval_adapter field: API errors + unparseable
        "confusion": {f"{g}->{p}": v for (g, p), v in sorted(conf.items(), key=str)},
        "tokens_in": tin, "tokens_out": tout,
        "per_class": per,
        "invalid": {"api_errors": n - len(ok), "unparseable": sum(r["pred"] is None for r in ok),
                    "truncated_length": sum(r.get("finish") == "length" for r in ok),
                    "rate": round(sum(p is None for p in pred) / n, 4)},
        "latency_ms": {"p50": pctl(lat, 50), "p95": pctl(lat, 95), "mean": round(sum(lat) / len(lat), 1) if lat else None},
        "price_usd_per_1m": {"input": price[0], "output": price[1]} if price else None,
        "regions": regions,
        "cost_usd_total": round(cost, 5) if cost is not None else None,
        "usd_per_1000_pairs": round(cost / n * 1000, 4) if cost is not None else None,
        "ci95": {"accuracy": bootstrap(rows, lambda rs: scores([r["gold"] for r in rs], [r["pred"] for r in rs])[0]),
                 "macro_f1": bootstrap(rows, lambda rs: scores([r["gold"] for r in rs], [r["pred"] for r in rs])[1])},
        "settings": {"prompt": "training/archive/common/matchlab_common.py SYSTEM_PROMPT + user_prompt", "parse": "eval_adapter.verdict_of",
                     "temperature": 0, "max_tokens": None, "zero_shot": True},
        "generated_at": time.strftime("%Y-%m-%dT%H:%M:%S%z"),
    }


LABELS = {
    "nvidia/Nemotron-3_5-Lightning": "Nemotron 3.5 Lightning", "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": "Nemotron 3 Nano 30B-A3B",
    "nvidia/nemotron-3-super-120b-a12b": "Nemotron 3 Super 120B-A12B", "nvidia/Nemotron-3-Ultra-550b-a55b": "Nemotron 3 Ultra 550B-A55B",
    "openai/gpt-oss-120b": "gpt-oss-120b", "Qwen/Qwen3.8-27B": "Qwen3.8 27B",
    "nvidia/Nemotron-3_5-Lightning+nothink": "Nemotron 3.5 Lightning, thinking off", "nvidia/Nemotron-3.5-Super-VL": "Nemotron 3.5 Super VL",
    "claude-opus-5-5": "Claude Opus 5.5", "gpt-5.5": "GPT-5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5",
    "gpt-6.2-sol": "GPT-6.2 Sol", "gpt-6.2-sol-healthcare": "GPT-6.2 Sol Healthcare",
}


def write_external(s):
    """eval/external/<id>.jsonl + <id>.meta.json, the drop-in format of eval/README.md ("Adding external results")."""
    vid = {v: k for k, v in LABEL2VERDICT.items()}
    pr = s["price_usd_per_1m"] or {"input": 0, "output": 0}
    rid = f"zs-{slug(s['model'])}"
    with open(os.path.join(EXT, f"{rid}.jsonl"), "w", encoding="utf-8") as f:
        latest = {(r["patient_id"], r["nct_id"]): r for r in read_jsonl(os.path.join(OUT, "pairs", f"{slug(s['model'])}.jsonl"))}  # retried rows: last wins
        for r in latest.values():
            ti, to = r.get("tokens_in", 0), r.get("tokens_out", 0)
            row = {"patientId": r["patient_id"], "nctId": r["nct_id"], "pred": vid.get(r["pred"], -1), "latencyMs": r.get("latency_ms", 0),
                   "costUsd": (ti * pr["input"] + to * pr["output"]) / 1e6, "inputTokens": ti, "outputTokens": to}
            if r["pred"] is None:
                row["error"] = r.get("error") or ("truncated" if r.get("finish") == "length" else "unparseable")
            f.write(json.dumps(row) + "\n")
    meta = {"label": f"{LABELS.get(s['model'], s['model'])}, zero-shot (fine-tune prompt)", "kind": "open-model" if "/" in s["model"] else "closed-model",
            "models": [s["model"].split("+")[0]], "note": "Zero-shot, same criteria prompt and parser as the LoRA fine-tune eval (training/archive/common). See eval/BASELINES.md."}
    json.dump(meta, open(os.path.join(EXT, f"{rid}.meta.json"), "w", encoding="utf-8"), indent=1)


# Rows for the app leaderboard (public/eval/trec.json), as the team plan asks: fill the skipped "claude" row, add the missing ones.
APP_ROWS = {
    "claude-opus-5-5": ("claude", "Claude Opus 5.5 alone (closed comparison, criteria prompt)"),
    "claude-sonnet-5-5": ("zs-claude-sonnet-5-5", "Claude Sonnet 5.5 alone (closed comparison, criteria prompt)"),
    "gpt-6.2-sol": ("zs-gpt-6.2-sol", "GPT-6.2 Sol alone (closed comparison, criteria prompt)"),
    "gpt-6.2-sol-healthcare": ("zs-gpt-6.2-sol-healthcare", "GPT-6.2 Sol Healthcare alone (closed comparison, criteria prompt)"),
    "nvidia/Nemotron-3.5-Super-VL": ("zs-nemotron-super-vl", "Nemotron 3.5 Super VL alone (criteria prompt, zero-shot)"),
}


def app_config(s, rid, label):
    """eval/trec/run.ts ConfigReport + Summary shape (cost per patient = 6 pairs per patient, as run.ts)."""
    per_pair = (s["usd_per_1000_pairs"] or 0) / 1000
    closed = "/" not in s["model"]
    return {"id": rid, "label": label, "kind": "closed-model" if closed else "open-model", "models": [s["model"]],
            "note": ("Closed model, disclosed. " if closed else "") + "One call, criteria-first prompt (training/archive/common), zero-shot; "
                    "eval/baselines.py, see eval/BASELINES.md." + (" Temperature omitted: the API rejects it." if s["settings"].get("temperature") is None else ""),
            "summary": {"n": s["n"], "patients": 50, "accuracy": s["ci95"]["accuracy"], "macroF1": s["ci95"]["macro_f1"],
                        "eligiblePrecision": s["per_class"]["eligible"]["precision"], "eligibleRecall": s["per_class"]["eligible"]["recall"],
                        "eligibleF1": s["per_class"]["eligible"]["f1"], "costPerPairUsd": per_pair, "costPerPatientUsd": per_pair * s["n"] / 50,
                        "latencyP50Ms": s["latency_ms"]["p50"] or 0, "latencyP95Ms": s["latency_ms"]["p95"] or 0,
                        "errors": s["invalid"]["api_errors"] + s["invalid"]["unparseable"], "stub": False}}


def write_app(res):
    """Fill/insert APP_ROWS into public/eval/trec.json; every other row stays as it is. eval/trec/run.ts regenerates this file."""
    app = os.path.join(ROOT, "public", "eval", "trec.json")
    r = json.load(open(app, encoding="utf-8"))
    by_model = {s["model"]: s for s in res}
    rows = {rid: app_config(by_model[m], rid, label) for m, (rid, label) in APP_ROWS.items() if m in by_model}
    cfgs = [rows.pop(c["id"]) if c["id"] in rows else c for c in r["configs"] if not (c["id"].startswith("zs-") and c["id"] not in rows)]
    i = next((k for k, c in enumerate(cfgs) if c["id"] == "trialgpt"), len(cfgs))
    r["configs"] = cfgs[:i] + list(rows.values()) + cfgs[i:]
    json.dump(r, open(app, "w", encoding="utf-8"), indent=2)


def report():
    res = [json.load(open(os.path.join(OUT, f), encoding="utf-8")) for f in sorted(os.listdir(OUT)) if f.endswith(".json")]
    res.sort(key=lambda s: -s["macro_f1"])
    for s_ in res:
        write_external(s_)
    write_app(res)
    f = lambda x: f"{x * 100:.1f}"  # noqa: E731
    lines = ["| Model | Acc % (95% CI) | Macro-F1 % (95% CI) | Eligible P / R | Excluded P / R | Not-rel. P / R | Invalid % | p50 / p95 latency (s) | $ / 1,000 pairs |",
             "|---|---|---|---|---|---|---|---|---|"]
    for s in res:
        pc, ci, lt = s["per_class"], s["ci95"], s["latency_ms"]
        pr = lambda c: f"{f(pc[c]['precision'])} / {f(pc[c]['recall'])}"  # noqa: E731
        lines.append(f"| `{s['model']}` | {f(s['accuracy'])} ({f(ci['accuracy']['lo'])}-{f(ci['accuracy']['hi'])}) | {f(s['macro_f1'])} "
                     f"({f(ci['macro_f1']['lo'])}-{f(ci['macro_f1']['hi'])}) | {pr('eligible')} | {pr('excluded')} | {pr('not_relevant')} | "
                     f"{f(s['invalid']['rate'])} | {lt['p50'] / 1000:.1f} / {lt['p95'] / 1000:.1f} | {'n/a' if s['usd_per_1000_pairs'] is None else f"{s['usd_per_1000_pairs']:.3f}"} |")
    print("\n".join(lines))
    return "\n".join(lines)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", action="append", help="repeatable; default = all Token Factory baselines")
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--max-tokens", type=int, default=6000)
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--price", help="USD per 1M tokens 'in,out' for models not in the Token Factory catalogue (frontier)")
    ap.add_argument("--no-thinking", action="store_true", help="chat_template_kwargs.enable_thinking=false (as engine/llm.ts thinking:false); results tagged <model>+nothink")
    ap.add_argument("--report", action="store_true")
    a = ap.parse_args()
    if a.report:
        report()
        return
    load_env()
    cat = catalogue_prices()
    for model in a.model or DEFAULT_MODELS:
        tag = model + "+nothink" if a.no_thinking else model
        rows = run_model(model, a.workers, a.max_tokens, a.limit, tag, {"chat_template_kwargs": {"enable_thinking": False}} if a.no_thinking else None)
        live = cat.get(model)
        price = live[:2] if live else tuple(map(float, a.price.split(","))) if a.price else PRICES.get(model)
        s = summarize(tag, rows, price, live[2] if live else None)
        s["settings"]["max_tokens"] = a.max_tokens
        s["settings"]["thinking"] = "off (chat_template_kwargs.enable_thinking=false)" if a.no_thinking else "model default"
        if ADAPT.get(model):
            s["settings"]["provider_adaptations"] = ADAPT[model]  # e.g. temperature omitted because the API rejects it
            if "no_temperature" in ADAPT[model]:
                s["settings"]["temperature"] = None
        if not a.limit:  # pilots only print; their rows stay in the per-pair log and are reused by the full run
            json.dump(s, open(os.path.join(OUT, f"{slug(tag)}.json"), "w"), indent=1)
        print(json.dumps({k: s[k] for k in ("model", "n", "accuracy", "macro_f1", "invalid", "latency_ms", "usd_per_1000_pairs")}), flush=True)


if __name__ == "__main__":
    main()
