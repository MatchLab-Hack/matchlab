/**
 * The combination logic of agent mode, as pure functions. The live orchestrator and the eval hooks
 * (runPairOrchestrated) both use these, so the 300-pair eval measures exactly what the demo does.
 * Flow per trial: triage (relevant?) -> judge (eligible vs excluded, relevant trials only) -> Nemotron deep check.
 */
import type { MatchCriterion, Verdict } from "../index";
import { singleScore } from "../pairs";
import { clip } from "../text";
import type { CombineConfig, SpecialistBrief, SpecialistVerdict, TrialAgentInfo } from "./types";

export const UNCLEAR_PLEASE_CHECK = "unclear, please check" as const;
const LABEL: Record<Verdict, 0 | 1 | 2> = { not_relevant: 0, excluded: 1, eligible: 2 };

/** A subagent answer that carries no signal (failed call, confidence 0) never gates and never disagrees. */
export const usable = (s: SpecialistVerdict | undefined): s is SpecialistVerdict => !!s && s.confidence > 0;

/** Triage keeps the trial unless it says "not relevant" with at least cfg.gate confidence. */
export function passesTriage(triage: SpecialistVerdict | undefined, cfg: Pick<CombineConfig, "gate">): boolean {
  return !(usable(triage) && triage.verdict === "not_relevant" && triage.confidence >= cfg.gate);
}

/** The specialists' combined view of a trial: triage's "not relevant", else the judge, else triage's own label. */
export function specialistView(triage: SpecialistVerdict | undefined, judge: SpecialistVerdict | undefined): SpecialistVerdict | undefined {
  if (usable(triage) && triage.verdict === "not_relevant") return triage;
  if (usable(judge)) return judge;
  return usable(triage) ? triage : undefined;
}

/** Order for the deep check: most promising first (eligible > excluded > not relevant, then confidence). */
export function deepCheckOrder(view: SpecialistVerdict | undefined): number {
  if (!view) return 1.5;
  return LABEL[view.verdict] + (view.verdict === "not_relevant" ? 1 - view.confidence : view.confidence) * 0.99;
}

/**
 * A disagreement the nurse must resolve: one side calls the trial eligible and the other does not.
 * "excluded" vs "not relevant" both mean "not a match for this patient" and are not flagged.
 */
export function conflicts(a: Verdict, b: Verdict): boolean {
  return (a === "eligible") !== (b === "eligible");
}

export interface Combined {
  verdict: Verdict;
  score: number;
  info: TrialAgentInfo;
}

const brief = (s: SpecialistVerdict | undefined): SpecialistBrief | undefined => (usable(s) ? { verdict: s.verdict, confidence: s.confidence, reason: s.reason, model: s.model, live: s.live } : undefined);

/**
 * Final verdict for one trial.
 * - Not deep-checked: the specialists' view (triage drop = not relevant); score scaled down so checked trials rank first.
 * - Deep-checked: Nemotron's evidence-based verdict wins; when the specialists disagree on eligibility the trial is
 *   flagged "unclear, please check" with a follow-up question (the judge wins only at or above cfg.override).
 */
export function combine(triage: SpecialistVerdict | undefined, judge: SpecialistVerdict | undefined, nemo: { verdict: Verdict; score: number } | null, cfg: Pick<CombineConfig, "override" | "gate">): Combined {
  const view = specialistView(triage, judge);
  const base = { triage: brief(triage), judge: brief(judge), specialist: brief(view) };
  if (!nemo) {
    const v = view?.verdict ?? "not_relevant";
    // "screened out" only when triage actually dropped it (never in advisory mode, gate > 1)
    return { verdict: v, score: view ? singleScore(LABEL[v], view.confidence) * 0.4 : 0, info: { ...base, agreement: "specialist_only", status: !passesTriage(triage, cfg) ? "screened out" : "specialist only" } };
  }
  if (!view) return { verdict: nemo.verdict, score: nemo.score, info: { ...base, nemotron: nemo.verdict, agreement: "specialist_only", status: "agreed" } };
  if (!conflicts(view.verdict, nemo.verdict)) return { verdict: nemo.verdict, score: nemo.score, info: { ...base, nemotron: nemo.verdict, agreement: "agree", status: "agreed" } };
  const trustSpecialist = view.kind === "judge" && view.confidence >= cfg.override;
  const verdict = trustSpecialist ? view.verdict : nemo.verdict;
  const score = trustSpecialist ? singleScore(LABEL[verdict], view.confidence) : nemo.score;
  return { verdict, score, info: { ...base, nemotron: nemo.verdict, agreement: "disagree", status: UNCLEAR_PLEASE_CHECK } };
}

const NAME: Record<Verdict, string> = { eligible: "eligible", excluded: "excluded", not_relevant: "not relevant" };

/**
 * ask_nurse: one follow-up question for a disagreement, grounded in the deep check's own criteria
 * (an unclear criterion's question first, else the criterion that decided Nemotron's verdict). No model call.
 */
export function nurseQuestion(spec: Verdict, nemo: Verdict, criteria: MatchCriterion[]): string {
  const unclear = criteria.find((c) => c.status === "unclear" && c.question);
  if (unclear?.question) return unclear.question;
  const decisive = criteria.find((c) => c.status === "violated");
  if (decisive) return `Please confirm in the chart: ${decisive.kind === "exclusion" ? "does this exclusion apply" : "is this inclusion criterion failed"}? "${clip(decisive.text, 120)}"`;
  return `The specialists say ${NAME[spec]}, Nemotron says ${NAME[nemo]}: please review this trial's criteria in the chart.`;
}
