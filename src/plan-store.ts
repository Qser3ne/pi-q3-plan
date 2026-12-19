import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { getAgentDir } from "@earendil-works/pi-coding-agent";
import { DEFAULT_PLANS_SUBDIR, type PlanConfig } from "./types.ts";

const MAX_SLUG_LENGTH = 48;

export interface SavePlanDocumentOptions {
  planText: string;
  config: PlanConfig;
  agentDir?: string;
  cwd?: string;
  now?: Date;
}

export interface SavedPlanDocument {
  filePath: string;
  displayPath: string;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatPlanTimestamp(date: Date): string {
  const year = date.getFullYear();
  const month = pad2(date.getMonth() + 1);
  const day = pad2(date.getDate());
  const hours = pad2(date.getHours());
  const minutes = pad2(date.getMinutes());
  const seconds = pad2(date.getSeconds());
  return `${year}-${month}-${day}_${hours}-${minutes}-${seconds}`;
}

export function extractPlanSlug(planText: string): string {
  const lines = planText.split(/\r?\n/);
  let heading: string | undefined;
  let firstNonEmpty: string | undefined;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (!firstNonEmpty) firstNonEmpty = line;
    const match = /^#{1,6}\s+(.+)$/.exec(line);
    if (match?.[1]) {
      heading = match[1].trim();
      break;
    }
  }

  const source = heading ?? firstNonEmpty ?? "plan";
  const cleaned = source
    .replace(/[`*_~[\]()<>:"/\\|?*]+/g, " ")
    .replace(/[^\p{L}\p{N}\s-]+/gu, " ")
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (!cleaned) return "plan";
  const sliced = Array.from(cleaned).slice(0, MAX_SLUG_LENGTH).join("").replace(/-+$/g, "");
  return sliced || "plan";
}

export function resolvePlanDirectory(
  config: PlanConfig,
  options: { agentDir?: string; cwd?: string } = {},
): string {
  const agentDir = options.agentDir ?? getAgentDir();
  const rawDir = config.planDir?.trim();
  if (!rawDir) {
    return join(agentDir, DEFAULT_PLANS_SUBDIR);
  }
  if (rawDir === "~") {
    return homedir();
  }
  if (rawDir.startsWith("~/") || rawDir.startsWith("~\\")) {
    return join(homedir(), rawDir.slice(2));
  }
  if (isAbsolute(rawDir)) {
    return rawDir;
  }
  return resolve(options.cwd ?? process.cwd(), rawDir);
}

export function formatDisplayPath(filePath: string): string {
  const home = homedir();
  if (home && (filePath === home || filePath.startsWith(`${home}/`) || filePath.startsWith(`${home}\\`))) {
    return `~${filePath.slice(home.length)}`;
  }
  return filePath;
}

/**
 * Persist a proposed/approved plan as a standalone timestamped Markdown file.
 * Never overwrites an existing file; appends `-2`, `-3`, ... on same-second collisions.
 */
export function savePlanDocument(options: SavePlanDocumentOptions): SavedPlanDocument {
  const dir = resolvePlanDirectory(options.config, {
    agentDir: options.agentDir,
    cwd: options.cwd,
  });
  mkdirSync(dir, { recursive: true });

  const stamp = formatPlanTimestamp(options.now ?? new Date());
  const slug = extractPlanSlug(options.planText);
  const baseName = `${stamp}-${slug}`;

  let filePath = join(dir, `${baseName}.md`);
  let counter = 2;
  while (existsSync(filePath)) {
    filePath = join(dir, `${baseName}-${counter}.md`);
    counter++;
  }

  const normalizedContent = `${options.planText.trim()}\n`;
  writeFileSync(filePath, normalizedContent, "utf8");
  return {
    filePath,
    displayPath: formatDisplayPath(filePath),
  };
}
