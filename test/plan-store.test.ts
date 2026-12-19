import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { test } from "node:test";
import {
  extractPlanSlug,
  resolvePlanDirectory,
  savePlanDocument,
} from "../src/plan-store.ts";

test("extractPlanSlug derives clean ASCII and Unicode slugs from headings or fallback text", () => {
  assert.equal(extractPlanSlug("# Add OAuth2 Login!\n\nDetails"), "add-oauth2-login");
  assert.equal(extractPlanSlug("# 缓存层重构计划\n\n细节"), "缓存层重构计划");
  assert.equal(extractPlanSlug("No heading here\nSecond line"), "no-heading-here");
  assert.equal(extractPlanSlug("   !!!   "), "plan");
});

test("resolvePlanDirectory supports default, absolute, home-relative, and cwd-relative paths", () => {
  assert.equal(
    resolvePlanDirectory({ planThinkingLevel: "inherit" }, { agentDir: "/tmp/agent" }),
    "/tmp/agent/plans",
  );
  assert.equal(
    resolvePlanDirectory(
      { planThinkingLevel: "inherit", planDir: "/var/tmp/my-plans" },
      { agentDir: "/tmp/agent" },
    ),
    "/var/tmp/my-plans",
  );
  assert.equal(
    resolvePlanDirectory(
      { planThinkingLevel: "inherit", planDir: "~/notes/plans" },
      { agentDir: "/tmp/agent" },
    ),
    join(homedir(), "notes/plans"),
  );
  assert.equal(
    resolvePlanDirectory(
      { planThinkingLevel: "inherit", planDir: ".pi/plans" },
      { agentDir: "/tmp/agent", cwd: "/tmp/project" },
    ),
    "/tmp/project/.pi/plans",
  );
});

test("savePlanDocument writes timestamped markdown files and avoids same-second collisions", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-store-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const fixedNow = new Date(2026, 11, 19, 18, 30, 45);
  const first = savePlanDocument({
    planText: "# Cache Layer\n\n- Step 1\n",
    config: { planThinkingLevel: "inherit" },
    agentDir: dir,
    now: fixedNow,
  });
  const second = savePlanDocument({
    planText: "# Cache Layer\n\n- Step 1 revised",
    config: { planThinkingLevel: "inherit" },
    agentDir: dir,
    now: fixedNow,
  });

  assert.equal(basename(first.filePath), "2026-12-19_18-30-45-cache-layer.md");
  assert.equal(basename(second.filePath), "2026-12-19_18-30-45-cache-layer-2.md");
  assert.equal(readFileSync(first.filePath, "utf8"), "# Cache Layer\n\n- Step 1\n");
  assert.equal(readFileSync(second.filePath, "utf8"), "# Cache Layer\n\n- Step 1 revised\n");
});
