import type { ZodType } from "zod";
import type { Message } from "@/lib/llm";

export interface Row {
  id: string;
  input: { text?: string; imagePath?: string };
  expected: Record<string, unknown>;
}

export interface Task {
  name: string;
  /** Build chat messages for a row (image added by the runner for vision models). */
  buildPrompt(row: Row): { system: string; user: string };
  schema: ZodType<Record<string, unknown>>;
  /** Score in [0,1] for a parsed output. */
  score(output: unknown, row: Row): number;
  /** Rule-based "none" baseline. */
  baseline(row: Row): Record<string, unknown>;
}

import { labExtract } from "./labExtract";
export const TASKS: Record<string, Task> = { [labExtract.name]: labExtract };

export type { Message };
