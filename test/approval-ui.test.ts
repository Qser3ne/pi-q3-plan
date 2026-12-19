import assert from "node:assert/strict";
import { test } from "node:test";
import type {
  ExtensionContext,
  KeybindingsManager as CodingAgentKeybindingsManager,
  Theme,
} from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, type TUI } from "@earendil-works/pi-tui";
import {
  APPROVAL_OPTIONS,
  APPROVAL_TITLE,
  PlanApprovalComponent,
  promptPlanApproval,
} from "../src/approval-ui.ts";
import type { ApprovalChoice } from "../src/types.ts";

function fakeKeybindings(): CodingAgentKeybindingsManager {
  return new KeybindingsManager(TUI_KEYBINDINGS, {}) as unknown as CodingAgentKeybindingsManager;
}

function fakeTheme(): Theme {
  return {
    fg: (_color: string, text: string) => text,
    bold: (text: string) => text,
  } as unknown as Theme;
}

function fakeTui(): TUI {
  return { requestRender() {} } as unknown as TUI;
}

test("PlanApprovalComponent renders exact Codex options and supports navigation/selection keys", () => {
  let result: ApprovalChoice | undefined;
  const comp = new PlanApprovalComponent(
    fakeTui(),
    fakeTheme(),
    fakeKeybindings(),
    (choice) => {
      result = choice;
    },
    { savedPlanPath: "~/.pi/agent/plans/2026-12-19_18-30-45-test.md" },
  );

  const lines = comp.render(100);
  const joined = lines.join("\n");
  assert.ok(joined.includes(APPROVAL_TITLE));
  assert.ok(joined.includes("Saved: ~/.pi/agent/plans/2026-12-19_18-30-45-test.md"));
  assert.ok(joined.includes("Yes, implement this plan"));
  assert.ok(joined.includes("Yes, clear context and implement"));
  assert.ok(joined.includes("No, stay in Plan mode"));

  // Navigate down with j, confirm with Enter -> implement-fresh
  comp.handleInput("j");
  assert.equal(comp.getSelectedIndex(), 1);
  comp.handleInput("\r");
  assert.equal(result, "implement-fresh");
});

test("PlanApprovalComponent supports instant 1/2/3 keys and Esc/Ctrl+C cancel", () => {
  const results: ApprovalChoice[] = [];
  const make = () =>
    new PlanApprovalComponent(fakeTui(), fakeTheme(), fakeKeybindings(), (c) =>
      results.push(c),
    );

  make().handleInput("1");
  make().handleInput("2");
  make().handleInput("3");
  make().handleInput("\x1b"); // Esc
  make().handleInput("\x03"); // Ctrl+C

  assert.deepEqual(results, ["implement", "implement-fresh", "stay", "stay", "stay"]);
  assert.equal(APPROVAL_OPTIONS.length, 3);
});

test("promptPlanApproval falls back to ctx.ui.select in RPC mode and stays when no UI", async () => {
  const rpcCtx = {
    hasUI: true,
    mode: "rpc",
    ui: {
      async select(_title: string, options: string[]) {
        return options[1];
      },
    },
  } as unknown as ExtensionContext;

  assert.equal(await promptPlanApproval(rpcCtx), "implement-fresh");

  const cancelledRpcCtx = {
    hasUI: true,
    mode: "rpc",
    ui: {
      async select() {
        return undefined;
      },
    },
  } as unknown as ExtensionContext;
  assert.equal(await promptPlanApproval(cancelledRpcCtx), "stay");

  const headlessCtx = {
    hasUI: false,
    mode: "print",
    ui: {},
  } as unknown as ExtensionContext;
  assert.equal(await promptPlanApproval(headlessCtx), "stay");
});
