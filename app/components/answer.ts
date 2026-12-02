/** Answer shaping for Ask MatchLab: a short 1-3 sentence lead, with the full text one click away. */

const MAX_CHARS = 280;
const MAX_SENTENCES = 3;

/** Plain text: no markdown emphasis, code ticks or list bullets, single spaces. */
export function plainAnswer(s: string): string {
  return s
    .replace(/\*\*(.+?)\*\*|__(.+?)__/g, "$1$2")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^\s*(?:[-*•]|\d+[.)])\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

/** Split into sentences, ignoring dots inside common abbreviations and numbers. */
function sentences(s: string): string[] {
  const out: string[] = [];
  const re = /[.!?]+["”')\]]*(?=\s+[A-Z0-9"“(])/g;
  let start = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    const end = m.index + m[0].length;
    if (/\b(?:e\.g|i\.e|vs|approx|incl|Dr|No|ca)\.$/i.test(s.slice(start, end))) continue;
    out.push(s.slice(start, end).trim());
    start = end;
  }
  const rest = s.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/** Cut at the last word boundary before max, dropping dangling punctuation. */
function cutAtWord(s: string, max: number): string {
  if (s.length <= max) return s;
  const head = s.slice(0, max + 1);
  const at = head.lastIndexOf(" ");
  return (at > max * 0.5 ? head.slice(0, at) : s.slice(0, max)).replace(/[\s,;:(\-]+$/, "") + "...";
}

/** The short form shown by default, and whether it hides anything. */
export function shortAnswer(answer: string): { short: string; full: string; truncated: boolean } {
  const full = plainAnswer(answer);
  const parts = sentences(full);
  let short = parts[0] ?? "";
  for (let i = 1; i < Math.min(parts.length, MAX_SENTENCES); i++) {
    const next = `${short} ${parts[i]}`;
    if (next.length > MAX_CHARS) break;
    short = next;
  }
  short = cutAtWord(short, MAX_CHARS);
  return { short, full, truncated: short !== full };
}
