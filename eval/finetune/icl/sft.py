import json, re, collections
VERDICT_SYSTEM = """You are a clinical trial recruiter. Given a patient note and a clinical trial (with eligibility criteria), classify the pair:
- "eligible": the patient has the condition the trial targets, meets the inclusion criteria and no exclusion criterion applies.
- "excluded": the trial is relevant to the patient's condition, but the patient meets an exclusion criterion or fails an inclusion criterion.
- "not_relevant": the trial targets a condition or population the patient does not belong to.
Use only the patient note. Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}."""
def main():
    rows = {r["patient_id"] + "|" + r["nct_id"]: r for r in map(json.loads, open("pairs.jsonl", encoding="utf-8"))}
    te = {t["k"]: t["reason"] for t in map(json.loads, open("teacher.jsonl", encoding="utf-8"))}
    chk = json.load(open("check.json"))
    bad = re.compile(r"\b(eligible|excluded|not[ _]relevant|ineligible)\b", re.I)
    c = collections.Counter(); out = {"train": [], "val": []}
    for k, r in rows.items():
        if chk.get(k) != r["label"]: c["disagree"] += 1; continue
        rs = " ".join((te.get(k) or "").split())
        if not rs: c["empty"] += 1; continue
        if bad.search(rs): c["label_word"] += 1; rs = bad.sub("", rs)  # keep the row, strip the leak
        ans = json.dumps({"reason": rs, "label": r["label"]}, ensure_ascii=False)
        out[r["split"]].append({"messages": [{"role": "system", "content": VERDICT_SYSTEM}, {"role": "user", "content": r["user"]}, {"role": "assistant", "content": ans}]})
    for s, v in out.items():
        with open(f"sft_{s}.jsonl", "w", encoding="utf-8") as f:
            for m in v: f.write(json.dumps(m, ensure_ascii=False) + "\n")
    chars = sum(len(json.dumps(m)) for m in out["train"])
    print(dict(c), {s: len(v) for s, v in out.items()}, "approx train tokens", chars // 4)
    print(out["train"][5]["messages"][2]["content"])
if __name__ == '__main__': main()
