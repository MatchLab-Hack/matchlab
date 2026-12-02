"""Consistency filter: which verdict does each rationale alone support? Keep rows matching the physician label."""
import json, asyncio, re, sys
from teacher import cli, MODEL
SYS = ('You read one sentence-level reason written by a clinical trial recruiter about a patient and a trial. Which verdict does the reason support? '
       '"eligible" = patient fits the trial and no criterion blocks enrollment; "excluded" = trial is relevant to the patient\'s condition but a criterion blocks enrollment; '
       '"not_relevant" = trial targets a condition/population the patient does not belong to. Reply with one word: eligible, excluded or not_relevant.')
async def one(t, sem, out):
    async with sem:
        try:
            r = await cli.chat.completions.create(model=MODEL, temperature=0, max_tokens=8, extra_body={"chat_template_kwargs": {"enable_thinking": False}},
                messages=[{"role": "system", "content": SYS}, {"role": "user", "content": t["reason"]}])
            m = re.search(r"not_relevant|not relevant|excluded|eligible", (r.choices[0].message.content or "").lower())
            out[t["k"]] = m.group(0).replace(" ", "_") if m else None
        except Exception as e: print("ERR", str(e)[:100], file=sys.stderr)
async def main():
    ts = [json.loads(l) for l in open("teacher.jsonl", encoding="utf-8")]
    sem, out = asyncio.Semaphore(96), {}
    await asyncio.gather(*(one(t, sem, out) for t in ts))
    json.dump(out, open("check.json", "w"))
    print(len(out))
asyncio.run(main())
