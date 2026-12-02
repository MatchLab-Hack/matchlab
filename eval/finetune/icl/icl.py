"""Protocol A (eval/bench) with retrieved TREC 2021 rationale demos as prior chat turns. Token Factory serverless only.
usage: python icl.py <model> <split trec2021|trec2022> <k_per_class> <tag> [conc]"""
import json, os, re, sys, time, asyncio, hashlib
import numpy as np
from sklearn.feature_extraction.text import TfidfVectorizer
from teacher import cli
from build import render, ML  # same trial rendering as the training file (protocol trialToPrompt)
from sft import VERDICT_SYSTEM
PRICE = {"nvidia/nemotron-3-super-120b-a12b": (0.2, 0.8), "nvidia/NVIDIA-Nemotron-3-Nano-30B-A3B": (0.06, 0.24), "nvidia/Nemotron-3.5-Super-VL": (0.3, 0.9)}
LAB = re.compile(r'"label"\s*:\s*"(eligible|excluded|not_relevant)"')
V = ["not_relevant", "excluded", "eligible"]
model, split, k, tag = sys.argv[1], sys.argv[2], int(sys.argv[3]), sys.argv[4]
ORDER = os.environ.get("ORDER", "reason")
conc = int(sys.argv[5]) if len(sys.argv) > 5 else 32
if split == "trec2022" and not os.path.exists("FROZEN.json"): sys.exit("refuse: trec2022 needs FROZEN.json")
if split == "trec2022":
    fz = json.load(open("FROZEN.json"))
    if (model, k, ORDER) != (fz["model"], fz["k_per_class"], fz.get("order", "reason")): sys.exit(f"refuse: frozen config is {fz}")
jl = lambda f: [json.loads(l) for l in open(f, encoding="utf-8") if l.strip()]
pre = "calib_" if split == "trec2021" else ""
pats = {str(r["id"]): r["text"] for r in jl(os.path.join(ML, pre + "patients.jsonl"))}
pairs = jl(os.path.join(ML, pre + "pairs.jsonl"))
# demo pool: label-consistent rationales, 45 non-calib 2021 patients (no calib, no 2022 patient, no 2022 test trial)
sft = jl("sft_train.jsonl") + jl("sft_val.jsonl")
pool = [{"user": m["messages"][1]["content"], "ans": m["messages"][2]["content"], "label": json.loads(m["messages"][2]["content"])["label"]} for m in sft]
vec = TfidfVectorizer(sublinear_tf=True, stop_words="english", max_features=200000).fit([p["user"] for p in pool])
P = vec.transform([p["user"] for p in pool])
by = {l: np.array([i for i, p in enumerate(pool) if p["label"] == l]) for l in V}
def demos(user):
    if k == 0: return []
    s = (P @ vec.transform([user]).T).toarray().ravel()
    pick = []
    for l in V: pick += [(s[i], i) for i in by[l][np.argsort(-s[by[l]])[:k]]]
    pick.sort()  # most similar last
    out = []
    for _, i in pick:
        a = pool[i]["ans"]
        if ORDER == "label": j = json.loads(a); a = json.dumps({"label": j["label"], "reason": j["reason"]}, ensure_ascii=False)
        out += [{"role": "user", "content": pool[i]["user"]}, {"role": "assistant", "content": a}]
    return out
os.makedirs("results", exist_ok=True)
outf = f"results/{tag}.jsonl"
done = {(r["patientId"], r["nctId"]) for r in jl(outf)} if os.path.exists(outf) else set()
async def one(p, sem, fh):
    pid, nct = str(p["patient_id"]), p["nct_id"]
    user = f"PATIENT:\n{pats[pid]}\n\nTRIAL:\n{render(nct)}"
    msgs = [{"role": "system", "content": VERDICT_SYSTEM}] + demos(user) + [{"role": "user", "content": user}]
    async with sem:
        rec = {"patientId": pid, "nctId": nct, "label": p["label"]}
        for att in range(6):
            t0 = time.perf_counter()
            try:
                r = await cli.chat.completions.create(model=model, messages=msgs, temperature=0, max_tokens=16000, extra_body={"chat_template_kwargs": {"enable_thinking": False}})
                c = r.choices[0].message.content or ""
                m = LAB.search(c); u = r.usage; pi, po = PRICE.get(model, (0, 0))
                rec.update(pred=V.index(m.group(1)) if m else -1, finish=r.choices[0].finish_reason, latencyMs=round((time.perf_counter() - t0) * 1000),
                           inputTokens=u.prompt_tokens, outputTokens=u.completion_tokens, costUsd=(u.prompt_tokens * pi + u.completion_tokens * po) / 1e6, attempts=att + 1, content=c)
                break
            except Exception as e:
                rec.update(pred=-1, error=str(e)[:200], latencyMs=0, inputTokens=0, outputTokens=0, costUsd=0, attempts=att + 1)
                await asyncio.sleep(min(30, 2 ** att))
        fh.write(json.dumps(rec, ensure_ascii=False) + "\n"); fh.flush()
async def main():
    todo = [p for p in pairs if (str(p["patient_id"]), p["nct_id"]) not in done]
    sem = asyncio.Semaphore(conc)
    with open(outf, "a", encoding="utf-8") as fh: await asyncio.gather(*(one(p, sem, fh) for p in todo))
    rs = jl(outf); y = np.array([r["label"] for r in rs]); yp = np.array([r["pred"] for r in rs])
    f1 = np.mean([2 * ((yp == c) & (y == c)).sum() / max(1, (yp == c).sum() + (y == c).sum()) for c in range(3)])
    lat = sorted(r["latencyMs"] for r in rs if r["latencyMs"])
    print(f"{tag}: n {len(rs)} acc {(y == yp).mean():.3f} macroF1 {f1:.3f} invalid {(yp < 0).sum()} $/patient {sum(r['costUsd'] for r in rs) / len(set(r['patientId'] for r in rs)):.4f} p50 {lat[len(lat)//2]} p95 {lat[int(len(lat)*.95)]}")
asyncio.run(main())
