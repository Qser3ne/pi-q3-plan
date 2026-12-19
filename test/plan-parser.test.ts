import assert from "node:assert/strict";
import { test } from "node:test";
import { extractProposedPlan, transformProposedPlanMarkdown } from "../src/plan-parser.ts";

test("extracts standalone <proposed_plan> block with surrounding text", () => {
  const md = [
    "Here is the complete plan:",
    "",
    "<proposed_plan>",
    "# 实现方案",
    "",
    "- 第一步：创建模块",
    "- 第二步：补充测试",
    "</proposed_plan>",
    "",
    "Done.",
  ].join("\n");

  const extracted = extractProposedPlan(md);
  assert.ok(extracted);
  assert.equal(extracted.planText, "# 实现方案\n\n- 第一步：创建模块\n- 第二步：补充测试");
  assert.equal(extracted.beforeText.trim(), "Here is the complete plan:");
  assert.equal(extracted.afterText.trim(), "Done.");
});

test("ignores <proposed_plan> tags inside backtick and tilde fenced code blocks", () => {
  const md = [
    "Example format:",
    "```markdown",
    "<proposed_plan>",
    "example only",
    "</proposed_plan>",
    "```",
    "",
    "~~~text",
    "<proposed_plan>",
    "tilde example",
    "</proposed_plan>",
    "~~~",
  ].join("\n");

  assert.equal(extractProposedPlan(md), null);
});

test("handles fenced code block containing closing tag inside a real <proposed_plan>", () => {
  const md = [
    "<proposed_plan>",
    "# Plan",
    "```xml",
    "</proposed_plan>",
    "```",
    "Real tail.",
    "</proposed_plan>",
  ].join("\n");

  const extracted = extractProposedPlan(md);
  assert.ok(extracted);
  assert.ok(extracted.planText.includes("Real tail."));
  assert.ok(extracted.planText.includes("```xml"));
});

test("rejects inline tags, unclosed blocks, and empty plan blocks", () => {
  assert.equal(extractProposedPlan("<proposed_plan>inline</proposed_plan>"), null);
  assert.equal(extractProposedPlan("<proposed_plan>\nonly open"), null);
  assert.equal(extractProposedPlan("<proposed_plan>\n   \n</proposed_plan>"), null);
});

test("transformProposedPlanMarkdown formats closed block as framed Proposed Plan card", () => {
  const md = "Intro\n\n<proposed_plan>\n# Title\n\nBody\n</proposed_plan>\n\nOutro";
  const transformed = transformProposedPlanMarkdown(md, {
    messageType: "assistant",
    isStreaming: false,
  });

  assert.ok(!transformed.includes("<proposed_plan>"));
  assert.ok(!transformed.includes("</proposed_plan>"));
  assert.ok(transformed.includes("**Proposed Plan**"));
  assert.ok(transformed.includes("# Title\n\nBody"));
  assert.ok(transformed.startsWith("Intro\n\n---"));
  assert.ok(transformed.endsWith("---\n\nOutro"));
});

test("transformProposedPlanMarkdown formats unclosed streaming block without flashing raw tag", () => {
  const streaming = "Summary\n\n<proposed_plan>\n# Partial Plan\n- Step 1";
  const transformed = transformProposedPlanMarkdown(streaming, {
    messageType: "assistant",
    isStreaming: true,
  });

  assert.ok(!transformed.includes("<proposed_plan>"));
  assert.ok(transformed.includes("**Proposed Plan**"));
  assert.ok(transformed.includes("# Partial Plan\n- Step 1"));
});

test("transformProposedPlanMarkdown leaves non-assistant messages untouched", () => {
  const md = "<proposed_plan>\n# Title\n</proposed_plan>";
  assert.equal(
    transformProposedPlanMarkdown(md, { messageType: "user", isStreaming: false }),
    md,
  );
  assert.equal(
    transformProposedPlanMarkdown(md, { messageType: "assistant-thinking", isStreaming: false }),
    md,
  );
});
