import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import {
  isValidPlanThinkingSetting,
  loadPlanConfig,
  resolveConfigPath,
  savePlanConfig,
} from "../src/config.ts";

test("loadPlanConfig defaults to inherit when config file is missing or invalid", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  assert.deepEqual(loadPlanConfig(dir), { planThinkingLevel: "inherit" });

  writeFileSync(resolveConfigPath(dir), "{ not valid json", "utf8");
  assert.deepEqual(loadPlanConfig(dir), { planThinkingLevel: "inherit" });

  writeFileSync(resolveConfigPath(dir), JSON.stringify({ planThinkingLevel: "bogus" }), "utf8");
  assert.deepEqual(loadPlanConfig(dir), { planThinkingLevel: "inherit" });
});

test("savePlanConfig persists, merges fields without clobbering planDir, and reloads valid settings", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-cfg-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const saved = savePlanConfig({ planThinkingLevel: "high", planDir: ".pi/plans" }, dir);
  assert.deepEqual(saved, { planThinkingLevel: "high", planDir: ".pi/plans" });
  assert.deepEqual(loadPlanConfig(dir), { planThinkingLevel: "high", planDir: ".pi/plans" });

  // Updating only planThinkingLevel preserves planDir
  const updated = savePlanConfig({ planThinkingLevel: "medium" }, dir);
  assert.deepEqual(updated, { planThinkingLevel: "medium", planDir: ".pi/plans" });
  assert.deepEqual(loadPlanConfig(dir), { planThinkingLevel: "medium", planDir: ".pi/plans" });

  assert.equal(isValidPlanThinkingSetting("inherit"), true);
  assert.equal(isValidPlanThinkingSetting("max"), true);
  assert.equal(isValidPlanThinkingSetting("ultra"), false);
});
