import { describe, expect, it } from "vitest";
import {
  LIVE_MESSAGE,
  WEBHOOK_USERNAME,
  postLiveAnnouncement,
} from "../src/notifier.js";
import {
  LivePoller,
  fetchVoiceChannelId,
  type PollDecision,
} from "../src/poller.js";

const LIVE_CHANNEL = "1520311207121391686";
const OTHER_CHANNEL = "111111111111111111";
const HOST_ID = "1269855930418335805";
const MINUTE = 60_000;

function makePoller() {
  return new LivePoller({
    voiceChannelId: LIVE_CHANNEL,
    hostUserIds: [HOST_ID],
    cooldownMs: 10 * MINUTE,
    logger: { info: () => {} },
  });
}

describe("fetchVoiceChannelId", () => {
  it("returns null when Discord answers 404 (not in voice)", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      capturedUrl = String(url);
      capturedAuth = String(
        (init?.headers as Record<string, string> | undefined)?.Authorization,
      );
      return new Response(JSON.stringify({ message: "Unknown Voice State", code: 10065 }), {
        status: 404,
      });
    }) as typeof fetch;

    const result = await fetchVoiceChannelId("guild-1", HOST_ID, "bot-token", fakeFetch);
    expect(result).toBeNull();
    expect(capturedUrl).toBe(
      `https://discord.com/api/v10/guilds/guild-1/voice-states/${HOST_ID}`,
    );
    expect(capturedAuth).toBe("Bot bot-token");
  });

  it("returns the channel id when the user is in voice", async () => {
    const fakeFetch = (async () =>
      new Response(JSON.stringify({ channel_id: LIVE_CHANNEL }), {
        status: 200,
      })) as typeof fetch;

    const result = await fetchVoiceChannelId("guild-1", HOST_ID, "bot-token", fakeFetch);
    expect(result).toBe(LIVE_CHANNEL);
  });

  it("throws on other errors so the next poll can retry", async () => {
    const fakeFetch = (async () =>
      new Response("server error", { status: 500 })) as typeof fetch;

    await expect(
      fetchVoiceChannelId("guild-1", HOST_ID, "bot-token", fakeFetch),
    ).rejects.toThrow(/500/);
  });
});

describe("LivePoller trigger logic", () => {
  it("posts when the host is seen in the live channel", () => {
    const poller = makePoller();
    const decision = poller.handlePoll(HOST_ID, LIVE_CHANNEL, 1_000);
    expect(decision).toEqual({ action: "post", userId: HOST_ID });
  });

  it("does not post again while the host stays in the live channel", () => {
    const poller = makePoller();
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 0).action).toBe("post");
    const second: PollDecision = poller.handlePoll(
      HOST_ID,
      LIVE_CHANNEL,
      20_000,
    );
    expect(second).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "already-in-live-channel",
    });
  });

  it("treats 404 / not in voice as not live", () => {
    const poller = makePoller();
    expect(poller.handlePoll(HOST_ID, null, 0).action).toBe("skip");
    expect(poller.handlePoll(HOST_ID, null, 20_000).action).toBe("skip");
  });

  it("ignores the host being in another voice channel", () => {
    const poller = makePoller();
    expect(poller.handlePoll(HOST_ID, OTHER_CHANNEL, 0).action).toBe("skip");
    // Moving from another channel into the live channel does trigger a post.
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 20_000).action).toBe("post");
  });

  it("does not post when the host reconnects inside the cooldown", () => {
    const poller = makePoller();
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 0).action).toBe("post");
    // Leaves (404), then rejoins 6 minutes later.
    expect(poller.handlePoll(HOST_ID, null, 1 * MINUTE).action).toBe("skip");
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 6 * MINUTE)).toEqual({
      action: "skip",
      userId: HOST_ID,
      reason: "cooldown",
    });
  });

  it("posts when the host leaves and returns after the cooldown", () => {
    const poller = makePoller();
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 0).action).toBe("post");
    expect(poller.handlePoll(HOST_ID, null, 5 * MINUTE).action).toBe("skip");
    expect(poller.handlePoll(HOST_ID, LIVE_CHANNEL, 10 * MINUTE)).toEqual({
      action: "post",
      userId: HOST_ID,
    });
  });

  it("ignores users who are not configured hosts", () => {
    const poller = makePoller();
    expect(poller.handlePoll("some-other-user", LIVE_CHANNEL, 0)).toEqual({
      action: "skip",
      userId: "some-other-user",
      reason: "not-host",
    });
  });
});

describe("Announcement message and webhook", () => {
  it("uses the exact promo message starting with @everyone and the ATLAS username", async () => {
    expect(LIVE_MESSAGE).toBe(
      [
        "@everyone",
        "🔴 NASFX IS LIVE",
        "🇺🇸 NEW YORK SESSION",
        "Live analysis & trade execution.",
        "⬇️ JOIN HERE",
        "https://discord.gg/K66fZxwfz",
      ].join("\n"),
    );
    expect(WEBHOOK_USERNAME).toBe("ATLAS");

    let captured: { url: string; init?: RequestInit } | undefined;
    const fakeFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      captured = { url: String(url), init };
      return new Response(null, { status: 204 });
    }) as typeof fetch;

    const result = await postLiveAnnouncement(
      "https://discord.com/api/webhooks/123/abc",
      fakeFetch,
    );
    expect(result).toEqual({ ok: true, status: 204 });
    expect(captured?.url).toBe("https://discord.com/api/webhooks/123/abc");
    const body = JSON.parse(String(captured?.init?.body));
    expect(body.username).toBe("ATLAS");
    expect(body.content).toBe(LIVE_MESSAGE);
    expect(body.content.split("\n")[0]).toBe("@everyone");
    expect(body.allowed_mentions).toEqual({ parse: ["everyone"] });
  });
});
