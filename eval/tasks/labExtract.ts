import { z } from "zod";
import { fieldScore } from "../scoring";
import type { Task } from "./index";

const SYSTEM = "You extract lab values from lab-report text. Reply with ONLY a JSON object mapping lowercase analyte name (snake_case) to its numeric value, e.g. {\"glucose\": 5.4}. Omit units.";

export const labExtract: Task = {
  name: "lab-extract",
  buildPrompt: (row) => ({ system: SYSTEM, user: row.input.text ?? "Read the attached lab report." }),
  schema: z.record(z.string(), z.unknown()),
  score: (output, row) => fieldScore(output, row.expected),
  // Rule-based baseline: "Name ... number unit" lines.
  baseline: (row) => {
    const out: Record<string, unknown> = {};
    for (const line of (row.input.text ?? "").split("\n")) {
      const m = line.match(/^\s*([A-Za-z][A-Za-z0-9 _-]*?)\s*[:\-]?\s+(-?\d+(?:[.,]\d+)?)\b/);
      if (m) out[m[1].trim().toLowerCase().replace(/\s+/g, "_")] = Number(m[2].replace(",", "."));
    }
    return out;
  },
};
