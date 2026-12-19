import type {
  ExtensionContext,
  KeybindingsManager,
  Theme,
} from "@earendil-works/pi-coding-agent";
import {
  isKeyRelease,
  matchesKey,
  truncateToWidth,
  type Component,
  type TUI,
} from "@earendil-works/pi-tui";
import type { ApprovalChoice } from "./types.ts";

export interface ApprovalOption {
  choice: ApprovalChoice;
  label: string;
  description: string;
}

export const APPROVAL_TITLE = "Implement this plan?";

export const APPROVAL_OPTIONS: readonly ApprovalOption[] = [
  {
    choice: "implement",
    label: "Yes, implement this plan",
    description: "Switch to Default and start coding",
  },
  {
    choice: "implement-fresh",
    label: "Yes, clear context and implement",
    description: "Fresh thread with this plan",
  },
  {
    choice: "stay",
    label: "No, stay in Plan mode",
    description: "Continue planning with the model",
  },
] as const;

export interface PlanApprovalOptions {
  savedPlanPath?: string;
}

export class PlanApprovalComponent implements Component {
  private selectedIndex = 0;
  private readonly tui: TUI;
  private readonly theme: Theme;
  private readonly keybindings: KeybindingsManager;
  private readonly done: (choice: ApprovalChoice) => void;
  private readonly savedPlanPath?: string;

  constructor(
    tui: TUI,
    theme: Theme,
    keybindings: KeybindingsManager,
    done: (choice: ApprovalChoice) => void,
    options: PlanApprovalOptions = {},
  ) {
    this.tui = tui;
    this.theme = theme;
    this.keybindings = keybindings;
    this.done = done;
    this.savedPlanPath = options.savedPlanPath;
  }

  getSelectedIndex(): number {
    return this.selectedIndex;
  }

  render(width: number): string[] {
    const safeWidth = Math.max(1, width);
    const rule = this.theme.fg("border", "─".repeat(safeWidth));
    const lines: string[] = [
      rule,
      truncateToWidth(this.theme.bold(this.theme.fg("accent", APPROVAL_TITLE)), safeWidth),
    ];

    if (this.savedPlanPath) {
      lines.push(truncateToWidth(this.theme.fg("dim", `Saved: ${this.savedPlanPath}`), safeWidth));
    }

    lines.push("");

    for (let i = 0; i < APPROVAL_OPTIONS.length; i++) {
      const option = APPROVAL_OPTIONS[i]!;
      const selected = i === this.selectedIndex;
      const prefix = selected ? this.theme.fg("accent", "› ") : "  ";
      const numberLabel = `${i + 1}. ${option.label}`;
      const mainText = selected
        ? this.theme.bold(this.theme.fg("accent", numberLabel))
        : numberLabel;
      const descText = this.theme.fg("dim", `  ${option.description}`);
      lines.push(truncateToWidth(`${prefix}${mainText}${descText}`, safeWidth));
    }

    lines.push("");
    lines.push(
      truncateToWidth(
        this.theme.fg("dim", "↑↓ navigate · 1-3 select · Enter confirm · Esc stay in Plan mode"),
        safeWidth,
      ),
    );
    lines.push(rule);
    return lines;
  }

  handleInput(data: string): void {
    if (isKeyRelease(data)) return;

    if (
      this.keybindings.matches(data, "tui.select.up") ||
      matchesKey(data, "up") ||
      data === "k"
    ) {
      this.selectedIndex =
        (this.selectedIndex - 1 + APPROVAL_OPTIONS.length) % APPROVAL_OPTIONS.length;
      this.tui.requestRender();
      return;
    }

    if (
      this.keybindings.matches(data, "tui.select.down") ||
      matchesKey(data, "down") ||
      data === "j"
    ) {
      this.selectedIndex = (this.selectedIndex + 1) % APPROVAL_OPTIONS.length;
      this.tui.requestRender();
      return;
    }

    if (data === "1" || data === "2" || data === "3") {
      const index = Number(data) - 1;
      const option = APPROVAL_OPTIONS[index];
      if (option) {
        this.selectedIndex = index;
        this.done(option.choice);
      }
      return;
    }

    if (
      this.keybindings.matches(data, "tui.select.confirm") ||
      matchesKey(data, "enter") ||
      matchesKey(data, "return")
    ) {
      const option = APPROVAL_OPTIONS[this.selectedIndex];
      this.done(option ? option.choice : "stay");
      return;
    }

    if (
      this.keybindings.matches(data, "tui.select.cancel") ||
      matchesKey(data, "escape") ||
      matchesKey(data, "ctrl+c")
    ) {
      this.done("stay");
    }
  }

  invalidate(): void {}
}

export async function promptPlanApproval(
  ctx: ExtensionContext,
  options: PlanApprovalOptions = {},
): Promise<ApprovalChoice> {
  if (!ctx.hasUI) {
    return "stay";
  }

  if (ctx.mode === "tui") {
    const result = await ctx.ui.custom<ApprovalChoice>(
      (tui, theme, keybindings, done) =>
        new PlanApprovalComponent(tui, theme, keybindings, done, options),
    );
    return result ?? "stay";
  }

  const title = options.savedPlanPath
    ? `${APPROVAL_TITLE} (Saved: ${options.savedPlanPath})`
    : APPROVAL_TITLE;
  const labels = APPROVAL_OPTIONS.map((option) => `${option.label} — ${option.description}`);
  const picked = await ctx.ui.select(title, labels);
  if (!picked) {
    return "stay";
  }
  const index = labels.indexOf(picked);
  return index >= 0 ? APPROVAL_OPTIONS[index]!.choice : "stay";
}
