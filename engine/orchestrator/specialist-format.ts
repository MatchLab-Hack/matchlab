/**
 * Prompt format of the MatchLab specialists, ported line by line from the training worker's
 * specialist_format.py (data/hh-specialist), so the subagents see at inference exactly what they were trained on.
 * Both specialists (triage A, eligibility judge B) share this format and system prompt.
 */
import type { Trial } from "../trials";

export const SPECIALIST_LABELS = ["eligible", "excluded", "not_relevant"] as const;
const MAX_CRITERIA_PER_SECTION = 30;
const MAX_CRITERION_CHARS = 320;
const MAX_SUMMARY_CHARS = 600;
const MAX_NOTE_CHARS = 6000;

export const SPECIALIST_SYSTEM =
  "You are MatchLab's clinical trial screening specialist. Read the patient note and the trial, then decide " +
  "the patient's eligibility as a physician would. Labels: not_relevant if the patient does not have the " +
  "condition or problem the trial targets; excluded if the patient is relevant but fails an inclusion " +
  "criterion or meets an exclusion criterion; eligible if the patient is relevant and no criterion rules " +
  'them out. Answer with JSON only: {"verdict": "eligible" | "excluded" | "not_relevant"}.';

const BULLET = /^\s*(?:[-*•·]|\d{1,2}\s*[.)]|[a-z]\s*[.)]|\(\w{1,3}\))\s+/;
const HEADER = /^\s*(inclusion|exclusion)\b[^:\n]{0,40}:?\s*$/i;
const squash = (s: string) => s.split(/\s+/).filter(Boolean).join(" ");

export function splitCriteria(text: string): [string[], string[]] {
  const sections: Record<"inclusion" | "exclusion", string[]> = { inclusion: [], exclusion: [] };
  let current: "inclusion" | "exclusion" = "inclusion";
  const item: string[] = [];
  const flush = () => {
    if (item.length) {
      const s = squash(item.join(" "));
      if (s.length > 3) sections[current].push(s.slice(0, MAX_CRITERION_CHARS));
      item.length = 0;
    }
  };
  for (const line of (text || "").replaceAll("\\<", "<").replaceAll("\\>", ">").replaceAll("\\^", "^").split(/\r\n|\r|\n/)) {
    if (!line.trim()) { flush(); continue; }
    const h = HEADER.exec(line.replaceAll("*", "").trim());
    if (h) { flush(); current = h[1].toLowerCase() as "inclusion" | "exclusion"; continue; }
    if (BULLET.test(line)) { flush(); item.push(line.replace(BULLET, "")); }
    else item.push(line.trim());
  }
  flush();
  return [sections.inclusion.slice(0, MAX_CRITERIA_PER_SECTION), sections.exclusion.slice(0, MAX_CRITERIA_PER_SECTION)];
}

const SEX: Record<string, string> = { ALL: "All", MALE: "Male", FEMALE: "Female", "": "All" };
const sexOf = (v?: string) => { const s = (v || "").trim(); return SEX[s.toUpperCase()] ?? s; };
const ageOf = (v?: string) => (v || "").trim() || "N/A";

export function renderTrial(t: Trial): string {
  const [inc, exc] = splitCriteria(t.eligibilityCriteria);
  const summary = squash(t.summary || "").slice(0, MAX_SUMMARY_CHARS);
  const lines = [
    `TRIAL ${t.nctId}: ${squash(t.title || "")}`,
    `Conditions: ${t.conditions.join(", ") || "not listed"}`,
    `Sex: ${sexOf(t.sex)} | Age: ${ageOf(t.minAge)} to ${ageOf(t.maxAge)} | Healthy volunteers: N/A`,
  ];
  if (summary) lines.push(`Summary: ${summary}`);
  lines.push("INCLUSION CRITERIA:");
  lines.push(...(inc.length ? inc.map((c, i) => `I${i + 1}. ${c}`) : ["(none listed)"]));
  lines.push("EXCLUSION CRITERIA:");
  lines.push(...(exc.length ? exc.map((c, i) => `E${i + 1}. ${c}`) : ["(none listed)"]));
  return lines.join("\n");
}

export function specialistUserMessage(note: string, t: Trial): string {
  return `PATIENT NOTE:\n${squash(note || "").slice(0, MAX_NOTE_CHARS)}\n\n${renderTrial(t)}`;
}

export function specialistMessages(note: string, t: Trial) {
  return [
    { role: "system" as const, content: SPECIALIST_SYSTEM },
    { role: "user" as const, content: specialistUserMessage(note, t) },
  ];
}
