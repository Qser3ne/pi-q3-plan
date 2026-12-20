import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { getAgentDir } from "@earendil-works/pi-coding-agent";

export type PromptName = "plan" | "default";

const BUNDLED_PROMPTS_DIR = fileURLToPath(new URL("../prompts/", import.meta.url));
const USER_PROMPTS_SUBDIR = "pi-q3-plan";

export const IMPLEMENT_PLAN_MESSAGE = "Implement the plan.";

export function resolveBundledPromptPath(name: PromptName): string {
  return join(BUNDLED_PROMPTS_DIR, `${name}.md`);
}

export function resolveUserPromptPath(name: PromptName, agentDir: string = getAgentDir()): string {
  return join(agentDir, USER_PROMPTS_SUBDIR, `${name}.md`);
}

function readNonEmptyFile(filePath: string): string | undefined {
  try {
    const content = readFileSync(filePath, "utf8").trim();
    return content.length > 0 ? content : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Load a collaboration-mode prompt from disk.
 * Checks `<agentDir>/pi-q3-plan/<name>.md` first so user customizations survive `pi update`,
 * falling back to the extension's bundled `prompts/<name>.md`.
 */
export function loadPrompt(name: PromptName, agentDir: string = getAgentDir()): string {
  const userOverride = readNonEmptyFile(resolveUserPromptPath(name, agentDir));
  if (userOverride !== undefined) {
    return userOverride;
  }
  return readFileSync(resolveBundledPromptPath(name), "utf8").trim();
}

export function loadPlanModePrompt(agentDir?: string): string {
  return loadPrompt("plan", agentDir);
}

export function loadDefaultModeExitPrompt(agentDir?: string): string {
  return loadPrompt("default", agentDir);
}

export const PLAN_MODE_PROMPT = readFileSync(resolveBundledPromptPath("plan"), "utf8").trim();
export const DEFAULT_MODE_EXIT_PROMPT = readFileSync(resolveBundledPromptPath("default"), "utf8").trim();

export function buildFreshImplementPrompt(planText: string, planPath?: string): string {
  const body = planText.trim();
  if (planPath) {
    return `Implement the approved plan saved at \`${planPath}\`:\n\n${body}`;
  }
  return `Implement the following approved plan:\n\n${body}`;
}

export function wrapCollaborationModeMessage(promptText: string): string {
  return `<collaboration_mode>\n${promptText.trim()}\n</collaboration_mode>`;
}
