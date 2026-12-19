import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { Text, type AutocompleteItem, type TUI } from "@earendil-works/pi-tui";
import { promptPlanApproval } from "./approval-ui.ts";
import { isValidPlanThinkingSetting, loadPlanConfig, savePlanConfig } from "./config.ts";
import { createPlanEditorFactory } from "./editor.ts";
import { extractProposedPlan, transformProposedPlanMarkdown } from "./plan-parser.ts";
import { savePlanDocument, type SavedPlanDocument } from "./plan-store.ts";
import {
  buildFreshImplementPrompt,
  DEFAULT_MODE_EXIT_PROMPT,
  IMPLEMENT_PLAN_MESSAGE,
  PLAN_MODE_PROMPT,
} from "./prompts.ts";
import {
  createDefaultState,
  findLatestAssistantEntry,
  reconstructStateFromBranch,
} from "./state.ts";
import {
  clampThinkingLevel,
  resolvePlanEntryThinkingOverride,
  stepThinkingLevel,
  type ThinkingStepDirection,
} from "./thinking.ts";
import {
  INTERNAL_FRESH_IMPLEMENT_ARG,
  MODE_WIDGET_KEY,
  PLAN_THINKING_SETTINGS,
  STATE_ENTRY_TYPE,
  type PendingFreshHandoff,
  type PersistedPlanState,
  type PlanThinkingSetting,
} from "./types.ts";

export interface CreatePlanExtensionOptions {
  agentDir?: string;
}

export function createPlanExtension(options: CreatePlanExtensionOptions = {}) {
  return function planExtension(pi: ExtensionAPI): void {
    let state: PersistedPlanState = createDefaultState();
    let activeCtx: ExtensionContext | undefined;
    let activeTui: TUI | undefined;
    let approvalPromptOpen = false;
    let pendingFreshHandoff: PendingFreshHandoff | undefined;

    const getAgentDirArg = () => options.agentDir;

    function persistState(): void {
      pi.appendEntry<PersistedPlanState>(STATE_ENTRY_TYPE, { ...state });
    }

    function syncModeChrome(ctx: ExtensionContext | undefined): void {
      if (!ctx || !ctx.hasUI) return;
      if (state.mode === "plan") {
        if (ctx.mode === "tui") {
          ctx.ui.setWidget(
            MODE_WIDGET_KEY,
            (_tui, theme) =>
              new Text(
                `${theme.bold(theme.fg("accent", "Plan mode"))}${theme.fg("dim", " · Shift+Tab to cycle")}`,
                0,
                0,
              ),
            { placement: "belowEditor" },
          );
        } else {
          ctx.ui.setWidget(MODE_WIDGET_KEY, ["Plan mode · Shift+Tab to cycle"], {
            placement: "belowEditor",
          });
        }
      } else {
        ctx.ui.setWidget(MODE_WIDGET_KEY, undefined);
      }
      activeTui?.requestRender();
    }

    function enterPlanMode(ctx: ExtensionContext, notify = false): boolean {
      if (state.mode === "plan") {
        syncModeChrome(ctx);
        return false;
      }

      const config = loadPlanConfig(getAgentDirArg());
      const override = resolvePlanEntryThinkingOverride(config.planThinkingLevel, ctx.model);
      let prePlanThinkingLevel = state.prePlanThinkingLevel;

      if (override !== undefined) {
        prePlanThinkingLevel = pi.getThinkingLevel();
        pi.setThinkingLevel(override);
      } else {
        prePlanThinkingLevel = undefined;
      }

      state = {
        ...state,
        mode: "plan",
        hasEnteredPlan: true,
        prePlanThinkingLevel,
      };
      persistState();
      syncModeChrome(ctx);

      if (notify && ctx.hasUI) {
        const suffix = override !== undefined ? ` (thinking: ${override})` : "";
        ctx.ui.notify(`Plan mode enabled${suffix}`, "info");
      }
      return true;
    }

    function exitPlanMode(ctx: ExtensionContext, notify = false): boolean {
      if (state.mode !== "plan") {
        syncModeChrome(ctx);
        return false;
      }

      const restoreLevel = state.prePlanThinkingLevel;
      if (restoreLevel !== undefined) {
        const clamped = clampThinkingLevel(ctx.model, restoreLevel);
        pi.setThinkingLevel(clamped);
      }

      state = {
        ...state,
        mode: "default",
        hasEnteredPlan: true,
        prePlanThinkingLevel: undefined,
      };
      persistState();
      syncModeChrome(ctx);

      if (notify && ctx.hasUI) {
        ctx.ui.notify("Switched to Default mode", "info");
      }
      return true;
    }

    function togglePlanMode(ctx: ExtensionContext): void {
      if (state.mode === "plan") {
        exitPlanMode(ctx, false);
      } else {
        enterPlanMode(ctx, false);
      }
    }

    function handleStepThinking(ctx: ExtensionContext, direction: ThinkingStepDirection): void {
      const current = pi.getThinkingLevel();
      const result = stepThinkingLevel(ctx.model, current, direction);
      if (result.changed) {
        pi.setThinkingLevel(result.level);
        if (ctx.hasUI) {
          ctx.ui.notify(`Thinking level: ${result.level}`, "info");
        }
        return;
      }
      if (ctx.hasUI) {
        if (result.boundary === "unsupported") {
          ctx.ui.notify("Current model does not support adjustable thinking levels", "info");
        } else if (result.boundary === "highest") {
          ctx.ui.notify(`Thinking level: ${result.level} (highest)`, "info");
        } else if (result.boundary === "lowest") {
          ctx.ui.notify(`Thinking level: ${result.level} (lowest)`, "info");
        }
      }
    }

    function applyPlanThinkingSetting(
      setting: PlanThinkingSetting,
      ctx: ExtensionContext,
    ): void {
      savePlanConfig({ planThinkingLevel: setting }, getAgentDirArg());

      if (state.mode === "plan") {
        if (setting === "inherit") {
          if (state.prePlanThinkingLevel !== undefined) {
            const restored = clampThinkingLevel(ctx.model, state.prePlanThinkingLevel);
            pi.setThinkingLevel(restored);
            state = { ...state, prePlanThinkingLevel: undefined };
            persistState();
          }
        } else {
          const prePlan = state.prePlanThinkingLevel ?? pi.getThinkingLevel();
          const override = clampThinkingLevel(ctx.model, setting);
          pi.setThinkingLevel(override);
          state = { ...state, prePlanThinkingLevel: prePlan };
          persistState();
        }
      }

      if (ctx.hasUI) {
        ctx.ui.notify(`Plan mode thinking level set to: ${setting}`, "info");
      }
    }

    async function handleThinkingCommand(
      rawValue: string | undefined,
      ctx: ExtensionCommandContext,
    ): Promise<void> {
      const currentConfig = loadPlanConfig(getAgentDirArg());
      const value = rawValue?.trim();

      if (!value) {
        if (!ctx.hasUI) {
          return;
        }
        const optionsList = PLAN_THINKING_SETTINGS.map((setting) =>
          setting === currentConfig.planThinkingLevel ? `${setting} (current)` : setting,
        );
        const picked = await ctx.ui.select("Plan mode thinking level:", optionsList);
        if (!picked) return;
        const normalized = picked.replace(/\s+\(current\)$/, "");
        if (isValidPlanThinkingSetting(normalized)) {
          applyPlanThinkingSetting(normalized, ctx);
        }
        return;
      }

      if (!isValidPlanThinkingSetting(value)) {
        if (ctx.hasUI) {
          ctx.ui.notify(
            `Invalid thinking level "${value}". Valid values: ${PLAN_THINKING_SETTINGS.join(", ")}`,
            "warning",
          );
        }
        return;
      }

      applyPlanThinkingSetting(value, ctx);
    }

    async function handleFreshImplementHandoff(ctx: ExtensionCommandContext): Promise<void> {
      const handoff = pendingFreshHandoff;
      pendingFreshHandoff = undefined;
      if (!handoff) {
        return;
      }

      await ctx.waitForIdle();
      const parentSession = ctx.sessionManager.getSessionFile();
      const kickoff = buildFreshImplementPrompt(handoff.planText, handoff.planPath);
      const restoreThinkingLevel = handoff.restoreThinkingLevel;

      const result = await ctx.newSession({
        parentSession,
        setup: async (sm) => {
          // Explicitly mark the fresh implementation session as Default mode so `--plan`
          // cannot pull it back into Plan mode during startup.
          sm.appendCustomEntry(STATE_ENTRY_TYPE, createDefaultState());
          if (restoreThinkingLevel !== undefined) {
            sm.appendThinkingLevelChange(restoreThinkingLevel);
          }
        },
        withSession: async (nextCtx) => {
          await nextCtx.sendUserMessage(kickoff);
        },
      });

      if (result.cancelled && ctx.hasUI) {
        ctx.ui.notify("New session cancelled; stayed in Plan mode.", "info");
      }
    }

    pi.registerFlag("plan", {
      description: "Start new sessions in Plan mode",
      type: "boolean",
      default: false,
    });

    pi.registerMarkdownTransformer(transformProposedPlanMarkdown, {
      messageTypes: ["assistant"],
    });

    pi.registerCommand("plan", {
      description: "Toggle Plan mode, send a planning prompt, or configure Plan thinking level",
      getArgumentCompletions: (prefix: string): AutocompleteItem[] | null => {
        const trimmedStart = prefix.trimStart();
        if (trimmedStart.startsWith("thinking")) {
          const rest = trimmedStart.slice("thinking".length);
          if (rest.length === 0) {
            return PLAN_THINKING_SETTINGS.map((level) => ({
              value: `thinking ${level}`,
              label: `thinking ${level}`,
              description:
                level === "inherit"
                  ? "Inherit current session thinking level"
                  : `Use ${level} thinking in Plan mode`,
            }));
          }
          if (rest.startsWith(" ")) {
            const levelPrefix = rest.trimStart().toLowerCase();
            const matches = PLAN_THINKING_SETTINGS.filter((level) =>
              level.startsWith(levelPrefix),
            ).map((level) => ({
              value: `thinking ${level}`,
              label: `thinking ${level}`,
              description:
                level === "inherit"
                  ? "Inherit current session thinking level"
                  : `Use ${level} thinking in Plan mode`,
            }));
            return matches.length > 0 ? matches : null;
          }
          return null;
        }

        if ("thinking".startsWith(trimmedStart.toLowerCase())) {
          return [
            {
              value: "thinking",
              label: "thinking",
              description: "Configure Plan mode thinking level",
            },
          ];
        }
        return null;
      },
      handler: async (args, ctx) => {
        activeCtx = ctx;
        const trimmed = args.trim();

        if (trimmed === INTERNAL_FRESH_IMPLEMENT_ARG) {
          await handleFreshImplementHandoff(ctx);
          return;
        }

        if (trimmed.length === 0) {
          togglePlanMode(ctx);
          return;
        }

        if (trimmed === "thinking" || /^thinking\s+/.test(trimmed)) {
          const levelArg = trimmed === "thinking" ? undefined : trimmed.slice("thinking".length).trim();
          await handleThinkingCommand(levelArg, ctx);
          return;
        }

        enterPlanMode(ctx, false);
        pi.sendUserMessage(trimmed);
      },
    });

    pi.on("session_start", (_event, ctx) => {
      activeCtx = ctx;
      approvalPromptOpen = false;
      pendingFreshHandoff = undefined;

      const reconstructed = reconstructStateFromBranch(ctx.sessionManager.getBranch());
      state = reconstructed.state;

      if (!reconstructed.hasPersistedEntry && pi.getFlag("plan") === true) {
        enterPlanMode(ctx, false);
      }

      if (ctx.mode === "tui") {
        const previousFactory = ctx.ui.getEditorComponent();
        ctx.ui.setEditorComponent(
          createPlanEditorFactory(
            {
              isPlanMode: () => state.mode === "plan",
              onTogglePlanMode: () => {
                if (activeCtx) togglePlanMode(activeCtx);
              },
              onStepThinking: (direction) => {
                if (activeCtx) handleStepThinking(activeCtx, direction);
              },
              getPlanBorderColor: () => {
                const theme = activeCtx?.ui.theme ?? ctx.ui.theme;
                return (text: string) => theme.fg("accent", text);
              },
              onEditorCreated: (tui) => {
                activeTui = tui;
              },
            },
            previousFactory,
          ),
        );
      }

      syncModeChrome(ctx);
    });

    pi.on("session_tree", (_event, ctx) => {
      activeCtx = ctx;
      const reconstructed = reconstructStateFromBranch(ctx.sessionManager.getBranch());
      state = reconstructed.state;
      syncModeChrome(ctx);
    });

    pi.on("session_shutdown", (_event, ctx) => {
      pendingFreshHandoff = undefined;
      approvalPromptOpen = false;
      if (ctx.hasUI) {
        ctx.ui.setWidget(MODE_WIDGET_KEY, undefined);
      }
      activeCtx = undefined;
      activeTui = undefined;
    });

    pi.on("before_agent_start", (event, ctx) => {
      activeCtx = ctx;
      if (state.mode === "plan") {
        event.systemPromptOptions.sections["collaboration_mode"] = PLAN_MODE_PROMPT;
      } else if (state.hasEnteredPlan) {
        event.systemPromptOptions.sections["collaboration_mode"] = DEFAULT_MODE_EXIT_PROMPT;
      }
    });

    pi.on("agent_settled", async (event, ctx) => {
      activeCtx = ctx;
      if (event.aborted) return;
      if (state.mode !== "plan") return;
      if (approvalPromptOpen) return;

      const latest = findLatestAssistantEntry(ctx.sessionManager.getBranch());
      if (!latest) return;
      if (latest.stopReason !== "stop") return;
      if (latest.entryId === state.lastPromptedAssistantEntryId) return;

      const extracted = extractProposedPlan(latest.text);
      if (!extracted) return;

      let saved: SavedPlanDocument | undefined;
      try {
        saved = savePlanDocument({
          planText: extracted.planText,
          config: loadPlanConfig(getAgentDirArg()),
          agentDir: getAgentDirArg(),
          cwd: ctx.cwd,
        });
      } catch (error) {
        if (ctx.hasUI) {
          const message = error instanceof Error ? error.message : String(error);
          ctx.ui.notify(`Failed to save plan file: ${message}`, "warning");
        }
      }

      state = {
        ...state,
        lastPromptedAssistantEntryId: latest.entryId,
        ...(saved ? { lastSavedPlanPath: saved.filePath } : {}),
      };
      persistState();

      if (!ctx.hasUI) return;

      approvalPromptOpen = true;
      let choice;
      try {
        choice = await promptPlanApproval(ctx, {
          savedPlanPath: saved?.displayPath,
        });
      } finally {
        approvalPromptOpen = false;
      }

      if (choice === "implement") {
        exitPlanMode(ctx, false);
        pi.sendUserMessage(IMPLEMENT_PLAN_MESSAGE);
        return;
      }

      if (choice === "implement-fresh") {
        const restoreThinkingLevel =
          state.prePlanThinkingLevel !== undefined
            ? clampThinkingLevel(ctx.model, state.prePlanThinkingLevel)
            : undefined;
        pendingFreshHandoff = {
          planText: extracted.planText,
          planPath: saved?.filePath,
          restoreThinkingLevel,
        };
        pi.sendUserMessage(`/plan ${INTERNAL_FRESH_IMPLEMENT_ARG}`, {
          expandPromptTemplates: true,
        });
      }
    });
  };
}

export default createPlanExtension();
