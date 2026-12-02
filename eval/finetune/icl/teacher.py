"""Gold-conditioned rationales from open Nemotron Super 120B (thinking off). Never Claude/GPT. Cached per pair."""
import json, os, asyncio, sys
from openai import AsyncOpenAI
def key():
    for line in open(r"C:\Users\rryou\Downloads\accel hack\.env", encoding="utf-8"):
        if line.strip().startswith("NEBIUS_API_KEY="): return line.split("=", 1)[1].strip().strip('"').strip("'")
cli = AsyncOpenAI(base_url="https://api.tokenfactory.nebius.com/v1/", api_key=key(), timeout=120, max_retries=3)
MODEL = "nvidia/nemotron-3-super-120b-a12b"
SYS = """You are a senior clinical trial recruiter writing the one reason behind a screening verdict that physicians already decided.
Definitions: "eligible" = patient has the condition the trial targets, meets the inclusion criteria and no exclusion applies. "excluded" = trial is relevant to the patient's condition but the patient meets an exclusion criterion or fails an inclusion criterion. "not_relevant" = the trial targets a condition or population the patient does not belong to.
Write 1-3 short sentences that justify the given verdict from the patient note and the trial: name the patient's relevant condition/facts and the decisive trial criterion or target condition. Start with the patient's facts and end with the decisive criterion; never use the words eligible, excluded or not relevant. Do not mention that the verdict was given to you, do not hedge, do not contradict the verdict. Plain text only."""
async def one(r, sem, out):
    async with sem:
        try:
            resp = await cli.chat.completions.create(model=MODEL, temperature=0, max_tokens=220,
                extra_body={"chat_template_kwargs": {"enable_thinking": False}},
                messages=[{"role": "system", "content": SYS}, {"role": "user", "content": r["user"] + f"\n\nVERDICT: {r['label']}\nReason:"}])
            txt = (resp.choices[0].message.content or "").strip()
            u = resp.usage
            out.write(json.dumps({"k": r["patient_id"] + "|" + r["nct_id"], "reason": txt, "in": u.prompt_tokens, "out": u.completion_tokens}, ensure_ascii=False) + "\n"); out.flush()
        except Exception as e:
            print("ERR", r["nct_id"], str(e)[:120], file=sys.stderr)
async def main():
    rows = [json.loads(l) for l in open("pairs.jsonl", encoding="utf-8")]
    done = {json.loads(l)["k"] for l in open("teacher.jsonl", encoding="utf-8")} if os.path.exists("teacher.jsonl") else set()
    todo = [r for r in rows if r["patient_id"] + "|" + r["nct_id"] not in done]
    print("todo", len(todo), flush=True)
    sem = asyncio.Semaphore(int(sys.argv[1]) if len(sys.argv) > 1 else 48)
    with open("teacher.jsonl", "a", encoding="utf-8") as out:
        await asyncio.gather(*(one(r, sem, out) for r in todo))
if __name__ == "__main__": asyncio.run(main())
