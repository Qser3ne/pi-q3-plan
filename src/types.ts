import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export type CollaborationMode = "default" | "plan";

export type ThinkingLevel = ReturnType<ExtensionAPI["getThinkingLevel"]>;

export const THINKING_LEVELS: readonly ThinkingLevel[] = [
  "off",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
] as const;

export type PlanThinkingSetting = "inherit" | ThinkingLevel;

export const PLAN_THINKING_SETTINGS: readonly PlanThinkingSetting[] = [
  "inherit",
  ...THINKING_LEVELS,
] as const;

export interface PlanConfig {
  planThinkingLevel: PlanThinkingSetting;
  /** Optional directory where proposed plans are persisted as .md files. Defaults to <agentDir>/plans. */
  planDir?: string;
}

export type ApprovalChoice = "implement" | "implement-fresh" | "stay";

export interface PersistedPlanState {
  mode: CollaborationMode;
  hasEnteredPlan: boolean;
  prePlanThinkingLevel?: ThinkingLevel;
  lastPromptedAssistantEntryId?: string;
  lastSavedPlanPath?: string;
}

export interface PendingFreshHandoff {
  planText: string;
  planPath?: string;
  restoreThinkingLevel?: ThinkingLevel;
}

export const STATE_ENTRY_TYPE = "pi-q3-plan:state";
export const MODE_MESSAGE_TYPE = "pi-q3-plan:mode";
export const CONFIG_FILENAME = "pi-q3-plan.json";

export interface ModeMessageDetails {
  mode: CollaborationMode;
}
export const DEFAULT_PLANS_SUBDIR = "plans";
export const INTERNAL_FRESH_IMPLEMENT_ARG = "__implement_fresh";
