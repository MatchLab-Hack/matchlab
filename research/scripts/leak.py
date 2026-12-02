import re, sys, json, html, collections
import pandas as pd
d = sys.argv[1]; repo = sys.argv[2]
def norm(s): return re.findall(r"[a-z0-9]+", s.lower())
def grams(t, n): return {" ".join(t[i:i+n]) for i in range(len(t)-n+1)}
# 2022 topics
x = open(d+"/topics2022.xml", encoding="utf-8").read()
t22 = [html.unescape(m) for m in re.findall(r"<topic number=\"\d+\">(.*?)</topic>", x, re.S)]
print("2022 topics", len(t22))
G13 = set().union(*[grams(norm(t), 13) for t in t22]); G8 = set().union(*[grams(norm(t), 8) for t in t22])
TOK = [set(norm(t)) for t in t22]
def check(name, texts):
    h13 = h8 = hj = 0; ex = []
    for i, s in enumerate(texts):
        tk = norm(s or "")
        g13 = grams(tk, 13) & G13; g8 = grams(tk, 8) & G8
        st = set(tk); j = max((len(st & T)/len(st | T) if st else 0) for T in TOK)
        h13 += bool(g13); h8 += bool(g8); hj += j > 0.6
        if (g13 or j > 0.6) and len(ex) < 3: ex.append((i, round(j,2), list(g13)[:1]))
    print(f"{name}: n={len(texts)} 13gram_hits={h13} 8gram_hits={h8} jaccard>0.6={hj} examples={ex}")
# NCT sets
q22 = {l.split()[2] for l in open(d+"/qrels2022.txt")}
q23 = {l.split()[2] for l in open(d+"/qrels2023.txt")}
q21 = {l.split()[2] for l in open(d+"/qrels2021.txt")}
ev = {json.loads(l)["nct_id"] for l in open(repo+"/data/pairs.jsonl")}
print("NCTs: 2023 judged", len(q23), "| overlap w/ 2022 judged", len(q23 & q22), "| overlap w/ 300-pair eval NCTs", len(q23 & ev), "| 2021 judged overlap w/ eval NCTs", len(q21 & ev))
a = pd.read_parquet(d+"/araag2_2023_processed.parquet")
check("araag2 2023 Patient", a.drop_duplicates("query_id")["Patient"].tolist())
print("araag2 2023 rows whose NCT is in our 300 eval pairs:", a["doc_id"].isin(ev).sum())
g = pd.read_parquet(d+"/tgca.parquet")
print("TGCA cols", list(g.columns)); print("TGCA patient prefixes", collections.Counter(str(p).rsplit("-",1)[0] for p in g["patient_id"]).most_common(5))
print("TGCA expert labels", g["expert_eligibility"].value_counts().to_dict())
print("TGCA trial ids in eval NCTs:", g["trial_id"].isin(ev).sum() if "trial_id" in g else "n/a")
check("TGCA notes", g.drop_duplicates("patient_id")["note"].tolist())
pp = json.load(open(d+"/pp.json", encoding="utf-8"))
check("TrialMatchAI perfect profiles", [v["raw_description"] for v in pp.values()])
print("perfect profile NCTs in 2022 judged:", len(set(pp) & q22), "in eval:", len(set(pp) & ev))
j = pd.read_parquet(d+"/jdev.parquet"); print("2001jdev cols", list(j.columns), j["label"].value_counts().to_dict())
check("2001jdev profiles", j["profile_text"].tolist())
print("2001jdev NCTs in eval:", j["trial_id"].isin(ev).sum(), "in 2022 judged:", j["trial_id"].isin(q22).sum())
