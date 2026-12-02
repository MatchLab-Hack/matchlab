// Single seam between the eval runner and the pipeline code. If the engine/ restructure moves these, fix only this file.
export { chatJSON, isStubMode } from "../../lib/llm";
export { embed, cosine } from "../../lib/embed";
export { costUsd, getModel, MODELS, SCREEN_MODEL, EMBED_MODEL, CLAUDE_MODEL, type ModelInfo, type Usage } from "../../lib/models";
export { criteriaSchema, screenSchema, CRITERIA_SYSTEM, SCREEN_SYSTEM, stubScreen, stubCriteria, MAX_CRITERIA } from "../../lib/cascade";
export { parseCriteria, parseStudy, tokens, trialToPrompt, type Trial } from "../../lib/trials";
export { pool } from "../../lib/pool";
import { CRITERIA_FALLBACK, CRITERIA_MODEL } from "../../lib/models";
export const SUPER_MODEL = CRITERIA_FALLBACK; // nvidia/nemotron-3-super-120b-a12b
export const GPT_OSS_MODEL = CRITERIA_MODEL; // openai/gpt-oss-120b
