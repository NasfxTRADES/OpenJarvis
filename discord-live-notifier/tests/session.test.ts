import { describe, expect, it } from "vitest";
import { parseClockMinutes, sessionBoundsUtc } from "../src/session.js";

describe("parseClockMinutes", () => {
  it("parses valid UTC times", () => {
    expect(parseClockMinutes("00:00")).toBe(0);
    expect(parseClockMinutes("12:30")).toBe(750);
    expect(parseClockMinutes("23:15")).toBe(1395);
    expect(parseClockMinutes(" 9:05 ")).toBe(545);
  });

  it("rejects invalid times", () => {
    expect(parseClockMinutes("24:00")).toBeNull();
    expect(parseClockMinutes("12:60")).toBeNull();
    expect(parseClockMinutes("noon")).toBeNull();
    expect(parseClockMinutes("12:3")).toBeNull();
  });
});

describe("sessionBoundsUtc", () => {
  it("returns the UTC session bounds for the day of nowMs", () => {
    const now = Date.parse("2026-12-30T14:30:00Z");
    const { startMs, endMs } = sessionBoundsUtc(now, 12 * 60, 23 * 60 + 15);
    expect(new Date(startMs).toISOString()).toBe("2026-12-30T12:00:00.000Z");
    expect(new Date(endMs).toISOString()).toBe("2026-12-30T23:15:00.000Z");
  });

  it("handles a delayed run that lands after midnight UTC", () => {
    const now = Date.parse("2026-12-31T00:20:00Z");
    const { startMs, endMs } = sessionBoundsUtc(now, 12 * 60, 23 * 60 + 15);
    expect(now).toBeLessThan(startMs);
    expect(new Date(startMs).toISOString()).toBe("2026-12-31T12:00:00.000Z");
    expect(new Date(endMs).toISOString()).toBe("2026-12-31T23:15:00.000Z");
  });
});
