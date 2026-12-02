# Journey: training the TrialMatch specialist (2026-12-02)

What happened during the training session, in order, with the numbers. The plan and decisions live in
[PLAN.md](PLAN.md); this file records what we learned on the way.

## 1. The teacher is expensive because it thinks a lot
DeepSeek V4.1 Flash with thinking on writes ~3,000 output tokens per pair (mostly reasoning), so a pair costs
~$0.0037, 3.5x the first estimate. 18% of calls (826 of ~4,500) spent the whole 6,000-token budget thinking and
returned no answer or a JSON cut off mid-criteria.

## 2. Free recovery from the cache: almost nothing to recover, honestly
We re-read every cached teacher response (5,461 at 12:48). The content format is clean: no code fences, no `<think>`
text in the answer, no trailing prose. Failures are:

| Cause | Count | Recoverable without inventing anything? |
|---|---|---|
| Cut by max_tokens (empty answer or JSON cut mid-criteria) | 826 | No: missing verdicts and label |
| Label contradicts the model's own verdicts | 88 | No: fixing it would rewrite the label |
| Invented or missing criterion ids | 8 | No |
| Complete answer missing only its final `}` | 1 | **Yes** (parse repair) |

`parse_output` now ignores trailing text after the JSON object and closes an object whose only defect is the missing
final brace after a complete `label`. Result: **1 answer recovered, 0 regressions**. The label-correctness checks
(`validate`) are unchanged.

## 3. Where the teacher disagrees with the physicians (before the hinted retry)
1,162 disagreements on 3,397 train/dev pairs with an answer (gold: eligible 371, excluded 517, not_relevant 274):

| Cause | Pairs | Share |
|---|---|---|
| No valid answer (truncated / inconsistent) | 390 | 34% |
| Relevance: teacher said not_relevant, physicians said relevant | 238 | 20% |
| Relevance: teacher said relevant, physicians said not_relevant | 185 | 16% |
| Missed exclusion: teacher left a criterion `unknown` that physicians judged | 148 | 13% |
| Over-excluded: an exclusion judged met | 110 | 9% |
| Over-excluded: an inclusion judged not_met | 84 | 7% |
| Missing info scored not_met / exclusion logic / age limit | 7 | 1% |

Takeaways: relevance is the biggest disagreement (36%), in both directions; physicians infer more than the teacher
(it says `unknown` where they decide `excluded`) yet also exclude less on thin evidence. Age/sex limits are not a
real problem (1 case).

These causes shaped the hint for the retry pass (`HINT_BY_LABEL` in `scripts/run_model.py`): per gold label it
states whether the patient is relevant, what "fails a criterion" means to the physicians (clinical inference counts,
thin evidence does not), that a related or past condition is not enough for relevance, and to keep reasoning short
because the label is known (the truncation cause). `max_tokens` goes from 6,000 to 8,000 for that pass.
