/**
 * Writes the fictional clinic letter (app/_landing/ClinicLetter.tsx) as a standalone HTML page, upright, 1600 px wide.
 * Screenshot it to public/demo-docs/clinic-letter-patient12.png, e.g.:
 *   npx tsx scripts/render-clinic-letter.tsx /tmp/letter.html
 *   chrome-devtools-axi open file:///tmp/letter.html && chrome-devtools-axi resize 1600 <height> && chrome-devtools-axi screenshot out.png
 */
import { writeFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ClinicLetter, LETTER_CSS } from "../app/_landing/ClinicLetter";

const out = process.argv[2];
if (!out) throw new Error("usage: tsx scripts/render-clinic-letter.tsx <out.html>");
const body = renderToStaticMarkup(<ClinicLetter />);
// 1600 px wide page: 60em at 26.667 px.
const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Synthetic clinic letter</title>
<style>html,body{margin:0;background:#fbfaf6}body{font-size:${1600 / 60}px}${LETTER_CSS}</style></head><body>${body}</body></html>`;
writeFileSync(out, html);
console.log(out);
