import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import {
  CONFIG_FILENAME,
  PLAN_THINKING_SETTINGS,
  type PlanConfig,
  type PlanThinkingSetting,
} from "./types.ts";

export const DEFAULT_PLAN_CONFIG: PlanConfig = {
  planThinkingLevel: "inherit",
};

export function isValidPlanThinkingSetting(value: unknown): value is PlanThinkingSetting {
  return typeof value === "string" && (PLAN_THINKING_SETTINGS as readonly string[]).includes(value);
}

function normalizePlanDir(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function resolveConfigPath(agentDir: string = getAgentDir()): string {
  return join(agentDir, CONFIG_FILENAME);
}

export function loadPlanConfig(agentDir: string = getAgentDir()): PlanConfig {
  const filePath = resolveConfigPath(agentDir);
  try {
    const raw = readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      return { ...DEFAULT_PLAN_CONFIG };
    }
    const record = parsed as Record<string, unknown>;
    const candidate = record.planThinkingLevel;
    const planDir = normalizePlanDir(record.planDir);
    const config: PlanConfig = {
      planThinkingLevel: isValidPlanThinkingSetting(candidate) ? candidate : "inherit",
    };
    if (planDir !== undefined) {
      config.planDir = planDir;
    }
    return config;
  } catch {
    return { ...DEFAULT_PLAN_CONFIG };
  }
}

export function savePlanConfig(
  patch: Partial<PlanConfig>,
  agentDir: string = getAgentDir(),
): PlanConfig {
  const existing = loadPlanConfig(agentDir);
  const mergedThinking =
    patch.planThinkingLevel !== undefined
      ? isValidPlanThinkingSetting(patch.planThinkingLevel)
        ? patch.planThinkingLevel
        : "inherit"
      : existing.planThinkingLevel;

  const mergedPlanDir =
    "planDir" in patch ? normalizePlanDir(patch.planDir) : existing.planDir;

  const normalized: PlanConfig = {
    planThinkingLevel: mergedThinking,
    ...(mergedPlanDir !== undefined ? { planDir: mergedPlanDir } : {}),
  };

  const filePath = resolveConfigPath(agentDir);
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
  return normalized;
}
