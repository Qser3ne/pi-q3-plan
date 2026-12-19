import type { SessionEntry } from "@earendil-works/pi-coding-agent";
import {
  STATE_ENTRY_TYPE,
  THINKING_LEVELS,
  type PersistedPlanState,
  type ThinkingLevel,
} from "./types.ts";

export function createDefaultState(): PersistedPlanState {
  return {
    mode: "default",
    hasEnteredPlan: false,
  };
}

function isThinkingLevel(value: unknown): value is ThinkingLevel {
  return typeof value === "string" && (THINKING_LEVELS as readonly string[]).includes(value);
}

export function normalizePersistedState(data: unknown): PersistedPlanState | null {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return null;
  }
  const raw = data as Record<string, unknown>;
  if (raw.mode !== "default" && raw.mode !== "plan") {
    return null;
  }
  const state: PersistedPlanState = {
    mode: raw.mode,
    hasEnteredPlan: raw.mode === "plan" ? true : raw.hasEnteredPlan === true,
  };
  if (isThinkingLevel(raw.prePlanThinkingLevel)) {
    state.prePlanThinkingLevel = raw.prePlanThinkingLevel;
  }
  if (typeof raw.lastPromptedAssistantEntryId === "string" && raw.lastPromptedAssistantEntryId.length > 0) {
    state.lastPromptedAssistantEntryId = raw.lastPromptedAssistantEntryId;
  }
  if (typeof raw.lastSavedPlanPath === "string" && raw.lastSavedPlanPath.length > 0) {
    state.lastSavedPlanPath = raw.lastSavedPlanPath;
  }
  return state;
}

export interface ReconstructedState {
  state: PersistedPlanState;
  hasPersistedEntry: boolean;
}

/**
 * Reconstruct the latest `pi-q3-plan:state` from the active session branch.
 */
export function reconstructStateFromBranch(entries: readonly SessionEntry[]): ReconstructedState {
  let latest: PersistedPlanState | null = null;
  for (const entry of entries) {
    if (entry.type === "custom" && entry.customType === STATE_ENTRY_TYPE) {
      const normalized = normalizePersistedState(entry.data);
      if (normalized) {
        latest = normalized;
      }
    }
  }
  if (latest) {
    return { state: latest, hasPersistedEntry: true };
  }
  return { state: createDefaultState(), hasPersistedEntry: false };
}

export interface LatestAssistantSnapshot {
  entryId: string;
  text: string;
  stopReason?: string;
}

/**
 * Find the latest assistant message entry on the active branch.
 */
export function findLatestAssistantEntry(
  entries: readonly SessionEntry[],
): LatestAssistantSnapshot | null {
  for (let i = entries.length - 1; i >= 0; i--) {
    const entry = entries[i];
    if (!entry || entry.type !== "message") continue;
    const msg = entry.message;
    if (msg.role !== "assistant") continue;

    let text = "";
    if (typeof msg.content === "string") {
      text = msg.content;
    } else if (Array.isArray(msg.content)) {
      for (const part of msg.content) {
        if (part && typeof part === "object" && "type" in part && part.type === "text" && "text" in part) {
          text += String(part.text);
        }
      }
    }

    return {
      entryId: entry.id,
      text,
      stopReason: "stopReason" in msg && typeof msg.stopReason === "string" ? msg.stopReason : undefined,
    };
  }
  return null;
}
