/** Parses "HH:MM" (24-hour, UTC) into minutes after 00:00, or null when invalid. */
export function parseClockMinutes(value: string): number | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) {
    return null;
  }
  return Number(match[1]) * 60 + Number(match[2]);
}

export interface SessionBounds {
  startMs: number;
  endMs: number;
}

/**
 * UTC start and end of the session on the UTC day that contains nowMs.
 * The session does not cross midnight; config rejects start >= end.
 */
export function sessionBoundsUtc(
  nowMs: number,
  startMinutes: number,
  endMinutes: number,
): SessionBounds {
  const now = new Date(nowMs);
  const dayStartMs = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return {
    startMs: dayStartMs + startMinutes * 60_000,
    endMs: dayStartMs + endMinutes * 60_000,
  };
}
