import type { MarkdownTransformContext } from "@earendil-works/pi-coding-agent";

export interface ExtractedProposedPlan {
  planText: string;
  beforeText: string;
  afterText: string;
  openLineIndex: number;
  closeLineIndex: number;
}

interface FenceState {
  markerChar: "`" | "~";
  markerLength: number;
}

const OPEN_TAG = "<proposed_plan>";
const CLOSE_TAG = "</proposed_plan>";

function updateFenceState(line: string, current: FenceState | null): FenceState | null {
  const trimmed = line.trimStart();
  if (!current) {
    const openMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (!openMatch) return null;
    const fence = openMatch[1]!;
    return {
      markerChar: fence[0] as "`" | "~",
      markerLength: fence.length,
    };
  }
  const closePattern = current.markerChar === "`" ? /^`{3,}\s*$/ : /^~{3,}\s*$/;
  if (closePattern.test(trimmed)) {
    const length = trimmed.trimEnd().length;
    if (length >= current.markerLength) {
      return null;
    }
  }
  return current;
}

/**
 * Extract the first complete `<proposed_plan>...</proposed_plan>` block whose tags
 * appear on their own lines outside fenced code blocks.
 * Returns null if no complete non-empty block exists.
 */
export function extractProposedPlan(markdown: string): ExtractedProposedPlan | null {
  const lines = markdown.split(/\r?\n/);
  let fence: FenceState | null = null;
  let openLineIndex = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const trimmed = line.trim();

    if (openLineIndex === -1) {
      if (!fence && trimmed === OPEN_TAG) {
        openLineIndex = i;
        continue;
      }
      fence = updateFenceState(line, fence);
      continue;
    }

    // Inside <proposed_plan>: ignore closing tags that live inside fenced examples.
    if (!fence && trimmed === CLOSE_TAG) {
      const planText = lines.slice(openLineIndex + 1, i).join("\n").trim();
      if (!planText) return null;
      return {
        planText,
        beforeText: lines.slice(0, openLineIndex).join("\n"),
        afterText: lines.slice(i + 1).join("\n"),
        openLineIndex,
        closeLineIndex: i,
      };
    }
    fence = updateFenceState(line, fence);
  }

  return null;
}

function findStreamingOpenTagLine(lines: string[]): number {
  let fence: FenceState | null = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (!fence && line.trim() === OPEN_TAG) {
      return i;
    }
    fence = updateFenceState(line, fence);
  }
  return -1;
}

function formatPlanHeader(): string {
  return "---\n**Proposed Plan**\n";
}

function formatPlanFooter(): string {
  return "\n---";
}

/**
 * Display-only Markdown transformer for assistant messages.
 * Formats `<proposed_plan>` blocks cleanly as a framed "Proposed Plan" section
 * without altering the stored message text or LLM context.
 */
export function transformProposedPlanMarkdown(
  markdown: string,
  context: Pick<MarkdownTransformContext, "messageType" | "isStreaming">,
): string {
  if (context.messageType !== "assistant") return markdown;
  if (!markdown.includes(OPEN_TAG)) return markdown;

  const extracted = extractProposedPlan(markdown);
  if (extracted) {
    const parts: string[] = [];
    const before = extracted.beforeText.trimEnd();
    const after = extracted.afterText.trimStart();

    if (before.length > 0) {
      parts.push(before);
    }
    parts.push(`${formatPlanHeader()}\n${extracted.planText}${formatPlanFooter()}`);
    if (after.length > 0) {
      parts.push(after);
    }
    return parts.join("\n\n");
  }

  // While streaming, replace an unclosed opening `<proposed_plan>` line with the card header
  // so raw XML tags do not flash awkwardly in the transcript.
  if (context.isStreaming) {
    const lines = markdown.split(/\r?\n/);
    const openLineIndex = findStreamingOpenTagLine(lines);
    if (openLineIndex !== -1) {
      const before = lines.slice(0, openLineIndex).join("\n").trimEnd();
      const body = lines.slice(openLineIndex + 1).join("\n").replace(/^\n+/, "");
      const header = body.length > 0 ? `${formatPlanHeader()}\n${body}` : formatPlanHeader().trimEnd();
      return before.length > 0 ? `${before}\n\n${header}` : header;
    }
  }

  return markdown;
}
