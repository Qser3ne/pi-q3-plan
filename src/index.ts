import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import type { AutocompleteItem, TUI } from "@earendil-works/pi-tui";
import { promptPlanApproval } from "./approval-ui.ts";
import { isValidPlanThinkingSetting, loadPlanConfig, savePlanConfig } from "./config.ts";
import { createPlanEditorFactory } from "./editor.ts";
import { attachFooterPlanBadge, type FooterPlanBadgeHandle } from "./footer-badge.ts";
import { extractProposedPlan, transformProposedPlanMarkdown } from "./plan-parser.ts";
import { savePlanDocument, type SavedPlanDocument } from "./plan-store.ts";
import {
  buildFreshImplementPrompt,
  IMPLEMENT_PLAN_MESSAGE,
  loadDefaultModeExitPrompt,
  loadPlanModePrompt,
  wrapCollaborationModeMessage,
} from "./prompts.ts";
import {
  createDefaultState,
  findLatestAssistantEntry,
  findLatestDeliveredMode,
  reconstructStateFromBranch,
  supportsMidConvoSystemMessages,
} from "./state.ts";
import {
  clampThinkingLevel,
  resolvePlanEntryThinkingOverride,
  stepThinkingLevel,
  type ThinkingStepDirection,
} from "./thinking.ts";
import {
  INTERNAL_FRESH_IMPLEMENT_ARG,
  MODE_MESSAGE_TYPE,
  PLAN_THINKING_SETTINGS,
  STATE_ENTRY_TYPE,
  type ModeMessageDetails,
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
    let footerBadge: FooterPlanBadgeHandle | undefined;
    let approvalPromptOpen = false;
    let pendingFreshHandoff: PendingFreshHandoff | undefined;

    const getAgentDirArg = () => options.agentDir;

    function persistState(): void {
      pi.appendEntry<PersistedPlanState>(STATE_ENTRY_TYPE, { ...state });
    }

    function syncModeChrome(_ctx: ExtensionContext | undefined): void {
      footerBadge?.refresh();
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
      footerBadge?.dispose();
      footerBadge = undefined;

      activeCtx = ctx;
      approvalPromptOpen = false;
      pendingFreshHandoff = undefined;

      const reconstructed = reconstructStateFromBranch(ctx.sessionManager.getBranch());
      state = reconstructed.state;

      if (!reconstructed.hasPersistedEntry && pi.getFlag("plan") === true) {
        enterPlanMode(ctx, false);
      }

      if (ctx.hasUI) {
        footerBadge = attachFooterPlanBadge(ctx, {
          isPlanMode: () => state.mode === "plan",
          getContext: () => activeCtx ?? ctx,
        });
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

    pi.on("model_select", (_event, ctx) => {
      activeCtx = ctx;
      syncModeChrome(ctx);
    });

    pi.on("session_shutdown", () => {
      pendingFreshHandoff = undefined;
      approvalPromptOpen = false;
      footerBadge?.dispose();
      footerBadge = undefined;
      activeCtx = undefined;
      activeTui = undefined;
    });

    pi.on("before_agent_start", (event, ctx) => {
      activeCtx = ctx;

      // Models with native mid-conversation system message support (e.g. GPT-5/6, Claude 4.8+/5.x,
      // Kimi K3) receive `<collaboration_mode>` in-place via Pi's structured system section diff.
      if (supportsMidConvoSystemMessages(ctx.model)) {
        if (state.mode === "plan") {
          event.systemPromptOptions.sections["collaboration_mode"] =
            loadPlanModePrompt(getAgentDirArg());
        } else if (state.hasEnteredPlan) {
          event.systemPromptOptions.sections["collaboration_mode"] =
            loadDefaultModeExitPrompt(getAgentDirArg());
        }
        return;
      }

      // Models without mid-conversation system messages (such as Gemini) collapse later system
      // patches back into Turn 0's systemInstruction, breaking both recency attention when
      // re-entering Plan mode mid-session and prefix caching. Deliver mode transitions in-place
      // as hidden turn-level custom messages right beside the current user turn instead.
      const deliveredMode = findLatestDeliveredMode(ctx.sessionManager.getBranch());
      if (state.mode === "plan" && deliveredMode !== "plan") {
        return {
          message: {
            customType: MODE_MESSAGE_TYPE,
            content: wrapCollaborationModeMessage(loadPlanModePrompt(getAgentDirArg())),
            display: false,
            details: { mode: "plan" } satisfies ModeMessageDetails,
          },
        };
      }
      if (state.mode === "default" && deliveredMode === "plan") {
        return {
          message: {
            customType: MODE_MESSAGE_TYPE,
            content: wrapCollaborationModeMessage(loadDefaultModeExitPrompt(getAgentDirArg())),
            display: false,
            details: { mode: "default" } satisfies ModeMessageDetails,
          },
        };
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
