import assert from "node:assert/strict";
import { test } from "node:test";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { stripTerminalSequences, visibleWidth, type Component, type TUI } from "@earendil-works/pi-tui";
import {
  attachFooterPlanBadge,
  findFooterContainer,
  injectPlanModeBadge,
} from "../src/footer-badge.ts";

const plainTheme = {
  fg: (_color: string, text: string) => text,
  bold: (text: string) => text,
};

const ansiTheme = {
  fg: (color: string, text: string) => (color === "accent" ? `\x1b[36m${text}\x1b[0m` : `\x1b[2m${text}\x1b[0m`),
  bold: (text: string) => `\x1b[1m${text}\x1b[22m`,
};

test("injectPlanModeBadge prepends (Plan mode) right before (provider) model in custom 3-line footer", () => {
  const width = 90;
  const left = "\x1b[2m~/application/pi-extensions\x1b[0m";
  const right = "\x1b[2m(google-ai-ultra) gemini-4-neon • high\x1b[0m";
  const gap = " ".repeat(width - visibleWidth(left) - visibleWidth(right));
  const lines = [
    `${left}${gap}${right}`,
    "🧠 12%/1000k Today 1.2k",
    "mcp: 2",
  ];

  const out = injectPlanModeBadge(lines, width, {
    provider: "google-ai-ultra",
    modelId: "gemini-4-neon",
    theme: ansiTheme,
  });

  const plain0 = stripTerminalSequences(out[0]!);
  assert.equal(visibleWidth(out[0]!), width);
  assert.ok(plain0.endsWith("(Plan mode) (google-ai-ultra) gemini-4-neon • high"));
  assert.ok(plain0.startsWith("~/application/pi-extensions"));
  assert.equal(out[1], lines[1]);
  assert.equal(out[2], lines[2]);
});

test("injectPlanModeBadge handles native Pi footer without provider prefix and narrow widths", () => {
  const width = 65;
  const left = "↑1.2k ↓300 42%/200k";
  const right = "gemini-4-neon • high";
  const line1 = `${left}${" ".repeat(width - left.length - right.length)}${right}`;
  const out = injectPlanModeBadge(["~/project", line1], width, {
    provider: "google-ai-ultra",
    modelId: "gemini-4-neon",
    theme: plainTheme,
  });

  assert.equal(out[0], "~/project");
  assert.equal(visibleWidth(out[1]!), width);
  assert.ok(out[1]!.endsWith("(Plan mode) gemini-4-neon • high"));

  // Narrow width truncates left side instead of overflowing
  const narrowWidth = 58;
  const narrowLeft = "~/very/long/project/workspace/directory/name";
  const narrowRight = "(google-ai-ultra) gemini-4-neon • high";
  const narrowLine = `${narrowLeft}  ${narrowRight}`;
  const narrowOut = injectPlanModeBadge([narrowLine], narrowWidth, {
    provider: "google-ai-ultra",
    modelId: "gemini-4-neon",
    theme: plainTheme,
  });
  assert.ok(visibleWidth(narrowOut[0]!) <= narrowWidth);
  assert.ok(narrowOut[0]!.includes("(Plan mode) (google-ai-ultra) gemini-4-neon • high"));
});

test("findFooterContainer locates footer container in both main-screen and fullscreen VStack layouts", () => {
  const footerContainer = {
    children: [{ render: () => ["footer"], invalidate() {} }],
    render: () => ["footer"],
    invalidate() {},
  };

  const mainScreenRoot = {
    children: [
      { children: [], render: () => [], invalidate() {} },
      { children: [], render: () => [], invalidate() {} },
      footerContainer,
    ],
    render: () => [],
    invalidate() {},
  } as unknown as Component;
  assert.equal(findFooterContainer(mainScreenRoot), footerContainer);

  const dockVStack = {
    entries: [
      { component: { children: [], render: () => [], invalidate() {} } },
      { component: footerContainer },
    ],
    render: () => [],
    invalidate() {},
  };
  const fullscreenRoot = {
    children: [
      {
        entries: [
          { component: { render: () => [], invalidate() {} } },
          { component: dockVStack },
        ],
        render: () => [],
        invalidate() {},
      },
    ],
    render: () => [],
    invalidate() {},
  } as unknown as Component;
  assert.equal(findFooterContainer(fullscreenRoot), footerContainer);
});

test("attachFooterPlanBadge wraps footerContainer without leaving widgets behind and restores on dispose", () => {
  let planMode = false;
  let invalidations = 0;
  let renderRequests = 0;
  const widgets = new Map<string, unknown>();

  const footerChild = {
    render(width: number) {
      const left = "~/app";
      const right = "(google-ai-ultra) gemini-4-neon • high";
      return [`${left}${" ".repeat(Math.max(2, width - left.length - right.length))}${right}`];
    },
    invalidate() {},
  };
  const footerContainer = {
    children: [footerChild],
    render(width: number) {
      return this.children.flatMap((c) => c.render(width));
    },
    invalidate() {
      invalidations++;
    },
  };
  const originalRender = footerContainer.render;

  const tui = {
    children: [
      { children: [], render: () => [], invalidate() {} },
      footerContainer,
    ],
    requestRender() {
      renderRequests++;
    },
  } as unknown as TUI;

  const ctx = {
    mode: "tui",
    hasUI: true,
    model: { provider: "google-ai-ultra", id: "gemini-4-neon" },
    ui: {
      theme: plainTheme,
      setWidget(key: string, factory: undefined | ((root: TUI) => Component)) {
        if (factory) widgets.set(key, factory(tui));
        else widgets.delete(key);
      },
      setStatus() {},
    },
  } as unknown as ExtensionContext;

  const handle = attachFooterPlanBadge(ctx, {
    isPlanMode: () => planMode,
    getContext: () => ctx,
  });

  // Probe widget cleaned up immediately
  assert.equal(widgets.size, 0);

  // Default mode: untouched
  assert.equal(footerContainer.render(80)[0]!.includes("(Plan mode)"), false);

  // Plan mode: badge appears right before (provider) model
  planMode = true;
  handle.refresh();
  assert.equal(invalidations, 1);
  assert.equal(renderRequests, 1);
  assert.ok(
    footerContainer.render(80)[0]!.endsWith("(Plan mode) (google-ai-ultra) gemini-4-neon • high"),
  );

  // Dispose restores original render function
  handle.dispose();
  assert.equal(footerContainer.render, originalRender);
});
