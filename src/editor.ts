import {
  CustomEditor,
  type ExtensionUIContext,
  type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  matchesKey,
  type EditorComponent,
  type EditorTheme,
  type TUI,
} from "@earendil-works/pi-tui";
import type { ThinkingStepDirection } from "./thinking.ts";

export type EditorFactory = NonNullable<ReturnType<ExtensionUIContext["getEditorComponent"]>>;

export interface PlanEditorController {
  isPlanMode(): boolean;
  onTogglePlanMode(): void;
  onStepThinking(direction: ThinkingStepDirection): void;
  getPlanBorderColor(): (text: string) => string;
  onEditorCreated?(tui: TUI): void;
}

const WRAPPED_MARKER = Symbol("pi-q3-plan:editor-factory");

type MarkedEditorFactory = EditorFactory & { [WRAPPED_MARKER]?: true };

export function isPlanEditorFactory(factory: EditorFactory | undefined): boolean {
  return Boolean(factory && (factory as MarkedEditorFactory)[WRAPPED_MARKER]);
}

function isAutocompleteOpen(editor: unknown): boolean {
  if (
    typeof editor === "object" &&
    editor !== null &&
    "isShowingAutocomplete" in editor &&
    typeof (editor as { isShowingAutocomplete?: unknown }).isShowingAutocomplete === "function"
  ) {
    return Boolean((editor as { isShowingAutocomplete(): boolean }).isShowingAutocomplete());
  }
  return false;
}

function handlePlanShortcuts(
  data: string,
  editor: unknown,
  controller: PlanEditorController,
): boolean {
  if (isKeyRelease(data)) {
    return false;
  }
  if (matchesKey(data, "shift+tab")) {
    controller.onTogglePlanMode();
    return true;
  }
  if (!isAutocompleteOpen(editor)) {
    if (matchesKey(data, "shift+up")) {
      controller.onStepThinking("up");
      return true;
    }
    if (matchesKey(data, "shift+down")) {
      controller.onStepThinking("down");
      return true;
    }
  }
  return false;
}

export class PlanCustomEditor extends CustomEditor {
  private readonly controller: PlanEditorController;
  private hostBorderColor: (text: string) => string;

  constructor(
    tui: TUI,
    editorTheme: EditorTheme,
    keybindings: KeybindingsManager,
    controller: PlanEditorController,
  ) {
    super(tui, editorTheme, keybindings, { embedWorkingStatus: true });
    this.controller = controller;
    this.hostBorderColor = this.borderColor;

    // Intercept Pi's dynamic borderColor updates (e.g. thinking-level tinting in Default mode)
    // while dynamically overriding the rendered border color whenever Plan mode is active.
    Object.defineProperty(this, "borderColor", {
      configurable: true,
      enumerable: true,
      get: () =>
        this.controller.isPlanMode()
          ? this.controller.getPlanBorderColor()
          : this.hostBorderColor,
      set: (value: (text: string) => string) => {
        if (typeof value === "function") {
          this.hostBorderColor = value;
        }
      },
    });
  }

  override handleInput(data: string): void {
    if (handlePlanShortcuts(data, this, this.controller)) {
      return;
    }
    super.handleInput(data);
  }
}

/**
 * Wrap an existing custom editor component from another extension so our shortcuts
 * and Plan-mode border tint compose cleanly without dropping the upstream editor.
 */
function wrapExistingEditor(
  base: EditorComponent,
  controller: PlanEditorController,
): EditorComponent {
  let hostBorderColor = base.borderColor;

  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "handleInput") {
        return (data: string) => {
          if (handlePlanShortcuts(data, target, controller)) {
            return;
          }
          target.handleInput(data);
        };
      }
      if (prop === "borderColor") {
        return controller.isPlanMode() ? controller.getPlanBorderColor() : hostBorderColor;
      }
      if (prop === "render") {
        return (width: number) => {
          if ("borderColor" in target) {
            target.borderColor = controller.isPlanMode()
              ? controller.getPlanBorderColor()
              : hostBorderColor;
          }
          return target.render(width);
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === "function" ? value.bind(target) : value;
    },
    set(target, prop, value, receiver) {
      if (prop === "borderColor") {
        hostBorderColor = value as ((str: string) => string) | undefined;
        if (!controller.isPlanMode()) {
          return Reflect.set(target, prop, value, receiver);
        }
        return true;
      }
      return Reflect.set(target, prop, value, receiver);
    },
  });
}

export function createPlanEditorFactory(
  controller: PlanEditorController,
  baseFactory?: EditorFactory,
): EditorFactory {
  const effectiveBase = isPlanEditorFactory(baseFactory) ? undefined : baseFactory;
  const factory: MarkedEditorFactory = (tui, editorTheme, keybindings) => {
    controller.onEditorCreated?.(tui);
    if (effectiveBase) {
      return wrapExistingEditor(effectiveBase(tui, editorTheme, keybindings), controller);
    }
    return new PlanCustomEditor(tui, editorTheme, keybindings, controller);
  };
  factory[WRAPPED_MARKER] = true;
  return factory;
}
