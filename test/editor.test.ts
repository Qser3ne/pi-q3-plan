import assert from "node:assert/strict";
import { test } from "node:test";
import type { KeybindingsManager as CodingAgentKeybindingsManager } from "@earendil-works/pi-coding-agent";
import {
  KeybindingsManager,
  TUI_KEYBINDINGS,
  type EditorComponent,
  type EditorTheme,
  type TUI,
} from "@earendil-works/pi-tui";
import { createPlanEditorFactory, isPlanEditorFactory, PlanCustomEditor } from "../src/editor.ts";

function fakeKeybindings(): CodingAgentKeybindingsManager {
  return new KeybindingsManager(TUI_KEYBINDINGS, {}) as unknown as CodingAgentKeybindingsManager;
}

function fakeTui(): TUI {
  return {
    requestRender() {},
    terminal: { columns: 80, rows: 24 },
  } as unknown as TUI;
}

function fakeEditorTheme(): EditorTheme {
  return {
    borderColor: (s: string) => `DEFAULT(${s})`,
    selectList: {
      selectedPrefix: (s: string) => s,
      selectedText: (s: string) => s,
      description: (s: string) => s,
      scrollInfo: (s: string) => s,
      noMatch: (s: string) => s,
    },
  };
}

test("PlanCustomEditor intercepts Shift+Tab and Shift+Up/Down without triggering app.thinking.cycle", () => {
  let planMode = false;
  let toggles = 0;
  const steps: string[] = [];
  let nativeThinkingCycleCalls = 0;

  const keybindings = fakeKeybindings();
  const factory = createPlanEditorFactory({
    isPlanMode: () => planMode,
    onTogglePlanMode: () => {
      toggles++;
      planMode = !planMode;
    },
    onStepThinking: (dir) => {
      steps.push(dir);
    },
    getPlanBorderColor: () => (s: string) => `PLAN(${s})`,
  });

  assert.equal(isPlanEditorFactory(factory), true);
  const editor = factory(fakeTui(), fakeEditorTheme(), keybindings) as PlanCustomEditor;
  editor.onAction("app.thinking.cycle", () => {
    nativeThinkingCycleCalls++;
  });

  // Preserve typed text across Shift+Tab toggles
  editor.setText("draft prompt");
  assert.equal(editor.borderColor("─"), "DEFAULT(─)");

  // Shift+Tab (\x1b[Z) toggles Plan mode and does NOT invoke native thinking cycle
  editor.handleInput("\x1b[Z");
  assert.equal(toggles, 1);
  assert.equal(planMode, true);
  assert.equal(nativeThinkingCycleCalls, 0);
  assert.equal(editor.getText(), "draft prompt");
  assert.equal(editor.borderColor("─"), "PLAN(─)");

  // External host borderColor update (e.g. thinking tint) is remembered and restored when leaving Plan mode
  editor.borderColor = (s: string) => `THINKING(${s})`;
  assert.equal(editor.borderColor("─"), "PLAN(─)");

  // Shift+Up (\x1b[1;2A) and Shift+Down (\x1b[1;2B)
  editor.handleInput("\x1b[1;2A");
  editor.handleInput("\x1b[1;2B");
  assert.deepEqual(steps, ["up", "down"]);

  // Kitty release event for Shift+Tab must be ignored
  editor.handleInput("\x1b[9;2:3u");
  assert.equal(toggles, 1);

  // Toggle back to Default mode restores updated host border color
  editor.handleInput("\x1b[Z");
  assert.equal(planMode, false);
  assert.equal(editor.borderColor("─"), "THINKING(─)");
});

test("PlanCustomEditor does not intercept Shift+Up/Down while autocomplete is open", () => {
  const steps: string[] = [];
  const keybindings = fakeKeybindings();
  const factory = createPlanEditorFactory({
    isPlanMode: () => false,
    onTogglePlanMode: () => {},
    onStepThinking: (dir) => steps.push(dir),
    getPlanBorderColor: () => (s: string) => s,
  });
  const editor = factory(fakeTui(), fakeEditorTheme(), keybindings) as PlanCustomEditor;
  (editor as unknown as { isShowingAutocomplete: () => boolean }).isShowingAutocomplete = () => true;

  editor.handleInput("\x1b[1;2A");
  editor.handleInput("\x1b[1;2B");
  assert.deepEqual(steps, []);
});

test("createPlanEditorFactory wraps an upstream custom editor and delegates non-plan input", () => {
  const upstreamInputs: string[] = [];
  let planMode = false;
  let toggles = 0;

  const upstreamFactory = () => {
    const comp: EditorComponent = {
      borderColor: (s: string) => `UPSTREAM(${s})`,
      getText: () => "",
      setText: () => {},
      handleInput: (data: string) => upstreamInputs.push(data),
      render: () => ["line"],
      invalidate: () => {},
    };
    return comp;
  };

  const factory = createPlanEditorFactory(
    {
      isPlanMode: () => planMode,
      onTogglePlanMode: () => {
        toggles++;
        planMode = !planMode;
      },
      onStepThinking: () => {},
      getPlanBorderColor: () => (s: string) => `PLAN(${s})`,
    },
    upstreamFactory,
  );

  const wrapped = factory(fakeTui(), fakeEditorTheme(), fakeKeybindings());
  wrapped.handleInput("a");
  assert.deepEqual(upstreamInputs, ["a"]);

  wrapped.handleInput("\x1b[Z");
  assert.equal(toggles, 1);
  assert.deepEqual(upstreamInputs, ["a"]);
  assert.equal(wrapped.borderColor?.("─"), "PLAN(─)");
});
