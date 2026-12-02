// Single seam between the eval runner and the pipeline code. If the engine/ restructure moves these, fix only this file.
export { chatJSON, isStubMode } from "../../engine/llm";
export { embed, cosine } from "../../engine/embed";
export { costUsd, getModel, MODELS, SCREEN_MODEL, EMBED_MODEL, CLAUDE_MODEL, type ModelInfo, type Usage } from "../../engine/models";
export { criteriaSchema, screenSchema, CRITERIA_SYSTEM, SCREEN_SYSTEM, stubScreen, stubCriteria, MAX_CRITERIA } from "../../engine/cascade";
export { parseCriteria, parseStudy, tokens, trialToPrompt, type Trial } from "../../engine/trials";
export { pool } from "../../engine/pool";
import { SUPER_TEXT_MODEL } from "../../engine/models";
export { GPT_OSS_MODEL } from "../../engine/models";
export const SUPER_MODEL = SUPER_TEXT_MODEL; // nvidia/nemotron-3-super-120b-a12b (text); Super VL rows live in eval/supervl
