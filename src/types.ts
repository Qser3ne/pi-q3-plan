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
}

export type ApprovalChoice = "implement" | "implement-fresh" | "stay";

export interface PersistedPlanState {
  mode: CollaborationMode;
  hasEnteredPlan: boolean;
  prePlanThinkingLevel?: ThinkingLevel;
  lastPromptedAssistantEntryId?: string;
}

export interface PendingFreshHandoff {
  planText: string;
  restoreThinkingLevel?: ThinkingLevel;
}

export const STATE_ENTRY_TYPE = "pi-q3-plan:state";
export const MODE_WIDGET_KEY = "pi-q3-plan:mode";
export const CONFIG_FILENAME = "pi-q3-plan.json";
export const INTERNAL_FRESH_IMPLEMENT_ARG = "__implement_fresh";
