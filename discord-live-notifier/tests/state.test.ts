import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { emptyState, loadState, parseState, saveState } from "../src/state.js";
import { LivePoller } from "../src/poller.js";

const LIVE_CHANNEL = "1520311207121391686";
const HOST_ID = "1269855930418335805";
const MINUTE = 60_000;

function makePoller(state?: ReturnType<typeof emptyState>) {
  return new LivePoller({
    voiceChannelId: LIVE_CHANNEL,
    hostUserIds: [HOST_ID],
    cooldownMs: 10 * MINUTE,
    logger: { info: () => {} },
    state,
  });
}

describe("state file", () => {
  it("saves and loads state from disk", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-notifier-"));
    const file = join(dir, ".state", "state.json");
    const state = {
      version: 1 as const,
      hosts: {
        [HOST_ID]: { lastChannelId: LIVE_CHANNEL, lastPostedAt: 12345 },
      },
    };
    saveState(file, state);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual(state);
    expect(loadState(file, { info: () => {} })).toEqual(state);
  });

  it("returns empty state when the file is missing or invalid", () => {
    const dir = mkdtempSync(join(tmpdir(), "live-notifier-"));
    const missing = join(dir, "missing.json");
    expect(loadState(missing, { info: () => {} })).toEqual(emptyState());

    const invalid = join(dir, "invalid.json");
    writeFileSync(invalid, "not json", "utf8");
    expect(loadState(invalid, { info: () => {} })).toEqual(emptyState());
    expect(parseState(JSON.stringify({ version: 2, hosts: {} }))).toBeNull();
  });

  it("keeps the cooldown across runs from saved state", () => {
    const firstRun = makePoller();
    expect(firstRun.handlePoll(HOST_ID, LIVE_CHANNEL, 0).action).toBe("post");
    const saved = JSON.parse(JSON.stringify(firstRun.exportState()));

    // New run, host left at 2 min, rejoins at 6 min: still in cooldown.
    const secondRun = makePoller(saved);
    expect(secondRun.handlePoll(HOST_ID, null, 2 * MINUTE).action).toBe("skip");
    expect(secondRun.handlePoll(HOST_ID, LIVE_CHANNEL, 6 * MINUTE)).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "cooldown",
    });
  });

  it("does not post again after a restart while the host is still in the channel", () => {
    const firstRun = makePoller();
    expect(firstRun.handlePoll(HOST_ID, LIVE_CHANNEL, 0).action).toBe("post");
    const saved = JSON.parse(JSON.stringify(firstRun.exportState()));

    // A manual re-run or the second scheduled run sees the same live channel.
    const secondRun = makePoller(saved);
    expect(secondRun.handlePoll(HOST_ID, LIVE_CHANNEL, 2 * MINUTE)).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "already-in-live-channel",
    });
  });

  it("posts as before when the cache is missing", () => {
    const poller = makePoller(undefined);
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 0)).toEqual({
      action: "post",
      userId: HOST_ID,
    });
  });
});
