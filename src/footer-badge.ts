import {
  FooterComponent,
  type ExtensionContext,
  type Theme,
} from "@earendil-works/pi-coding-agent";
import {
  sliceByColumn,
  stripTerminalSequences,
  truncateToWidth,
  visibleWidth,
  type Component,
  type TUI,
} from "@earendil-works/pi-tui";

const PROBE_WIDGET_KEY = "pi-q3-plan:footer-probe";
const FALLBACK_STATUS_KEY = "pi-q3-plan:mode";
const BADGE_PLAIN = "(Plan mode)";

interface ContainerLike extends Component {
  children?: readonly Component[];
}

interface StackEntryLike {
  component?: Component;
}

interface StackLike extends Component {
  entries?: readonly StackEntryLike[];
}

export interface FooterBadgeContext {
  provider?: string;
  modelId?: string;
  theme: Pick<Theme, "fg" | "bold">;
}

export interface FooterPlanBadgeHandle {
  refresh(): void;
  dispose(): void;
}

function getDirectChildren(node: Component): Component[] {
  const asContainer = node as ContainerLike;
  if (Array.isArray(asContainer.children)) {
    return [...asContainer.children];
  }
  const asStack = node as StackLike;
  if (Array.isArray(asStack.entries)) {
    return asStack.entries
      .map((entry) => entry?.component)
      .filter((comp): comp is Component => Boolean(comp));
  }
  return [];
}

function isContainerLike(node: Component | undefined): node is ContainerLike {
  return Boolean(
    node &&
      typeof node.render === "function" &&
      Array.isArray((node as ContainerLike).children),
  );
}

/**
 * Locate Pi's `footerContainer` in both main-screen and fullscreen VStack layouts.
 * Wrapping `footerContainer.render` preserves compatibility with both Pi's built-in
 * FooterComponent and third-party custom footers installed via `ctx.ui.setFooter()`.
 */
export function findFooterContainer(root: Component): ContainerLike | undefined {
  // 1. Prefer a direct container holding Pi's native FooterComponent (when no custom footer is active).
  const queue: Component[] = [root];
  const visited = new Set<Component>();
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);

    if (
      isContainerLike(current) &&
      current.children!.length === 1 &&
      current.children![0] instanceof FooterComponent
    ) {
      return current;
    }
    for (const child of getDirectChildren(current)) {
      queue.push(child);
    }
  }

  // 2. Otherwise (e.g. a custom footer like pi-qser3ne-patch already replaced FooterComponent),
  // walk the trailing slot down the layout tree: main-screen root -> last child, or
  // fullscreen root VStack -> dock VStack -> last child (footerContainer).
  let cursor: Component | undefined = root;
  let lastContainer: ContainerLike | undefined;
  const walked = new Set<Component>();
  while (cursor && !walked.has(cursor)) {
    walked.add(cursor);
    const children = getDirectChildren(cursor);
    if (children.length === 0) break;
    const trailing = children[children.length - 1]!;
    if (isContainerLike(trailing)) {
      lastContainer = trailing;
      break;
    }
    cursor = trailing;
  }

  return lastContainer;
}

function findModelMatchIndex(plain: string, provider?: string, modelId?: string): number {
  const candidates: string[] = [];
  if (provider && modelId) {
    candidates.push(`(${provider}) ${modelId}`);
  }
  if (modelId) {
    candidates.push(modelId);
  } else {
    candidates.push("no-model");
  }

  for (const candidate of candidates) {
    const idx = plain.lastIndexOf(candidate);
    if (idx !== -1) {
      return idx;
    }
  }
  return -1;
}

function resetIfStyled(segment: string): string {
  return segment.includes("\x1b") ? `${segment}\x1b[0m` : segment;
}

function injectBadgeIntoLine(
  line: string,
  width: number,
  matchIndex: number,
  plain: string,
  theme: Pick<Theme, "fg" | "bold">,
): string {
  if (plain.includes(`${BADGE_PLAIN} `)) {
    return line;
  }

  const badgeStyled = `${theme.bold(theme.fg("accent", BADGE_PLAIN))} `;
  const badgeWidth = visibleWidth(badgeStyled);

  const totalPlainWidth = visibleWidth(plain);
  const targetCol = visibleWidth(plain.slice(0, matchIndex));
  const rightWidth = totalPlainWidth - targetCol;
  const rightStyled = resetIfStyled(sliceByColumn(line, targetCol, rightWidth, true));
  const rightWithBadge = `${badgeStyled}${rightStyled}`;
  const rightWithBadgeWidth = badgeWidth + rightWidth;

  const leftTrimmedPlain = plain.slice(0, matchIndex).trimEnd();
  const leftContentWidth = visibleWidth(leftTrimmedPlain);

  if (leftContentWidth === 0) {
    if (rightWithBadgeWidth <= width) {
      const pad = Math.max(0, width - rightWithBadgeWidth);
      return `${" ".repeat(pad)}${rightWithBadge}`;
    }
    return truncateToWidth(rightWithBadge, width, "");
  }

  const leftStyled = resetIfStyled(sliceByColumn(line, 0, leftContentWidth, true));
  const minGap = 2;
  const maxLeftWidth = width - rightWithBadgeWidth - minGap;

  if (leftContentWidth <= maxLeftWidth) {
    const gap = width - leftContentWidth - rightWithBadgeWidth;
    return `${leftStyled}${" ".repeat(gap)}${rightWithBadge}`;
  }

  if (maxLeftWidth >= 4) {
    const ellipsis = theme.fg("dim", "...");
    const truncatedLeft = resetIfStyled(truncateToWidth(leftStyled, maxLeftWidth, ellipsis));
    const gap = Math.max(minGap, width - visibleWidth(truncatedLeft) - rightWithBadgeWidth);
    return `${truncatedLeft}${" ".repeat(gap)}${rightWithBadge}`;
  }

  return truncateToWidth(`${leftStyled} ${rightWithBadge}`, width, "");
}

/**
 * Prepend `(Plan mode) ` immediately before the model indicator in the rendered footer lines,
 * preserving right alignment and surrounding ANSI styles.
 */
export function injectPlanModeBadge(
  lines: readonly string[],
  width: number,
  badgeCtx: FooterBadgeContext,
): string[] {
  if (width <= 0 || lines.length === 0) return [...lines];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const plain = stripTerminalSequences(line);
    const matchIndex = findModelMatchIndex(plain, badgeCtx.provider, badgeCtx.modelId);
    if (matchIndex !== -1) {
      const next = [...lines];
      next[i] = injectBadgeIntoLine(line, width, matchIndex, plain, badgeCtx.theme);
      return next;
    }
  }

  return [...lines];
}

/**
 * Non-destructively attach a Plan-mode badge decorator to Pi's footer container.
 * Falls back to `ctx.ui.setStatus()` only when the host does not expose a TUI footer container.
 */
export function attachFooterPlanBadge(
  ctx: ExtensionContext,
  options: {
    isPlanMode(): boolean;
    getContext(): ExtensionContext;
  },
): FooterPlanBadgeHandle {
  let disposed = false;
  let tui: TUI | undefined;
  let footerContainer: ContainerLike | undefined;
  let originalRender: Component["render"] | undefined;
  let wrappedRender: Component["render"] | undefined;

  if (ctx.mode === "tui") {
    try {
      ctx.ui.setWidget(
        PROBE_WIDGET_KEY,
        (root) => {
          tui = root;
          footerContainer = findFooterContainer(root);
          return { render: () => [], invalidate() {} };
        },
        { placement: "belowEditor" },
      );
    } catch {
      tui = undefined;
      footerContainer = undefined;
    } finally {
      try {
        ctx.ui.setWidget(PROBE_WIDGET_KEY, undefined);
      } catch {
        /* Unsupported host */
      }
    }
  }

  if (footerContainer) {
    const target = footerContainer;
    originalRender = target.render;
    wrappedRender = (width: number) => {
      const lines = originalRender!.call(target, width);
      if (disposed || !options.isPlanMode()) {
        return lines;
      }
      const liveCtx = options.getContext();
      return injectPlanModeBadge(lines, width, {
        provider: liveCtx.model?.provider,
        modelId: liveCtx.model?.id,
        theme: liveCtx.ui.theme,
      });
    };
    target.render = wrappedRender;
  }

  const syncFallbackStatus = () => {
    if (footerContainer) return;
    const liveCtx = options.getContext();
    if (!liveCtx.hasUI) return;
    liveCtx.ui.setStatus(
      FALLBACK_STATUS_KEY,
      !disposed && options.isPlanMode() ? BADGE_PLAIN : undefined,
    );
  };

  return {
    refresh() {
      if (disposed) return;
      if (footerContainer) {
        footerContainer.invalidate?.();
        tui?.requestRender();
      } else {
        syncFallbackStatus();
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (footerContainer && originalRender && footerContainer.render === wrappedRender) {
        footerContainer.render = originalRender;
        footerContainer.invalidate?.();
        tui?.requestRender();
      } else {
        const liveCtx = options.getContext();
        if (liveCtx.hasUI) {
          liveCtx.ui.setStatus(FALLBACK_STATUS_KEY, undefined);
        }
      }
    },
  };
}
