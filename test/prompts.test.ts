import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  DEFAULT_MODE_EXIT_PROMPT,
  PLAN_MODE_PROMPT,
  loadDefaultModeExitPrompt,
  loadPlanModePrompt,
  resolveBundledPromptPath,
  resolveUserPromptPath,
} from "../src/prompts.ts";

test("bundled plan.md and default.md load cleanly from prompts/", () => {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-q3-plan-prompts-"));
  try {
    assert.ok(resolveBundledPromptPath("plan").endsWith("/prompts/plan.md"));
    assert.ok(resolveBundledPromptPath("default").endsWith("/prompts/default.md"));
    assert.equal(loadPlanModePrompt(agentDir), PLAN_MODE_PROMPT);
    assert.equal(loadDefaultModeExitPrompt(agentDir), DEFAULT_MODE_EXIT_PROMPT);
    assert.ok(PLAN_MODE_PROMPT.includes("# Plan Mode (Conversational)"));
    assert.ok(DEFAULT_MODE_EXIT_PROMPT.includes("You are now in Default mode."));
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});

test("user override prompt files in <agentDir>/pi-q3-plan/*.md take priority and ignore empty files", () => {
  const agentDir = mkdtempSync(join(tmpdir(), "pi-q3-plan-prompts-"));
  try {
    const userDir = join(agentDir, "pi-q3-plan");
    mkdirSync(userDir, { recursive: true });

    const userPlanPath = resolveUserPromptPath("plan", agentDir);
    writeFileSync(userPlanPath, "# Custom Plan Prompt\nUse <proposed_plan>.\n", "utf8");
    assert.equal(loadPlanModePrompt(agentDir), "# Custom Plan Prompt\nUse <proposed_plan>.");

    // Whitespace-only user file falls back to bundled default.md
    const userDefaultPath = resolveUserPromptPath("default", agentDir);
    writeFileSync(userDefaultPath, "   \n\t  ", "utf8");
    assert.equal(loadDefaultModeExitPrompt(agentDir), DEFAULT_MODE_EXIT_PROMPT);

    writeFileSync(userDefaultPath, "Custom Default Mode Exit Prompt", "utf8");
    assert.equal(loadDefaultModeExitPrompt(agentDir), "Custom Default Mode Exit Prompt");
  } finally {
    rmSync(agentDir, { recursive: true, force: true });
  }
});
