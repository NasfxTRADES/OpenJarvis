import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface HostState {
  lastChannelId: string | null;
  lastPostedAt?: number;
}

export interface NotifierState {
  version: 1;
  hosts: Record<string, HostState>;
}

export interface StateLogger {
  info(message: string): void;
}

export function emptyState(): NotifierState {
  return { version: 1, hosts: {} };
}

function isHostState(value: unknown): value is HostState {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const candidate = value as Record<string, unknown>;
  const channelOk =
    candidate.lastChannelId === null ||
    typeof candidate.lastChannelId === "string";
  const postedOk =
    candidate.lastPostedAt === undefined ||
    (typeof candidate.lastPostedAt === "number" &&
      Number.isFinite(candidate.lastPostedAt));
  return channelOk && postedOk;
}

export function parseState(raw: string): NotifierState | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null) {
    return null;
  }
  const candidate = parsed as Record<string, unknown>;
  if (candidate.version !== 1) {
    return null;
  }
  if (typeof candidate.hosts !== "object" || candidate.hosts === null) {
    return null;
  }

  const hosts: Record<string, HostState> = {};
  for (const [userId, value] of Object.entries(
    candidate.hosts as Record<string, unknown>,
  )) {
    if (isHostState(value)) {
      hosts[userId] = value;
    }
  }
  return { version: 1, hosts };
}

/**
 * Reads the saved state file. Returns empty state when the file is missing
 * (normal on a first run) or invalid, so the bot behaves as before.
 */
export function loadState(
  filePath: string,
  logger: StateLogger = console,
): NotifierState {
  let raw: string;
  try {
    raw = readFileSync(filePath, "utf8");
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== "ENOENT") {
      logger.info(`[state] could not read ${filePath}: ${String(error)}`);
    }
    return emptyState();
  }

  const state = parseState(raw);
  if (!state) {
    logger.info(`[state] ignoring invalid state file ${filePath}`);
    return emptyState();
  }
  return state;
}

export function saveState(filePath: string, state: NotifierState): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tempPath = `${filePath}.tmp`;
  writeFileSync(tempPath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  renameSync(tempPath, filePath);
}
