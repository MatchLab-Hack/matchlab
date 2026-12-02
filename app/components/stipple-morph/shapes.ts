/** MatchLab shapes for StippleMorph: document page -> patient silhouette -> criterion dots. */
import type { StippleShape } from "./StippleMorph";

const INK = "#1a1614";
/** verdict tones: met / violated from design-tokens.css, uncertain a brighter amber than --ml-unc so tiny dots still read amber */
export const VERDICT = { met: "#55703e", viol: "#a3412f", unc: "#c48a1e" };

/** A letter page: outline, a heading bar and ragged text lines. */
export const documentPage: StippleShape = (c, w, h) => {
  const pw = Math.min(w * 0.56, h * 0.62), ph = pw * 1.3, x = (w - pw) / 2, y = (h - ph) / 2;
  c.strokeStyle = INK; c.lineWidth = 3; c.strokeRect(x, y, pw, ph);
  c.fillStyle = INK;
  c.fillRect(x + pw * 0.1, y + ph * 0.08, pw * 0.45, ph * 0.05);
  const rows = 11;
  for (let i = 0; i < rows; i++) {
    const len = i % 4 === 3 ? 0.5 : 0.8 - ((i * 37) % 13) / 100;
    c.globalAlpha = 0.55; c.fillRect(x + pw * 0.1, y + ph * (0.2 + i * 0.065), pw * len, ph * 0.022);
  }
  c.globalAlpha = 1;
};

/** Head and shoulders, filled with a soft shading so the dots cluster like a stippled portrait. */
export const patient: StippleShape = (c, w, h) => {
  const s = Math.min(w, h), cx = w / 2, top = (h - s * 0.84) / 2;
  const g = c.createRadialGradient(cx - s * 0.06, top + s * 0.2, s * 0.02, cx, top + s * 0.24, s * 0.2);
  g.addColorStop(0, "rgba(26,22,20,0.35)"); g.addColorStop(1, "rgba(26,22,20,0.95)");
  c.fillStyle = g;
  c.beginPath(); c.ellipse(cx, top + s * 0.24, s * 0.15, s * 0.18, 0, 0, Math.PI * 2); c.fill();
  c.fillStyle = "rgba(26,22,20,0.8)";
  c.beginPath();
  c.moveTo(cx - s * 0.07, top + s * 0.4);
  c.lineTo(cx + s * 0.07, top + s * 0.4);
  c.bezierCurveTo(cx + s * 0.1, top + s * 0.5, cx + s * 0.36, top + s * 0.5, cx + s * 0.38, top + s * 0.84);
  c.lineTo(cx - s * 0.38, top + s * 0.84);
  c.bezierCurveTo(cx - s * 0.36, top + s * 0.5, cx - s * 0.1, top + s * 0.5, cx - s * 0.07, top + s * 0.4);
  c.fill();
};

/** A 4 x 3 grid of criterion dots: nine met, one violated, two uncertain. */
export const criterionGrid: StippleShape = (c, w, h) => {
  const tones = [VERDICT.met, VERDICT.met, VERDICT.unc, VERDICT.met, VERDICT.viol, VERDICT.met, VERDICT.met, VERDICT.unc, VERDICT.met, VERDICT.met, VERDICT.met, VERDICT.met];
  const cols = 4, rows = 3, cell = Math.min(w / (cols + 1), h / (rows + 1)), r = cell * 0.36;
  const ox = (w - cols * cell) / 2 + cell / 2, oy = (h - rows * cell) / 2 + cell / 2;
  tones.forEach((t, i) => {
    c.fillStyle = t;
    c.beginPath(); c.arc(ox + (i % cols) * cell, oy + Math.floor(i / cols) * cell, r, 0, Math.PI * 2); c.fill();
  });
};

export const MATCHLAB_SHAPES: StippleShape[] = [documentPage, patient, criterionGrid];
