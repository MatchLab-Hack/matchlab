export const APP_NAME = "MatchLab";
export const TAGLINE = "Clinical trial eligibility screening with open models";
export const DISCLAIMER = "Decision support only. The physician decides. Not medical advice.";
/** What the code proves about patient data (engine/pii.ts, engine/document.ts). Use this wording, nothing stronger. */
export const PRIVACY = "Personal data is removed from patient text before every model call. Document photos are read by Nemotron 3.5 Super VL first; the extracted summary is scrubbed before matching. No database - demo patients are synthetic or public TREC cases.";
