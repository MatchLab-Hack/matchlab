/**
 * Agent mode (feature flag MATCHLAB_AGENT_MODE=orchestrator): Nemotron 3.5 Super VL orchestrator +
 * triage and eligibility-judge specialist subagents + Nemotron deep check.
 */
export { agentMode, orchestrate, ORCHESTRATOR_MODEL, ORCHESTRATOR_SYSTEM, __setPlanner, type OrchestrateInput, type OrchestrateOptions, type PlannerLLM, type PlannerReply } from "./orchestrator";
export { runPairOrchestrated, ORCH_PAIR_CONFIGS, type OrchPairConfig, type OrchPairResult } from "./pair";
export { combine, conflicts, passesTriage, specialistView, nurseQuestion, UNCLEAR_PLEASE_CHECK } from "./reconcile";
export { runSpecialist, warmSpecialists, specialistConfig, specialistModelId, parseVerdict, shapeVerdict, STANDIN_MODEL, __setSpecialistLive } from "./specialist";
export { SPECIALIST_SYSTEM, specialistMessages, specialistUserMessage, renderTrial, splitCriteria } from "./specialist-format";
export { rerunSpecialist, recheckCriteria, deepCheckTrial, TOOL_SCHEMAS, type DeepResult } from "./tools";
export * from "./types";
