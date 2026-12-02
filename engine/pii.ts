/** Rule-based PII scrubber, applied to every patient text before it reaches any model. */
const RULES: [RegExp, string][] = [
  [/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[EMAIL]"],
  [/\b(?:https?:\/\/|www\.)\S+/gi, "[URL]"],
  [/\b(?:\+?\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{3,5}\b/g, "[PHONE]"],
  [/\b\d{3}-\d{2}-\d{4}\b/g, "[ID]"],
  [/\b(?:MRN|SSN|ID|Patient ID|Insurance(?: No\.?)?|DOB)\s*[:#]?\s*[A-Z0-9-]{4,}\b/gi, "[ID]"],
  // Numeric dates first, so a dotted date of birth ("DOB: 01.01.1957") is scrubbed whole before the label rule runs.
  [/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b/g, "[DATE]"],
  [/\b\d{4}-\d{2}-\d{2}\b/g, "[DATE]"],
  [/\b\d{1,2}(?:st|nd|rd|th)?\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?,?\s+\d{4}\b/gi, "[DATE]"],
  [/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi, "[DATE]"],
  [/\b(?:born|dob|date of birth)\s*(?:on|:)?\s*(?:\[DATE\]|[^.,;\n]{4,30})/gi, "[DATE OF BIRTH]"],
  [/\b\d{1,5}\s+(?:[A-Z][a-z]+\s+){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Strasse|Straße|Weg|Platz)\b\.?(?:,?\s+\d{4,5}\s+[A-Z][a-z]+)?/g, "[ADDRESS]"],
  [/\b[A-Z][a-zäöüß]+(?:straße|strasse|weg|platz)\s+\d+[a-z]?\b/g, "[ADDRESS]"],
  [/\b(?:Mr|Mrs|Ms|Miss|Mx|Dr|Prof|Herr|Frau)\.?\s+[A-Z][a-zäöüß'-]+(?:\s+[A-Z][a-zäöüß'-]+)?/g, "[NAME]"],
  [/\b(?:patient|name|pt)\s*(?:name)?\s*(?:is|:)\s+[A-Z][a-zäöüß'-]+(?:\s+[A-Z][a-zäöüß'-]+){0,2}/g, "[NAME]"],
];

export function scrubPII(text: string): { text: string; redactions: number } {
  let n = 0;
  let out = text;
  for (const [re, rep] of RULES) out = out.replace(re, () => (n++, rep));
  return { text: out, redactions: n };
}
