import { THINKING_LEVELS, type PlanThinkingSetting, type ThinkingLevel } from "./types.ts";

export interface ThinkingCapableModel {
  reasoning?: boolean;
  thinkingLevelMap?: Partial<Record<ThinkingLevel, unknown>>;
}

export type ThinkingStepDirection = "up" | "down";

export interface ThinkingStepResult {
  level: ThinkingLevel;
  changed: boolean;
  boundary?: "highest" | "lowest" | "unsupported";
}

/**
 * Compute supported thinking levels for a model using the same rule as @earendil-works/pi-ai.
 */
export function getSupportedThinkingLevels(model?: ThinkingCapableModel): ThinkingLevel[] {
  if (!model) {
    return [...THINKING_LEVELS];
  }
  if (!model.reasoning) {
    return ["off"];
  }
  return THINKING_LEVELS.filter((level) => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    if (level === "xhigh" || level === "max") {
      return mapped !== undefined;
    }
    return true;
  });
}

export function clampThinkingLevel(
  model: ThinkingCapableModel | undefined,
  requested: ThinkingLevel,
): ThinkingLevel {
  const supported = getSupportedThinkingLevels(model);
  if (supported.includes(requested)) {
    return requested;
  }
  const requestedIndex = THINKING_LEVELS.indexOf(requested);
  if (requestedIndex === -1) {
    return supported[0] ?? "off";
  }
  for (let i = requestedIndex; i < THINKING_LEVELS.length; i++) {
    const candidate = THINKING_LEVELS[i];
    if (candidate && supported.includes(candidate)) return candidate;
  }
  for (let i = requestedIndex - 1; i >= 0; i--) {
    const candidate = THINKING_LEVELS[i];
    if (candidate && supported.includes(candidate)) return candidate;
  }
  return supported[0] ?? "off";
}

/**
 * Step thinking level up or down across supported levels, clamping at ends.
 */
export function stepThinkingLevel(
  model: ThinkingCapableModel | undefined,
  current: ThinkingLevel,
  direction: ThinkingStepDirection,
): ThinkingStepResult {
  const supported = getSupportedThinkingLevels(model);
  if (supported.length <= 1) {
    const only = supported[0] ?? "off";
    return {
      level: only,
      changed: only !== current,
      boundary: "unsupported",
    };
  }

  const effectiveCurrent = clampThinkingLevel(model, current);
  const currentIndex = supported.indexOf(effectiveCurrent);
  if (direction === "up") {
    if (currentIndex >= supported.length - 1) {
      return { level: effectiveCurrent, changed: false, boundary: "highest" };
    }
    return { level: supported[currentIndex + 1]!, changed: true };
  }

  if (currentIndex <= 0) {
    return { level: effectiveCurrent, changed: false, boundary: "lowest" };
  }
  return { level: supported[currentIndex - 1]!, changed: true };
}

/**
 * Resolve the thinking level to apply when entering Plan mode.
 * Returns undefined when config is "inherit" (do not override).
 */
export function resolvePlanEntryThinkingOverride(
  setting: PlanThinkingSetting,
  model: ThinkingCapableModel | undefined,
): ThinkingLevel | undefined {
  if (setting === "inherit") return undefined;
  return clampThinkingLevel(model, setting);
}
