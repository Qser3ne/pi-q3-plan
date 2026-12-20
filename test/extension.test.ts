import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
  KeybindingsManager as CodingAgentKeybindingsManager,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { KeybindingsManager, TUI_KEYBINDINGS, type EditorTheme, type TUI } from "@earendil-works/pi-tui";
import { savePlanConfig } from "../src/config.ts";
import { createPlanExtension } from "../src/index.ts";
import {
  DEFAULT_MODE_EXIT_PROMPT,
  IMPLEMENT_PLAN_MESSAGE,
  PLAN_MODE_PROMPT,
  wrapCollaborationModeMessage,
} from "../src/prompts.ts";
import { MODE_MESSAGE_TYPE, STATE_ENTRY_TYPE, type ApprovalChoice, type ThinkingLevel } from "../src/types.ts";

interface HarnessOptions {
  agentDir: string;
  mode?: "tui" | "rpc" | "print";
  planFlag?: boolean;
  initialThinking?: ThinkingLevel;
  model?: {
    provider?: string;
    id?: string;
    reasoning?: boolean;
    thinkingLevelMap?: Record<string, unknown>;
    compat?: { supportsMidConvoSystemMessages?: boolean };
  };
  approvalChoice?: ApprovalChoice;
  cancelNewSession?: boolean;
  initialBranch?: SessionEntry[];
}

function createHarness(opts: HarnessOptions) {
  const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
  const commands = new Map<string, { handler: (args: string, ctx: ExtensionCommandContext) => Promise<void> | void }>();
  const registeredTools: string[] = [];
  const registeredShortcuts: string[] = [];
  const markdownTransformers: Array<(...args: any[]) => any> = [];
  const sentUserMessages: Array<{ content: string; options?: Record<string, unknown> }> = [];
  const notifications: Array<{ message: string; type?: string }> = [];
  const widgets = new Map<string, unknown>();
  const statuses = new Map<string, string>();
  const branch: SessionEntry[] = [...(opts.initialBranch ?? [])];
  let setActiveToolsCalls = 0;
  let thinkingLevel: ThinkingLevel = opts.initialThinking ?? "medium";
  let editorFactory: ((tui: TUI, theme: EditorTheme, kb: CodingAgentKeybindingsManager) => any) | undefined;
  let customApprovalPrompts = 0;
  let newSessionCalls: Array<{
    parentSession?: string;
    setupEntries: Array<{ type: string; customType?: string; data?: unknown; thinkingLevel?: string }>;
    freshUserMessages: string[];
  }> = [];

  const theme = {
    fg: (_c: string, s: string) => s,
    bold: (s: string) => s,
  };

  const footerChild = {
    render(width: number) {
      const left = "~/app";
      const right = `(google-ai-ultra) gemini-4-neon • ${thinkingLevel}`;
      return [`${left}${" ".repeat(Math.max(2, width - left.length - right.length))}${right}`];
    },
    invalidate() {},
  };
  const footerContainer = {
    children: [footerChild],
    render(width: number) {
      return this.children.flatMap((c) => c.render(width));
    },
    invalidate() {},
  };
  const fakeTui = {
    children: [
      { children: [], render: () => [], invalidate() {} },
      footerContainer,
    ],
    requestRender() {},
  } as unknown as TUI;

  const ui = {
    theme,
    notify(message: string, type?: string) {
      notifications.push({ message, type });
    },
    setStatus(key: string, text: string | undefined) {
      if (text === undefined) statuses.delete(key);
      else statuses.set(key, text);
    },
    setWidget(key: string, content: unknown) {
      if (content === undefined) {
        widgets.delete(key);
      } else if (typeof content === "function") {
        widgets.set(key, content(fakeTui, theme));
      } else {
        widgets.set(key, content);
      }
    },
    getEditorComponent() {
      return editorFactory;
    },
    setEditorComponent(factory: typeof editorFactory) {
      editorFactory = factory;
    },
    async custom<T>(factory: (tui: TUI, t: any, kb: CodingAgentKeybindingsManager, done: (v: T) => void) => any): Promise<T> {
      customApprovalPrompts++;
      let resolved: T | undefined;
      const comp = factory(
        { requestRender() {} } as unknown as TUI,
        theme,
        new KeybindingsManager(TUI_KEYBINDINGS, {}) as unknown as CodingAgentKeybindingsManager,
        (val) => {
          resolved = val;
        },
      );
      const choice = opts.approvalChoice ?? "stay";
      if (choice === "implement") comp.handleInput("1");
      else if (choice === "implement-fresh") comp.handleInput("2");
      else comp.handleInput("3");
      return resolved as T;
    },
    async select(_title: string, options: string[]) {
      return options[0];
    },
  };

  const sessionManager = {
    getBranch: () => branch,
    getSessionFile: () => "/tmp/source-session.jsonl",
  };

  const mode = opts.mode ?? "tui";
  const ctx = {
    mode,
    hasUI: mode === "tui" || mode === "rpc",
    model: opts.model ?? {
      provider: "google-ai-ultra",
      id: "gemini-4-neon",
      reasoning: true,
      thinkingLevelMap: { xhigh: "xhigh", max: "max" },
    },
    sessionManager,
    ui,
    async waitForIdle() {},
    async newSession(options?: {
      parentSession?: string;
      setup?: (sm: any) => Promise<void>;
      withSession?: (nextCtx: any) => Promise<void>;
    }) {
      if (opts.cancelNewSession) {
        return { cancelled: true };
      }
      const record = {
        parentSession: options?.parentSession,
        setupEntries: [] as Array<{ type: string; customType?: string; data?: unknown; thinkingLevel?: string }>,
        freshUserMessages: [] as string[],
      };
      const nextSm = {
        appendCustomEntry(customType: string, data: unknown) {
          record.setupEntries.push({ type: "custom", customType, data });
        },
        appendThinkingLevelChange(level: string) {
          record.setupEntries.push({ type: "thinking_level_change", thinkingLevel: level });
        },
      };
      await options?.setup?.(nextSm);
      const nextCtx = {
        async sendUserMessage(content: string) {
          record.freshUserMessages.push(content);
        },
      };
      await options?.withSession?.(nextCtx);
      newSessionCalls.push(record);
      return { cancelled: false };
    },
  } as unknown as ExtensionCommandContext;

  let entryCounter = 0;
  const pi = {
    on(event: string, handler: (event: any, ctx: any) => any) {
      const list = handlers.get(event) ?? [];
      list.push(handler);
      handlers.set(event, list);
      return () => {
        const idx = list.indexOf(handler);
        if (idx >= 0) list.splice(idx, 1);
      };
    },
    registerTool(tool: { name: string }) {
      registeredTools.push(tool.name);
    },
    registerShortcut(key: string) {
      registeredShortcuts.push(key);
    },
    registerFlag() {},
    getFlag(name: string) {
      return name === "plan" ? Boolean(opts.planFlag) : undefined;
    },
    registerCommand(name: string, def: any) {
      commands.set(name, def);
    },
    registerMarkdownTransformer(fn: any) {
      markdownTransformers.push(fn);
    },
    appendEntry(customType: string, data: unknown) {
      branch.push({
        type: "custom",
        id: `entry-${++entryCounter}`,
        parentId: null,
        timestamp: new Date().toISOString(),
        customType,
        data,
      } as SessionEntry);
    },
    sendUserMessage(content: string, options?: Record<string, unknown>) {
      sentUserMessages.push({ content, options });
    },
    getThinkingLevel: () => thinkingLevel,
    setThinkingLevel(level: ThinkingLevel) {
      thinkingLevel = level;
    },
    setActiveTools() {
      setActiveToolsCalls++;
    },
  } as unknown as ExtensionAPI;

  const ext = createPlanExtension({ agentDir: opts.agentDir });
  ext(pi);

  async function fire(eventName: string, event: Record<string, unknown> = {}) {
    let lastResult: any;
    for (const h of handlers.get(eventName) ?? []) {
      const res = await h(event, ctx);
      if (res !== undefined) lastResult = res;
      if (eventName === "before_agent_start" && res && typeof res === "object" && "message" in res && res.message) {
        const msg = res.message as {
          customType: string;
          content: unknown;
          display: boolean;
          details?: unknown;
        };
        branch.push({
          type: "custom_message",
          id: `cm-${branch.length + 1}`,
          parentId: null,
          timestamp: new Date().toISOString(),
          customType: msg.customType,
          content: msg.content,
          display: msg.display,
          details: msg.details,
        } as unknown as SessionEntry);
      }
    }
    return lastResult;
  }

  async function runCommand(name: string, args = "") {
    const cmd = commands.get(name);
    assert.ok(cmd, `Command /${name} not registered`);
    await cmd.handler(args, ctx);
  }

  function pushAssistantMessage(id: string, text: string, stopReason = "stop") {
    branch.push({
      type: "message",
      id,
      parentId: null,
      timestamp: new Date().toISOString(),
      message: {
        role: "assistant",
        content: [{ type: "text", text }],
        stopReason,
        timestamp: Date.now(),
      },
    } as unknown as SessionEntry);
  }

  return {
    fire,
    runCommand,
    pushAssistantMessage,
    handlers,
    commands,
    registeredTools,
    registeredShortcuts,
    markdownTransformers,
    sentUserMessages,
    notifications,
    widgets,
    statuses,
    renderFooter: (width = 90) => footerContainer.render(width),
    branch,
    newSessionCalls,
    getThinkingLevel: () => thinkingLevel,
    getSetActiveToolsCalls: () => setActiveToolsCalls,
    getApprovalPromptCount: () => customApprovalPrompts,
    getEditorFactory: () => editorFactory,
    ctx: ctx as ExtensionContext,
  };
}

test("never blocks tools, never calls setActiveTools, and registers no LLM tools or conflicting shortcuts", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({ agentDir: dir });
  assert.equal(h.handlers.has("tool_call"), false);
  assert.deepEqual(h.registeredTools, []);
  assert.deepEqual(h.registeredShortcuts, []);
  assert.equal(h.markdownTransformers.length, 1);

  await h.fire("session_start", { reason: "startup" });
  await h.runCommand("plan");
  assert.equal(h.getSetActiveToolsCalls(), 0);
});

test("collaboration_mode section is omitted initially, injected in Plan mode, and patched on exit for mid-convo-system models", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({
    agentDir: dir,
    model: {
      provider: "openai",
      id: "gpt-5.3-codex",
      reasoning: true,
      compat: { supportsMidConvoSystemMessages: true },
    },
  });
  await h.fire("session_start", { reason: "startup" });

  // Untouched Default session: no collaboration_mode section injected
  const defaultSections: Record<string, string> = {};
  const defaultRes = await h.fire("before_agent_start", {
    systemPromptOptions: { sections: defaultSections },
  });
  assert.equal("collaboration_mode" in defaultSections, false);
  assert.equal(defaultRes, undefined);

  // Enter Plan mode: no widget left behind
  await h.runCommand("plan");
  assert.equal(h.widgets.size, 0);

  const planSections: Record<string, string> = {};
  const planRes = await h.fire("before_agent_start", {
    systemPromptOptions: { sections: planSections },
  });
  assert.equal(planSections["collaboration_mode"], PLAN_MODE_PROMPT);
  assert.equal(planRes, undefined);

  // Exit Plan mode back to Default -> explicit exit notice injected
  await h.runCommand("plan");
  assert.equal(h.widgets.size, 0);
  assert.equal(h.renderFooter()[0]!.includes("(Plan mode)"), false);

  const exitedSections: Record<string, string> = {};
  const exitRes = await h.fire("before_agent_start", {
    systemPromptOptions: { sections: exitedSections },
  });
  assert.equal(exitedSections["collaboration_mode"], DEFAULT_MODE_EXIT_PROMPT);
  assert.equal(exitRes, undefined);
});

test("models without mid-convo system messages (Gemini) inject hidden turn-level mode messages across Plan -> Default -> Plan and compaction", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({ agentDir: dir }); // default mock model is google-ai-ultra/gemini-4-neon (no supportsMidConvoSystemMessages)
  await h.fire("session_start", { reason: "startup" });

  // Untouched Default turn: neither section nor custom message
  const s0: Record<string, string> = {};
  assert.equal(await h.fire("before_agent_start", { systemPromptOptions: { sections: s0 } }), undefined);
  assert.equal("collaboration_mode" in s0, false);

  // 1) Enter Plan mode: footer shows badge, system section stays untouched (cache-preserving), hidden custom message delivered
  await h.runCommand("plan");
  assert.equal(h.widgets.size, 0);
  assert.ok(h.renderFooter()[0]!.endsWith("(Plan mode) (google-ai-ultra) gemini-4-neon • medium"));

  const s1: Record<string, string> = {};
  const r1 = await h.fire("before_agent_start", { systemPromptOptions: { sections: s1 } });
  assert.equal("collaboration_mode" in s1, false);
  assert.deepEqual(r1, {
    message: {
      customType: MODE_MESSAGE_TYPE,
      content: wrapCollaborationModeMessage(PLAN_MODE_PROMPT),
      display: false,
      details: { mode: "plan" },
    },
  });

  // Follow-up turn while still in Plan mode: no duplicate injection
  const r1Follow = await h.fire("before_agent_start", { systemPromptOptions: { sections: {} } });
  assert.equal(r1Follow, undefined);

  // 2) Exit Plan mode to execute: delivers hidden Default mode exit message at turn boundary
  await h.runCommand("plan");
  const r2 = await h.fire("before_agent_start", { systemPromptOptions: { sections: {} } });
  assert.deepEqual(r2, {
    message: {
      customType: MODE_MESSAGE_TYPE,
      content: wrapCollaborationModeMessage(DEFAULT_MODE_EXIT_PROMPT),
      display: false,
      details: { mode: "default" },
    },
  });

  // Subsequent Default turns: zero extra messages
  assert.equal(await h.fire("before_agent_start", { systemPromptOptions: { sections: {} } }), undefined);

  // 3) Re-enter Plan mode in the SAME session after execution: injects fresh Plan mode message at the latest turn
  await h.runCommand("plan");
  const r3 = await h.fire("before_agent_start", { systemPromptOptions: { sections: {} } });
  assert.deepEqual(r3, {
    message: {
      customType: MODE_MESSAGE_TYPE,
      content: wrapCollaborationModeMessage(PLAN_MODE_PROMPT),
      display: false,
      details: { mode: "plan" },
    },
  });

  // 4) After compaction while still in Plan mode: automatically re-injects Plan mode message
  h.branch.push({
    type: "compaction",
    id: "cmp-1",
    parentId: null,
    timestamp: new Date().toISOString(),
    summary: "Compacted",
    firstKeptEntryId: "cmp-1",
    tokensBefore: 50000,
  } as unknown as SessionEntry);
  const r4 = await h.fire("before_agent_start", { systemPromptOptions: { sections: {} } });
  assert.deepEqual(r4, {
    message: {
      customType: MODE_MESSAGE_TYPE,
      content: wrapCollaborationModeMessage(PLAN_MODE_PROMPT),
      display: false,
      details: { mode: "plan" },
    },
  });
});

test("Plan thinking level override applies on enter and restores on exit, and /plan <prompt> sends immediately", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  savePlanConfig({ planThinkingLevel: "high" }, dir);

  const h = createHarness({ agentDir: dir, initialThinking: "max" });
  await h.fire("session_start", { reason: "startup" });
  assert.equal(h.getThinkingLevel(), "max");

  await h.runCommand("plan", "Design a cache layer");
  assert.equal(h.getThinkingLevel(), "high");
  assert.deepEqual(h.sentUserMessages, [{ content: "Design a cache layer", options: undefined }]);

  // Exit Plan restores "max"
  await h.runCommand("plan");
  assert.equal(h.getThinkingLevel(), "max");
});

test("agent_settled approval choice 'implement' exits Plan, restores thinking, and sends Implement the plan.", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  savePlanConfig({ planThinkingLevel: "high" }, dir);

  const h = createHarness({
    agentDir: dir,
    initialThinking: "max",
    approvalChoice: "implement",
  });
  await h.fire("session_start", { reason: "startup" });
  await h.runCommand("plan");
  assert.equal(h.getThinkingLevel(), "high");

  h.pushAssistantMessage("a1", "<proposed_plan>\n# My Plan\n- Do X\n</proposed_plan>");
  await h.fire("agent_settled", { aborted: false });

  assert.equal(h.getApprovalPromptCount(), 1);
  assert.equal(h.getThinkingLevel(), "max");
  assert.equal(h.renderFooter()[0]!.includes("(Plan mode)"), false);
  assert.deepEqual(h.sentUserMessages, [{ content: IMPLEMENT_PLAN_MESSAGE, options: undefined }]);

  // Re-firing agent_settled does not re-prompt
  await h.fire("agent_settled", { aborted: false });
  assert.equal(h.getApprovalPromptCount(), 1);
});

test("agent_settled approval choice 'implement-fresh' hands off to fresh Default session via /plan __implement_fresh", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  savePlanConfig({ planThinkingLevel: "high" }, dir);

  const h = createHarness({
    agentDir: dir,
    planFlag: true,
    initialThinking: "max",
    approvalChoice: "implement-fresh",
  });
  await h.fire("session_start", { reason: "startup" });
  // Started in Plan mode due to --plan flag
  assert.ok(h.renderFooter()[0]!.includes("(Plan mode) (google-ai-ultra) gemini-4-neon • high"));
  assert.equal(h.getThinkingLevel(), "high");

  h.pushAssistantMessage("a2", "Summary\n\n<proposed_plan>\n# Fresh Plan\n- Step A\n</proposed_plan>");
  await h.fire("agent_settled", { aborted: false });

  assert.equal(h.sentUserMessages.length, 1);
  assert.deepEqual(h.sentUserMessages[0], {
    content: "/plan __implement_fresh",
    options: { expandPromptTemplates: true },
  });

  // Simulate Pi dispatching the internal command
  await h.runCommand("plan", "__implement_fresh");
  assert.equal(h.newSessionCalls.length, 1);
  const call = h.newSessionCalls[0]!;
  assert.equal(call.parentSession, "/tmp/source-session.jsonl");
  assert.deepEqual(call.setupEntries, [
    { type: "custom", customType: STATE_ENTRY_TYPE, data: { mode: "default", hasEnteredPlan: false } },
    { type: "thinking_level_change", thinkingLevel: "max" },
  ]);
  assert.equal(call.freshUserMessages.length, 1);

  const savedFiles = readdirSync(join(dir, "plans"));
  assert.equal(savedFiles.length, 1);
  const savedFilePath = join(dir, "plans", savedFiles[0]!);
  assert.equal(readFileSync(savedFilePath, "utf8"), "# Fresh Plan\n- Step A\n");
  assert.ok(call.freshUserMessages[0]!.includes(savedFilePath));
  assert.ok(call.freshUserMessages[0]!.includes("# Fresh Plan\n- Step A"));

  // Stray manual invocation with no pending handoff is a safe no-op
  await h.runCommand("plan", "__implement_fresh");
  assert.equal(h.newSessionCalls.length, 1);
});

test("headless print mode still persists proposed_plan .md file without prompting UI", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({ agentDir: dir, mode: "print", planFlag: true });
  await h.fire("session_start", { reason: "startup" });
  h.pushAssistantMessage("p1", "<proposed_plan>\n# Headless Plan\n\n- Check\n</proposed_plan>");
  await h.fire("agent_settled", { aborted: false });

  assert.equal(h.getApprovalPromptCount(), 0);
  const savedFiles = readdirSync(join(dir, "plans"));
  assert.equal(savedFiles.length, 1);
  assert.equal(
    readFileSync(join(dir, "plans", savedFiles[0]!), "utf8"),
    "# Headless Plan\n\n- Check\n",
  );
});

test("agent_settled ignores aborted turns, non-stop turns, duplicate entries, and 'stay' keeps Plan mode", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({ agentDir: dir, approvalChoice: "stay" });
  await h.fire("session_start", { reason: "startup" });
  await h.runCommand("plan");

  h.pushAssistantMessage("a-err", "<proposed_plan>\n# Plan\n</proposed_plan>", "error");
  await h.fire("agent_settled", { aborted: false });
  assert.equal(h.getApprovalPromptCount(), 0);

  h.pushAssistantMessage("a-ok", "<proposed_plan>\n# Plan\n</proposed_plan>", "stop");
  await h.fire("agent_settled", { aborted: true });
  assert.equal(h.getApprovalPromptCount(), 0);

  await h.fire("agent_settled", { aborted: false });
  assert.equal(h.getApprovalPromptCount(), 1);
  assert.ok(h.renderFooter()[0]!.includes("(Plan mode) (google-ai-ultra) gemini-4-neon"));
  assert.deepEqual(h.sentUserMessages, []);

  // Same entry must not prompt again
  await h.fire("agent_settled", { aborted: false });
  assert.equal(h.getApprovalPromptCount(), 1);
});

test("session_tree and reload reconstruct persisted state; /plan thinking updates config live", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "pi-q3-plan-ext-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const h = createHarness({
    agentDir: dir,
    initialThinking: "low",
    initialBranch: [
      {
        type: "custom",
        id: "persisted-1",
        parentId: null,
        timestamp: new Date().toISOString(),
        customType: STATE_ENTRY_TYPE,
        data: { mode: "plan", hasEnteredPlan: true },
      } as SessionEntry,
    ],
  });

  await h.fire("session_start", { reason: "resume" });
  assert.ok(h.renderFooter()[0]!.includes("(Plan mode) (google-ai-ultra) gemini-4-neon"));

  await h.runCommand("plan", "thinking high");
  assert.equal(h.getThinkingLevel(), "high");

  await h.runCommand("plan", "thinking inherit");
  assert.equal(h.getThinkingLevel(), "low");

  // Simulate navigating back to an empty branch via session_tree
  h.branch.length = 0;
  await h.fire("session_tree", {});
  assert.equal(h.renderFooter()[0]!.includes("(Plan mode)"), false);

  await h.fire("session_shutdown", { reason: "quit" });
});
