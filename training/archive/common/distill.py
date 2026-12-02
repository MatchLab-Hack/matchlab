#!/usr/bin/env python3
"""T3: distill per-criterion reasoning from openai/gpt-oss-120b (Token Factory) onto the TREC CT 2021 prompts.

  python distill.py --dry-run                      # token + cost estimate, no key needed
  NEBIUS_API_KEY=... python distill.py --limit 20  # smoke test, 20 pairs
  NEBIUS_API_KEY=... python distill.py             # full run, resumable (T3/distill_cache.jsonl)

The teacher sees the qrels verdict as a hint (default) and must write per-criterion status/evidence/question that
supports it. Examples are DROPPED when: the teacher's own verdict differs from qrels, JSON/schema is invalid,
eligible has a violated criterion, excluded has none, an evidence quote is not verbatim in the patient note, or an
"unclear" criterion has no question. --blind hides the hint (T3b: rejection sampling) (keeps only agreeing examples; cleaner but biased to
easy pairs and ~2x the drop rate).
"""
import argparse, json, os, re, sys, time, unicodedata
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matchlab_common import *  # noqa

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # training/
T3 = os.path.join(HERE, "T3")  # prompts live here; output dir is --out-dir
OUT = T3
ARGS = None
BASE_URL = "https://api.tokenfactory.nebius.com/v1/"
TEACHER = "openai/gpt-oss-120b"
# ASSUMED list price USD per 1M tokens (in/out); check the console. Used for the estimate only.
PRICE_IN, PRICE_OUT = 0.15, 0.60
HINT = ("\n\nAn expert panel (TREC Clinical Trials assessors) judged this patient-trial pair as: \"{v}\". "
        "Write criteria that are honest to the patient note and the trial text and that support this verdict. "
        "Quote evidence verbatim (one exact sentence or clause from the patient note). "
        "If the note truly cannot support the panel's verdict, report what the evidence supports instead; this will be checked.")
RULES = ("\n\nRules: 4 to 12 of the most decision-relevant criteria, inclusion and exclusion mixed, none invented. "
         "'evidence' must be copied exactly from the patient note or be null. 'unclear' criteria need a one-sentence 'question', "
         "all others have question null. Output JSON only.")


def norm(s):
    s = unicodedata.normalize("NFKC", s)
    s = re.sub(r"[\u2010-\u2015\u2212]", "-", s).replace("\u2019", "'").replace("\u201c", '"').replace("\u201d", '"')
    return re.sub(r"\s+", " ", s).strip().strip(".").lower()


def parse(text):
    text = text.strip()
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text)
    try:
        return json.loads(text)
    except Exception:
        m = re.search(r"\{.*\}", text, re.S)
        return json.loads(m.group(0)) if m else None


def check(obj, gold, note):
    if not isinstance(obj, dict) or obj.get("verdict") not in VERDICTS:
        return None, "bad_json"
    if obj["verdict"] != gold:
        return None, "verdict_contradicts_qrels"
    crit = obj.get("criteria")
    if not isinstance(crit, list) or not (1 <= len(crit) <= 25):
        return None, "bad_criteria_count"
    out, nn, bad_ev = [], norm(note), 0
    for c in crit:
        if not isinstance(c, dict) or c.get("kind") not in ("inclusion", "exclusion") or c.get("status") not in STATUSES \
                or not isinstance(c.get("text"), str) or not c["text"].strip():
            return None, "bad_criterion"
        ev, q = c.get("evidence"), c.get("question")
        ev = ev.strip() if isinstance(ev, str) and ev.strip() else None
        if ev and norm(ev) not in nn:
            bad_ev += 1
            ev = None  # a non-verbatim quote is removed, never kept
        q = q.strip() if isinstance(q, str) and q.strip() else None
        if c["status"] == "unclear" and not q:
            return None, "unclear_without_question"
        out.append({"text": c["text"].strip(), "kind": c["kind"], "status": c["status"], "evidence": ev,
                    "question": q if c["status"] == "unclear" else None})
    if bad_ev > max(1, len(out) // 4):
        return None, "evidence_not_verbatim"
    nv = sum(c["status"] == "violated" for c in out)
    if gold == "eligible" and nv:
        return None, "eligible_with_violation"
    if gold == "excluded" and not nv:
        return None, "excluded_without_violation"
    return out, "ok"


def note_of(user):
    return user.split("Patient note:\n", 1)[1].split("\n\nClinical trial:\n", 1)[0]


def call(client, row, blind, retries=4):
    gold = LABEL2VERDICT[row["label"]]
    sysmsg = row["messages"][0]["content"] + RULES + ("" if blind else HINT.format(v=gold))
    msgs = [{"role": "system", "content": sysmsg}, row["messages"][1]]
    for i in range(retries):
        try:
            kw = {"reasoning_effort": ARGS.reasoning_effort} if ARGS.reasoning_effort != "none" else {}
            r = client.chat.completions.create(model=ARGS.teacher, messages=msgs, temperature=0.2, max_tokens=ARGS.max_tokens, **kw)
            txt = r.choices[0].message.content or ""
            crit, why = check(parse(txt), gold, note_of(row["messages"][1]["content"]))
            return {"patient_id": row["patient_id"], "nct_id": row["nct_id"], "label": row["label"], "ok": crit is not None,
                    "why": why, "criteria": crit, "usage": [r.usage.prompt_tokens, r.usage.completion_tokens]}
        except Exception as e:  # noqa
            err = str(e)[:200]
            time.sleep(2 ** i)
    return {"patient_id": row["patient_id"], "nct_id": row["nct_id"], "label": row["label"], "ok": False, "why": "api_error:" + err,
            "criteria": None, "usage": [0, 0]}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--limit", type=int, default=None)
    ap.add_argument("--workers", type=int, default=8)
    ap.add_argument("--blind", action="store_true")
    ap.add_argument("--teacher", default=TEACHER)
    ap.add_argument("--out-dir", default="T3", help="folder under training/ for cache, stats, train.jsonl, val.jsonl")
    ap.add_argument("--n", type=int, default=None, help="use only the first N pairs (train/val kept in proportion)")
    ap.add_argument("--max-tokens", type=int, default=4000)
    ap.add_argument("--reasoning-effort", default="low", help="low|medium|high or 'none' to omit the parameter")
    ap.add_argument("--price-in", type=float, default=PRICE_IN, help="USD per 1M input tokens (for the estimate)")
    ap.add_argument("--price-out", type=float, default=PRICE_OUT)
    ap.add_argument("--out-tokens", type=int, default=1300, help="assumed output tokens per call (for the estimate)")
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    global ARGS, OUT
    ARGS, OUT = a, os.path.join(HERE, a.out_dir)
    os.makedirs(OUT, exist_ok=True)
    parts = {n: read_jsonl(f"{T3}/prompts_{n}.jsonl") for n in ("train", "val")}
    if a.n:
        nv = round(a.n * len(parts["val"]) / (len(parts["train"]) + len(parts["val"])))
        parts = {"train": parts["train"][: a.n - nv], "val": parts["val"][:nv]}
    allrows = parts["train"] + parts["val"]
    if a.limit:
        allrows = allrows[: a.limit]
    in_tok = sum(msgs_tokens(r["messages"]) + 350 for r in allrows)
    out_tok = len(allrows) * a.out_tokens
    print(f"{len(allrows)} pairs; ~{in_tok/1e6:.1f}M in, ~{out_tok/1e6:.1f}M out tokens; "
          f"ESTIMATED teacher cost ~${in_tok/1e6*a.price_in + out_tok/1e6*a.price_out:.2f} (${a.price_in}/${a.price_out} per M in/out)")
    if a.dry_run:
        return
    key = os.environ.get("NEBIUS_API_KEY") or sys.exit("NEBIUS_API_KEY not set")
    from openai import OpenAI
    client = OpenAI(base_url=BASE_URL, api_key=key)
    cache_p = f"{OUT}/distill_cache.jsonl"
    done = {(r["patient_id"], r["nct_id"]): r for r in (read_jsonl(cache_p) if os.path.exists(cache_p) else [])}
    todo = [r for r in allrows if (r["patient_id"], r["nct_id"]) not in done]
    print(f"{len(done)} cached, {len(todo)} to call")
    with open(cache_p, "a") as f, ThreadPoolExecutor(a.workers) as ex:
        for i, res in enumerate(ex.map(lambda r: call(client, r, a.blind), todo)):
            f.write(json.dumps(res, ensure_ascii=False) + "\n"); f.flush()
            done[(res["patient_id"], res["nct_id"])] = res
            if i % 25 == 0:
                print(i, res["why"], flush=True)
    stats = {"why": {}, "kept": {}}
    for n, rows in parts.items():
        out = []
        for r in rows:
            res = done.get((r["patient_id"], r["nct_id"]))
            if not res:
                continue
            stats["why"][res["why"]] = stats["why"].get(res["why"], 0) + 1
            if res["ok"]:
                out.append({"messages": r["messages"] + [{"role": "assistant",
                                                          "content": answer_json(res["criteria"], LABEL2VERDICT[r["label"]])}]})
        write_jsonl(f"{OUT}/{n}.jsonl", out)
        stats["kept"][n] = len(out)
    stats["teacher"] = a.teacher
    stats["blind"] = a.blind
    stats["acceptance"] = {n: round(stats["kept"][n] / max(1, len(parts[n])), 3) for n in parts}
    stats["usage_tokens"] = [sum(r["usage"][0] for r in done.values()), sum(r["usage"][1] for r in done.values())]
    json.dump(stats, open(f"{OUT}/distill_stats.json", "w"), indent=1)
    print(json.dumps(stats, indent=1))


if __name__ == "__main__":
    main()
