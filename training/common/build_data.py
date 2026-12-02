#!/usr/bin/env python3
"""Build T1 (and the T3 prompt set) from TREC CT 2021 ONLY.

Inputs : topics2021.xml, qrels2021.txt (https://trec.nist.gov/data/trials/), trial text from the
         hh-eligo-data cache or ClinicalTrials.gov API v2 (polite: 4 workers, retry/backoff).
Leak rules (asserted at the end):
  * only 2021 topics/qrels; nothing from 2022 is read except the 300 NCT ids in pairs.jsonl,
    which are used purely as an EXCLUSION list;
  * the 30 calibration PATIENTS are excluded entirely (stricter than excluding the 150 pairs);
  * validation is split by patient, so val patients never occur in train.
Usage: build_data.py --raw /tmp/hht/raw [--per-label 24] [--val-patients 5]
T5 mode: --per-label 0 (all pairs) --nr-ratio 1.5 (cap not_relevant) --out T5/trec21 (label-only files there, no T1/T3).
Data dir: $MATCHLAB_DATA, else the original hh-eligo-data path, else the repo data/ folder (same files).
"""
import argparse, html, json, os, random, re, sys, time, urllib.parse, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matchlab_common import *  # noqa

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # training/
DATA = next(d for d in (os.environ.get("MATCHLAB_DATA"), "/Users/batu/.firstmate-secondmate-hackathon/data/hh-eligo-data",
                        os.path.join(os.path.dirname(HERE), "data")) if d and os.path.isdir(d))
SEED = 20210001
UA = "matchlab-hackathon-research/1.0 (clinical trial matching research; polite crawler)"


def parse_topics(path):
    xml = open(path, encoding="utf-8").read()
    out = {}
    for m in re.finditer(r'<topic number="(\d+)">\s*(.*?)\s*</topic>', xml, re.S):
        out[m.group(1)] = html.unescape(m.group(2)).strip()
    return out


def parse_qrels(path):
    q = defaultdict(dict)
    for line in open(path):
        p = line.split()
        if len(p) == 4:
            q[p[0]][p[2]] = int(p[3])
    return q


def _rec(s, nct=None):
    e = s.get("eligibilityModule", {})
    return {
        "nct_id": nct or s["identificationModule"]["nctId"],
        "title": s["identificationModule"].get("briefTitle"),
        "brief_summary": s.get("descriptionModule", {}).get("briefSummary"),
        "conditions": s.get("conditionsModule", {}).get("conditions", []),
        "overall_status": s.get("statusModule", {}).get("overallStatus"),
        "eligibility_criteria": e.get("eligibilityCriteria"),
        "min_age": e.get("minimumAge"),
        "max_age": e.get("maximumAge"),
        "sex": e.get("sex"),
        "healthy_volunteers": e.get("healthyVolunteers"),
    }


def prefetch(ncts, cache_dir, chunk=200):
    """Fill the cache with one CT.gov API v2 call per `chunk` ids (thousands of trials); fetch() covers what is left."""
    todo = [n for n in ncts if not any(os.path.exists(f"{d}/{n}.json") for d in (cache_dir, f"{DATA}/trials"))]
    fields = "IdentificationModule,DescriptionModule,ConditionsModule,StatusModule,EligibilityModule"
    for i in range(0, len(todo), chunk):
        ids = todo[i:i + chunk]
        url = "https://clinicaltrials.gov/api/v2/studies?" + urllib.parse.urlencode(
            {"filter.ids": ",".join(ids), "pageSize": len(ids), "fields": fields})
        for attempt in range(5):
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": UA}), timeout=120) as r:
                    studies = json.load(r)["studies"]
                break
            except Exception:
                time.sleep(2 ** attempt)
        else:
            continue
        for st in studies:
            rec = _rec(st["protocolSection"])
            tmp = f"{cache_dir}/.{rec['nct_id']}.tmp"
            json.dump(rec, open(tmp, "w"), indent=1)
            os.replace(tmp, f"{cache_dir}/{rec['nct_id']}.json")
        print(f"prefetch {i + len(ids)}/{len(todo)}", flush=True)


def fetch(nct, cache_dir):
    for d in (cache_dir, f"{DATA}/trials"):
        fp = f"{d}/{nct}.json"
        if os.path.exists(fp):
            return json.load(open(fp))
    url = f"https://clinicaltrials.gov/api/v2/studies/{nct}"
    for attempt in range(5):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=30) as r:
                s = json.load(r)["protocolSection"]
            rec = _rec(s, nct)
            tmp = f"{cache_dir}/.{nct}.tmp"
            json.dump(rec, open(tmp, "w"), indent=1)
            os.replace(tmp, f"{cache_dir}/{nct}.json")
            return rec
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 ** attempt)
        except Exception:
            time.sleep(2 ** attempt)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", required=True)
    ap.add_argument("--per-label", type=int, default=24, help="max pairs per patient and label; 0 = all")
    ap.add_argument("--nr-ratio", type=float, default=0, help="cap not_relevant at R x max(eligible, excluded); 0 = off")
    ap.add_argument("--out", default=None, help="write label-only train/val/meta to training/<out>/ (skips T1/T3)")
    ap.add_argument("--val-patients", type=int, default=5)
    ap.add_argument("--max-tokens", type=int, default=7000)
    a = ap.parse_args()

    topics = parse_topics(f"{a.raw}/topics2021.xml")
    qrels = parse_qrels(f"{a.raw}/qrels2021.txt")
    assert len(topics) == 75, len(topics)

    calib_pat = {str(p["id"]) for p in read_jsonl(f"{DATA}/calib_patients.jsonl")}
    calib_pairs = {(str(r["patient_id"]), r["nct_id"]) for r in read_jsonl(f"{DATA}/calib_pairs.jsonl")}
    nct2022 = {r["nct_id"] for r in read_jsonl(f"{DATA}/pairs.jsonl")}  # exclusion list only
    assert all(topics[p] for p in calib_pat)
    print(f"topics {len(topics)}, calib patients {len(calib_pat)}, calib pairs {len(calib_pairs)}, 2022 trials to avoid {len(nct2022)}")

    cache = "/tmp/matchlab_trials_cache"  # regenerable, not shipped
    os.makedirs(cache, exist_ok=True)

    # 1. sample pairs
    cand = []
    pats = sorted((p for p in topics if p not in calib_pat), key=int)
    for p in pats:
        for lab in (2, 1, 0):
            ids = sorted(n for n, l in qrels[p].items() if l == lab and n not in nct2022 and (p, n) not in calib_pairs)
            random.Random(f"{SEED}-{p}-{lab}").shuffle(ids)
            cand += [(p, n, lab) for n in ids[: a.per_label or None]]
    if a.nr_ratio:
        c = Counter(l for _, _, l in cand)
        nr = [x for x in cand if x[2] == 0]
        random.Random(SEED + 2).shuffle(nr)
        keep = set(nr[: int(a.nr_ratio * max(c[1], c[2]))])
        cand = [x for x in cand if x[2] or x in keep]
    print(f"sampled {len(cand)} candidate pairs over {len(pats)} patients: {dict(Counter(l for _, _, l in cand))}")

    # 2. fetch trials
    ncts = sorted({n for _, n, _ in cand})
    have = sum(os.path.exists(f"{cache}/{n}.json") or os.path.exists(f"{DATA}/trials/{n}.json") for n in ncts)
    print(f"{len(ncts)} unique trials, {have} cached, fetching {len(ncts) - have}")
    prefetch(ncts, cache)
    with ThreadPoolExecutor(4) as ex:
        trials = dict(zip(ncts, ex.map(lambda n: fetch(n, cache), ncts)))

    # 3. build examples
    rows, dropped = [], Counter()
    for p, n, lab in cand:
        t = trials.get(n)
        if not t:
            dropped["trial_missing"] += 1
            continue
        if not (t.get("eligibility_criteria") or "").strip():
            dropped["no_eligibility"] += 1
            continue
        up = user_prompt(topics[p], t)
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": up}]
        if msgs_tokens(msgs) > a.max_tokens:
            dropped["too_long"] += 1
            continue
        rows.append({"patient_id": p, "nct_id": n, "label": lab, "messages": msgs})
    print("dropped", dict(dropped), "kept", len(rows))

    # 4. split by patient
    used = sorted({r["patient_id"] for r in rows}, key=int)
    rnd = random.Random(SEED)
    val_p = set(rnd.sample(used, a.val_patients))
    random.Random(SEED + 1).shuffle(rows)
    tr = [r for r in rows if r["patient_id"] not in val_p]
    va = [r for r in rows if r["patient_id"] in val_p]

    # 5. leak assertions
    for r in rows:
        assert r["patient_id"] not in calib_pat
        assert (r["patient_id"], r["nct_id"]) not in calib_pairs
        assert r["nct_id"] not in nct2022
        assert r["patient_id"] in topics  # 2021 topic id space
    assert not ({r["patient_id"] for r in tr} & {r["patient_id"] for r in va})

    meta = {"seed": SEED, "per_label": a.per_label, "nr_ratio": a.nr_ratio, "patients_used": len(used),
            "val_patients": sorted(val_p, key=int), "dropped": dict(dropped)}
    for name, part in (("train", tr), ("val", va)):
        meta[name] = {"n": len(part), "labels": dict(Counter(LABEL2VERDICT[r["label"]] for r in part)),
                      "patients": len({r["patient_id"] for r in part}), "trials": len({r["nct_id"] for r in part}),
                      "tokens": sum(msgs_tokens(r["messages"]) for r in part)}
    if a.out:  # T5-style: label-only files + pair ids for the caller's leak checks
        od = f"{HERE}/{a.out}"
        os.makedirs(od, exist_ok=True)
        for name, part in (("train", tr), ("val", va)):
            write_jsonl(f"{od}/{name}.jsonl", [
                {"messages": r["messages"] + [{"role": "assistant", "content": answer_json([], LABEL2VERDICT[r["label"]])}]}
                for r in part])
            write_jsonl(f"{od}/{name}_pairs.jsonl", [{k: r[k] for k in ("patient_id", "nct_id", "label")} for r in part])
        json.dump(meta, open(f"{od}/build_meta.json", "w"), indent=1)
        print(json.dumps(meta, indent=1))
        return

    # 6. write T1 (label only) and T3 prompt sets
    for sub in ("T1", "T3"):
        os.makedirs(f"{HERE}/{sub}", exist_ok=True)
    for name, part in (("train", tr), ("val", va)):
        write_jsonl(f"{HERE}/T1/{name}.jsonl", [
            {"messages": r["messages"] + [{"role": "assistant", "content": answer_json([], LABEL2VERDICT[r["label"]])}]}
            for r in part])
        write_jsonl(f"{HERE}/T3/prompts_{name}.jsonl", [
            {"patient_id": r["patient_id"], "nct_id": r["nct_id"], "label": r["label"], "messages": r["messages"]}
            for r in part])
    json.dump(meta, open(f"{HERE}/build_meta.json", "w"), indent=1)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
