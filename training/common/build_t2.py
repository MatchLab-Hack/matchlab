#!/usr/bin/env python3
"""Build T2 from the SIGIR 2016 cohort (Koopman & Zuccon), as mirrored by TrialGPT (ncbi-nlp/TrialGPT dataset/sigir).

Source files (public, no registration; original: https://doi.org/10.4225/08/5714557510C17, CC BY-SA 4.0):
  queries.jsonl (58 patient topics), qrels/test.tsv (query-id, corpus-id, score 0/1/2), corpus.jsonl (3620 trials)
Label scheme is identical to TREC CT: 0 not relevant, 1 excluded, 2 eligible.
Trial text is re-fetched from ClinicalTrials.gov API v2 (same prompt format as T1 and the 2022 test set); the 2015
corpus text is the fallback.
Leak rules: drop any trial that is in the TREC 2022 test pairs (300) or anywhere in the 2022 qrels; drop any SIGIR
patient whose note is a near duplicate (5-gram Jaccard >= 0.5) of a 2022 topic. Counts are printed and asserted.
Usage: build_t2.py --sigir /tmp/hht/sigir --raw /tmp/hht/raw
T5 mode: --nr-ratio 1.5 (not_relevant = R x max(eligible, excluded)) --out T5/sigir (also writes <split>_pairs.jsonl).
"""
import argparse, json, os, random, re, sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from matchlab_common import *  # noqa
from build_data import fetch, prefetch, parse_topics, DATA  # noqa

HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SEED = 20160001


def shingles(t, n=5):
    w = re.findall(r"\w+", t.lower())
    return {" ".join(w[i:i + n]) for i in range(max(1, len(w) - n + 1))}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--sigir", required=True)
    ap.add_argument("--raw", required=True, help="dir with topics2021.xml (for the patient overlap report)")
    ap.add_argument("--n-not-relevant", type=int, default=650)
    ap.add_argument("--nr-ratio", type=float, default=0, help="if set, n_not_relevant = R x max(eligible, excluded)")
    ap.add_argument("--out", default="T2", help="output folder under training/")
    ap.add_argument("--val-patients", type=int, default=6)
    ap.add_argument("--max-tokens", type=int, default=7000)
    a = ap.parse_args()

    q = {r["_id"]: r["text"] for r in read_jsonl(f"{a.sigir}/queries.jsonl")}
    corpus = {r["_id"]: r for r in read_jsonl(f"{a.sigir}/corpus.jsonl")}
    qrels = defaultdict(dict)
    for i, line in enumerate(open(f"{a.sigir}/q.tsv")):
        p = line.split()
        if i and len(p) == 3:
            qrels[p[0]][p[1]] = int(p[2])
    nrows = sum(len(v) for v in qrels.values())

    # ---- leak checks against 2022 (read-only, exclusion lists) ----
    n22_test = {r["nct_id"] for r in read_jsonl(f"{DATA}/pairs.jsonl")}
    n22_all = {l.split()[2] for l in open(f"{a.sigir}/qrels2022.txt") if len(l.split()) == 4}
    t22 = [t for t in parse_topics(f"{a.sigir}/topics2022.xml").values()]
    t21 = list(parse_topics(f"{a.raw}/topics2021.xml").values())
    sh22 = [shingles(t) for t in t22]
    sh21 = [shingles(t) for t in t21]
    dup_pat = {}
    for pid, text in q.items():
        s = shingles(text)
        j22 = max(len(s & x) / len(s | x) for x in sh22)
        j21 = max(len(s & x) / len(s | x) for x in sh21)
        dup_pat[pid] = (round(j22, 3), round(j21, 3))
    leak_pat = {p for p, (j22, _) in dup_pat.items() if j22 >= 0.5}
    overlap_test = {n for v in qrels.values() for n in v} & n22_test
    overlap_all = {n for v in qrels.values() for n in v} & n22_all
    print(f"SIGIR: {len(q)} patients, {nrows} judged pairs, {len({n for v in qrels.values() for n in v})} trials")
    print(f"max 5-gram Jaccard vs 2022 topics: {max(j for j, _ in dup_pat.values())}; vs 2021 topics: {max(j for _, j in dup_pat.values())}; "
          f"patients >=0.5 vs 2022: {len(leak_pat)}")
    print(f"trial overlap with 2022 test pairs: {len(overlap_test)}; with any 2022 qrels trial: {len(overlap_all)}")

    # ---- sample ----
    pairs = [(p, n, l) for p, v in qrels.items() if p in q and p not in leak_pat for n, l in v.items()
             if n not in n22_all and n in corpus]
    by = defaultdict(list)
    for x in pairs:
        by[x[2]].append(x)
    rnd = random.Random(SEED)
    rnd.shuffle(by[0])
    n_nr = int(a.nr_ratio * max(len(by[2]), len(by[1]))) if a.nr_ratio else a.n_not_relevant
    sel = by[2] + by[1] + by[0][:n_nr]
    cache = "/tmp/matchlab_trials_cache"
    os.makedirs(cache, exist_ok=True)
    ncts = sorted({n for _, n, _ in sel})
    prefetch(ncts, cache)
    with ThreadPoolExecutor(4) as ex:
        trials = dict(zip(ncts, ex.map(lambda n: fetch(n, cache), ncts)))

    rows, dropped = [], Counter()
    for p, n, l in sel:
        t = trials.get(n)
        if not t or not (t.get("eligibility_criteria") or "").strip():
            c = corpus[n]
            t = {"nct_id": n, "title": c.get("title"), "brief_summary": None, "conditions": [], "sex": None,
                 "min_age": None, "max_age": None, "eligibility_criteria": c["text"]}
            dropped["fallback_to_2015_corpus_text"] += 1
        msgs = [{"role": "system", "content": SYSTEM_PROMPT}, {"role": "user", "content": user_prompt(q[p], t)}]
        if msgs_tokens(msgs) > a.max_tokens:
            dropped["too_long"] += 1
            continue
        rows.append({"patient_id": p, "nct_id": n, "label": l, "messages": msgs})
    used = sorted({r["patient_id"] for r in rows})
    val_p = set(random.Random(SEED + 1).sample(used, a.val_patients))
    random.Random(SEED + 2).shuffle(rows)
    tr = [r for r in rows if r["patient_id"] not in val_p]
    va = [r for r in rows if r["patient_id"] in val_p]

    assert not ({r["nct_id"] for r in rows} & n22_all), "2022 trial leak"
    assert not ({r["nct_id"] for r in rows} & n22_test)
    assert not ({r["patient_id"] for r in rows} & leak_pat)
    assert not ({r["patient_id"] for r in tr} & {r["patient_id"] for r in va})

    od = f"{HERE}/{a.out}"
    os.makedirs(od, exist_ok=True)
    for name, part in (("train", tr), ("val", va)):
        if a.out != "T2":
            write_jsonl(f"{od}/{name}_pairs.jsonl", [{k: r[k] for k in ("patient_id", "nct_id", "label")} for r in part])
        write_jsonl(f"{od}/{name}.jsonl", [
            {"messages": r["messages"] + [{"role": "assistant", "content": answer_json([], LABEL2VERDICT[r["label"]])}]} for r in part])
    meta = {"source": "ncbi-nlp/TrialGPT dataset/sigir (mirror of CSIRO csiro:17152, CC BY-SA 4.0)", "dropped": dict(dropped),
            "excluded_trials_in_2022_qrels": len(overlap_all), "trial_overlap_with_2022_test_pairs": len(overlap_test),
            "patients_near_duplicate_of_2022_topic": len(leak_pat), "max_jaccard_vs_2022": max(j for j, _ in dup_pat.values()),
            "max_jaccard_vs_2021": max(j for _, j in dup_pat.values()), "val_patients": sorted(val_p)}
    for name, part in (("train", tr), ("val", va)):
        meta[name] = {"n": len(part), "labels": dict(Counter(LABEL2VERDICT[r["label"]] for r in part)),
                      "patients": len({r["patient_id"] for r in part}), "tokens": sum(msgs_tokens(r["messages"]) for r in part)}
    json.dump(meta, open(f"{od}/build_meta.json", "w"), indent=1)
    print(json.dumps(meta, indent=1))


if __name__ == "__main__":
    main()
