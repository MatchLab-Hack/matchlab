/**
 * Model-family palette for every MatchLab chart (eval page, deck, video). JSON copy: public/eval/palette.json.
 * Validated with the dataviz skill's validate_palette.js on white (#ffffff), family slots in plot order:
 * #76B900, #A9482A, #2F62C8, #5E9C8A, #9A6BD0 -> lightness band PASS, CVD (deutan/protan/tritan) adjacent ΔE >= 13 PASS,
 * normal-vision ΔE >= 20 PASS; NVIDIA green is below 3:1 contrast on white, so every mark carries a visible text label.
 * gpt-oss is deliberately low-chroma (grey-green) and GPT / BM25 are neutrals: they are always labelled too.
 * Shape carries the second encoding: open weights = filled dot, closed (comparison only) = hollow ring.
 */
export type Family = "nemotron" | "claude" | "gpt" | "deepseek" | "gpt-oss" | "qwen" | "specialist" | "system" | "none";

export const FAMILY_COLOR: Record<Family, string> = {
  nemotron: "#76B900", // NVIDIA green
  claude: "#A9482A", // Anthropic clay
  gpt: "#1F2328", // OpenAI near-black
  deepseek: "#2F62C8", // blue
  "gpt-oss": "#5E9C8A", // grey-green
  qwen: "#9A6BD0", // violet
  specialist: "#2E8B57", // fine-tuned MatchLab specialists (Qwen base), Nemotron-adjacent green
  system: "#4C8C00", // MatchLab product systems built on Nemotron
  none: "#B8BEC8", // no AI (BM25)
};

/** Shades inside the Nemotron family, darkest = largest model. The live MatchLab model uses the brand green. */
export const NEMOTRON_SHADES: Record<string, string> = {
  "super-120b": "#76B900",
  "super-vl": "#4F8F1A",
  ultra: "#2F5E0F",
  nano: "#8FC43A",
  lightning: "#A9D46A",
};

export interface RowStyle { color: string; family: Family; open: boolean; shape: "dot" | "ring" }

/** Style of a benchmark row by its id (eval/bench/rows.ts). */
export function rowStyle(id: string, group: string): RowStyle {
  const open = group !== "closed";
  const s = (family: Family, color = FAMILY_COLOR[family]): RowStyle => ({ color, family, open, shape: open ? "dot" : "ring" });
  if (group === "no-model") return s("none");
  if (id.startsWith("claude")) return s("claude");
  if (id.startsWith("gpt-6")) return s("gpt");
  if (id.startsWith("deepseek")) return s("deepseek");
  if (id.startsWith("gpt-oss")) return s("gpt-oss");
  if (id.startsWith("qwen")) return s("qwen");
  if (group === "specialist") return s("specialist");
  if (group === "system") return s("system");
  const shade = Object.entries(NEMOTRON_SHADES).find(([k]) => id.includes(k));
  return s("nemotron", shade?.[1] ?? FAMILY_COLOR.nemotron);
}

export const PALETTE_JSON = {
  families: FAMILY_COLOR,
  nemotronShades: NEMOTRON_SHADES,
  encoding: { open: "filled dot", closed: "hollow ring (2px stroke), comparison only" },
  highlight: { live: "MatchLab live model: brand green #76B900, larger dot with a 2px ink ring; other rows at 55% opacity until hovered" },
  text: { ink: "#101828", muted: "#5a6577", line: "#e7eaef" },
  validated: "dataviz validate_palette.js, light surface #ffffff: lightness PASS, CVD PASS (adjacent ΔE >= 13), normal-vision PASS; contrast WARN on #76B900 -> always label marks",
};
