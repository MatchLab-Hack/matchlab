#!/usr/bin/env python3
"""Build T1 (and the T3 prompt set) from TREC CT 2021 ONLY.

Inputs : topics2021.xml, qrels2021.txt (https://trec.nist.gov/data/trials/), trial text from the
         hh-eligo-data cache or ClinicalTrials.gov API v2 (polite: 4 workers, retry/backoff).
Leak rules (asserted at the end):
  * only 2021 topics/qrels; nothing from 2022 is read except the 300 NCT ids in pairs.jsonl,
    which are used purely as an EXCLUSION list;
  * the 30 calibration PATIENTS are excluded entirely (stricter than excluding the 150 pairs);
  * validation is split by patient, so val patients never occur in train.
Usage: python build_dataset.py [--raw data/raw] [--per-label 24] [--val-patients 5]
Outputs: data/T1/{train,val}.jsonl (label only), data/prompts_{train,val}.jsonl (input of teacher_label.py), runs/T1/build_meta.json
"""
import argparse, html, json, os, random, re, sys, time, urllib.request, urllib.error
from concurrent.futures import ThreadPoolExecutor
from collections import Counter, defaultdict

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import *  # noqa
from common import DATA as DATA_ROOT  # noqa

DATA = eligo_data()  # calibration split, 2022 test pairs (exclusion list only), trial cache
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
            rec = {
                "nct_id": nct,
                "title": s["identificationModule"].get("briefTitle"),
                "brief_summary": s.get("descriptionModule", {}).get("briefSummary"),
                "conditions": s.get("conditionsModule", {}).get("conditions", []),
                "overall_status": s.get("statusModule", {}).get("overallStatus"),
                "eligibility_criteria": s.get("eligibilityModule", {}).get("eligibilityCriteria"),
                "min_age": s.get("eligibilityModule", {}).get("minimumAge"),
                "max_age": s.get("eligibilityModule", {}).get("maximumAge"),
                "sex": s.get("eligibilityModule", {}).get("sex"),
                "healthy_volunteers": s.get("eligibilityModule", {}).get("healthyVolunteers"),
            }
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
    ap.add_argument("--raw", default=os.path.join(__import__("common").DATA, "raw"), help="TREC 2021 topics/qrels; downloaded here if missing")
    ap.add_argument("--cache", default="/tmp/matchlab_trials_cache")
    ap.add_argument("--per-label", type=int, default=24)
    ap.add_argument("--val-patients", type=int, default=5)
    ap.add_argument("--max-tokens", type=int, default=7000)
    a = ap.parse_args()

    os.makedirs(a.raw, exist_ok=True)
    for fn in ("topics2021.xml", "qrels2021.txt"):
        if not os.path.exists(f"{a.raw}/{fn}"):
            urllib.request.urlretrieve(f"https://trec.nist.gov/data/trials/{fn}", f"{a.raw}/{fn}")
    topics = parse_topics(f"{a.raw}/topics2021.xml")
    qrels = parse_qrels(f"{a.raw}/qrels2021.txt")
    assert len(topics) == 75, len(topics)

    calib_pat = {str(p["id"]) for p in read_jsonl(f"{DATA}/calib_patients.jsonl")}
    calib_pairs = {(str(r["patient_id"]), r["nct_id"]) for r in read_jsonl(f"{DATA}/calib_pairs.jsonl")}
    nct2022 = {r["nct_id"] for r in read_jsonl(f"{DATA}/pairs.jsonl")}  # exclusion list only
    assert all(topics[p] for p in calib_pat)
    print(f"topics {len(topics)}, calib patients {len(calib_pat)}, calib pairs {len(calib_pairs)}, 2022 trials to avoid {len(nct2022)}")

    cache = a.cache  # regenerable, not shipped
    os.makedirs(cache, exist_ok=True)

    # 1. sample pairs
    cand = []
    pats = sorted((p for p in topics if p not in calib_pat), key=int)
    for p in pats:
        for lab in (2, 1, 0):
            ids = sorted(n for n, l in qrels[p].items() if l == lab and n not in nct2022 and (p, n) not in calib_pairs)
            random.Random(f"{SEED}-{p}-{lab}").shuffle(ids)
            cand += [(p, n, lab) for n in ids[: a.per_label]]
    print(f"sampled {len(cand)} candidate pairs over {len(pats)} patients")

    # 2. fetch trials
    ncts = sorted({n for _, n, _ in cand})
    have = sum(os.path.exists(f"{cache}/{n}.json") or os.path.exists(f"{DATA}/trials/{n}.json") for n in ncts)
    print(f"{len(ncts)} unique trials, {have} cached, fetching {len(ncts) - have}")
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

    # 6. write T1 (label only) and T3 prompt sets
    t1 = data_dir("T1")
    for name, part in (("train", tr), ("val", va)):
        write_jsonl(f"{t1}/{name}.jsonl", [
            {"messages": r["messages"] + [{"role": "assistant", "content": answer_json([], LABEL2VERDICT[r["label"]])}]}
            for r in part])
        write_jsonl(f"{DATA_ROOT}/prompts_{name}.jsonl", [
            {"patient_id": r["patient_id"], "nct_id": r["nct_id"], "label": r["label"], "messages": r["messages"]}
            for r in part])
    meta = {"seed": SEED, "per_label": a.per_label, "patients_used": len(used), "val_patients": sorted(val_p, key=int),
            "dropped": dict(dropped)}
    for name, part in (("train", tr), ("val", va)):
        meta[name] = {"n": len(part), "labels": dict(Counter(LABEL2VERDICT[r["label"]] for r in part)),
                      "patients": len({r["patient_id"] for r in part}), "trials": len({r["nct_id"] for r in part}),
                      "tokens": sum(msgs_tokens(r["messages"]) for r in part)}
    json.dump(meta, open(f"{runs_dir('T1')}/build_meta.json", "w"), indent=1)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
