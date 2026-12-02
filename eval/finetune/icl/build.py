"""Build Protocol-A SFT pairs from TREC CT 2021 (non-calib patients only, test NCTs dropped)."""
import json, random, collections
ROOT = r"C:\Users\rryou\Downloads\accel hack"
NT, ML = ROOT + r"\nemotron-training\data", ROOT + r"\matchlab\data"
jl = lambda f: [json.loads(l) for l in open(f, encoding="utf-8") if l.strip()]
calib = {str(r["patient_id"]) for r in jl(ML + r"\calib_pairs.jsonl")}
test_ncts = {r["nct_id"] for r in jl(ML + r"\pairs.jsonl")}
topics = json.load(open(NT + r"\topics.json", encoding="utf-8"))["2021"]
calib_text = {str(r["id"]): r["text"] for r in jl(ML + r"\calib_patients.jsonl")}
# check patient text identical to the bench's 2021 file
same = sum(1 for k, v in calib_text.items() if str(topics.get(k, "")).strip() == v.strip())
if __name__ == "__main__": print("calib text identical:", same, "/", len(calib_text), "| topics type", type(next(iter(topics.values()))))
trials = {t["nct_id"]: t for t in jl(NT + r"\trials.jsonl")}
pairs = jl(NT + r"\pairs_train.jsonl") + jl(NT + r"\pairs_dev.jsonl")
lab = {"eligible": "eligible", "excluded": "excluded", "not_relevant": "not_relevant", "not relevant": "not_relevant"}
def as_list(v):
    if isinstance(v, list): return v
    try: return json.loads(v)
    except Exception: return [v] if v else []
def render(nct):
    import os
    p = os.path.join(ML, "trials", nct + ".json")
    if os.path.exists(p):
        r = json.load(open(p, encoding="utf-8"))
        title, summ, cond, sex, mn, mx, crit = r.get("title") or "", r.get("brief_summary") or "", r.get("conditions") or [], r.get("sex"), r.get("min_age"), r.get("max_age"), r.get("eligibility_criteria") or ""
    else:
        t = trials[nct]
        title, summ, cond = t.get("title") or "", t.get("summary") or "", as_list(t.get("conditions"))
        sex = (t.get("sex") or "").upper() or None
        na = lambda a: None if not a or a in ("N/A", "None") else a
        mn, mx = na(t.get("min_age")), na(t.get("max_age"))
        inc, exc = as_list(t.get("inclusion")), as_list(t.get("exclusion"))
        crit = ""
        if inc: crit += "Inclusion Criteria:\n\n" + "\n".join("* " + c for c in inc)
        if exc: crit += ("\n\n" if crit else "") + "Exclusion Criteria:\n\n" + "\n".join("* " + c for c in exc)
    head = f"{nct}: {title}\nConditions: {', '.join(cond)}\nSex: {sex if sex is not None else 'ALL'}; Age: {mn if mn is not None else '?'} - {mx if mx is not None else '?'}"
    return f"{head}\nSummary: {summ[:800]}\nCriteria:\n{crit[:5000]}"
def main():
    rows, drop = [], collections.Counter()
    for p in pairs:
        tid = str(p["topic"])
        if tid in calib: drop["calib"] += 1; continue
        if p["nct_id"] in test_ncts: drop["test_nct"] += 1; continue
        if p["nct_id"] not in trials: drop["no_trial"] += 1; continue
        pt = topics[tid] if isinstance(topics[tid], str) else topics[tid].get("text")
        rows.append({"patient_id": tid, "nct_id": p["nct_id"], "label": lab[p["gold"]], "user": f"PATIENT:\n{pt}\n\nTRIAL:\n{render(p['nct_id'])}"})
    print("kept", len(rows), dict(drop), collections.Counter(r["label"] for r in rows), "patients", len({r["patient_id"] for r in rows}))
    random.seed(7)
    pats = sorted({r["patient_id"] for r in rows}, key=int); random.shuffle(pats)
    val_p = set(pats[:3])
    for r in rows: r["split"] = "val" if r["patient_id"] in val_p else "train"
    with open("pairs.jsonl", "w", encoding="utf-8") as f:
        for r in rows: f.write(json.dumps(r, ensure_ascii=False) + "\n")
    print("val patients", sorted(val_p), sum(r["split"] == "val" for r in rows))
    print(rows[0]["user"][:1500])
if __name__ == '__main__': main()
