import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clampThinkingLevel,
  getSupportedThinkingLevels,
  resolvePlanEntryThinkingOverride,
  stepThinkingLevel,
} from "../src/thinking.ts";

test("getSupportedThinkingLevels respects reasoning flag and thinkingLevelMap", () => {
  assert.deepEqual(getSupportedThinkingLevels({ reasoning: false }), ["off"]);
  assert.deepEqual(getSupportedThinkingLevels({ reasoning: true }), [
    "off",
    "minimal",
    "low",
    "medium",
    "high",
  ]);
  assert.deepEqual(
    getSupportedThinkingLevels({
      reasoning: true,
      thinkingLevelMap: { minimal: null, xhigh: "xhigh", max: "max" },
    }),
    ["off", "low", "medium", "high", "xhigh", "max"],
  );
});

test("stepThinkingLevel steps up/down and clamps at boundaries", () => {
  const model = {
    reasoning: true,
    thinkingLevelMap: { xhigh: "xhigh" },
  };

  assert.deepEqual(stepThinkingLevel(model, "medium", "up"), {
    level: "high",
    changed: true,
  });
  assert.deepEqual(stepThinkingLevel(model, "xhigh", "up"), {
    level: "xhigh",
    changed: false,
    boundary: "highest",
  });
  assert.deepEqual(stepThinkingLevel(model, "medium", "down"), {
    level: "low",
    changed: true,
  });
  assert.deepEqual(stepThinkingLevel(model, "off", "down"), {
    level: "off",
    changed: false,
    boundary: "lowest",
  });
});

test("stepThinkingLevel reports unsupported for non-reasoning models", () => {
  assert.deepEqual(stepThinkingLevel({ reasoning: false }, "off", "up"), {
    level: "off",
    changed: false,
    boundary: "unsupported",
  });
});

test("clampThinkingLevel and resolvePlanEntryThinkingOverride clamp unsupported levels", () => {
  const standardModel = { reasoning: true };
  assert.equal(clampThinkingLevel(standardModel, "max"), "high");
  assert.equal(resolvePlanEntryThinkingOverride("inherit", standardModel), undefined);
  assert.equal(resolvePlanEntryThinkingOverride("max", standardModel), "high");
  assert.equal(resolvePlanEntryThinkingOverride("medium", standardModel), "medium");
});
