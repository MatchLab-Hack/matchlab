"""Blind teacher (Nemotron 3 Super 120B, thinking off): Protocol A prompt, reason-first JSON. Rejection sampling vs physician label."""
import json, os, re, sys, asyncio
from teacher import cli, MODEL
from sft import VERDICT_SYSTEM
SYS = VERDICT_SYSTEM.replace('Reply ONLY with JSON: {"label":"not_relevant"|"excluded"|"eligible","reason":"<one short sentence>"}.',
      'Reply ONLY with JSON: {"reason":"<1-2 sentences naming the decisive patient fact and trial criterion>","label":"not_relevant"|"excluded"|"eligible"}.')
assert SYS != VERDICT_SYSTEM
LAB = re.compile(r'"label"\s*:\s*"(eligible|excluded|not_relevant)"')
async def one(r, sem, fh):
    async with sem:
        for att in range(4):
            try:
                x = await cli.chat.completions.create(model=MODEL, temperature=0, max_tokens=400, extra_body={"chat_template_kwargs": {"enable_thinking": False}},
                    messages=[{"role": "system", "content": SYS}, {"role": "user", "content": r["user"]}])
                c = x.choices[0].message.content or ""; m = LAB.search(c)
                try: reason = json.loads(c[c.index("{"):c.rindex("}") + 1]).get("reason", "")
                except Exception: reason = ""
                fh.write(json.dumps({"k": r["patient_id"] + "|" + r["nct_id"], "gold": r["label"], "pred": m.group(1) if m else None, "reason": reason, "in": x.usage.prompt_tokens, "out": x.usage.completion_tokens}, ensure_ascii=False) + "\n"); fh.flush(); return
            except Exception as e:
                await asyncio.sleep(2 ** att)
async def main():
    rows = [json.loads(l) for l in open("pairs.jsonl", encoding="utf-8")]
    done = {json.loads(l)["k"] for l in open("blind.jsonl", encoding="utf-8")} if os.path.exists("blind.jsonl") else set()
    sem = asyncio.Semaphore(64)
    with open("blind.jsonl", "a", encoding="utf-8") as fh:
        await asyncio.gather(*(one(r, sem, fh) for r in rows if r["patient_id"] + "|" + r["nct_id"] not in done))
asyncio.run(main())
