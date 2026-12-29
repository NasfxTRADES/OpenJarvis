export const LIVE_MESSAGE = [
  "@everyone",
  "🔴 NASFX IS LIVE",
  "🇺🇸 NEW YORK SESSION",
  "Live analysis & trade execution.",
  "⬇️ JOIN HERE",
  "https://discord.gg/K66fZxwfz",
].join("\n");

export const WEBHOOK_USERNAME = "ATLAS";

export interface VoiceStateLike {
  guildId: string;
  channelId: string | null;
  userId: string;
  isBot: boolean;
}

export type SkipReason =
  | "wrong-guild"
  | "bot"
  | "not-host"
  | "not-entering-live-channel"
  | "cooldown";

export type Decision =
  | { action: "post"; userId: string }
  | { action: "skip"; userId: string; reason: SkipReason };

export interface NotifierLogger {
  info(message: string): void;
}

export interface NotifierOptions {
  guildId: string;
  voiceChannelId: string;
  hostUserIds: Iterable<string>;
  cooldownMs: number;
  logger?: NotifierLogger;
}

/**
 * Decides when a voice state update should post the live announcement.
 * Pure logic: the caller supplies the current time so tests can control it.
 */
export class LiveNotifier {
  private readonly guildId: string;
  private readonly voiceChannelId: string;
  private readonly hostUserIds: Set<string>;
  private readonly cooldownMs: number;
  private readonly logger: NotifierLogger;
  private readonly lastPostedAt = new Map<string, number>();

  constructor(options: NotifierOptions) {
    this.guildId = options.guildId;
    this.voiceChannelId = options.voiceChannelId;
    this.hostUserIds = new Set(options.hostUserIds);
    this.cooldownMs = options.cooldownMs;
    this.logger = options.logger ?? console;
  }

  handleVoiceStateUpdate(
    oldState: VoiceStateLike,
    newState: VoiceStateLike,
    nowMs: number = Date.now(),
  ): Decision {
    const userId = newState.userId;

    if (newState.guildId !== this.guildId) {
      return this.skip(userId, "wrong-guild", oldState, newState, nowMs);
    }

    if (newState.isBot) {
      return this.skip(userId, "bot", oldState, newState, nowMs);
    }

    if (!this.hostUserIds.has(userId)) {
      return this.skip(userId, "not-host", oldState, newState, nowMs);
    }

    // Joining the live channel means the user was not in it before and is in
    // it now. Moves between other channels, mutes and deafens leave the
    // channel IDs equal or outside the live channel, so they are skipped.
    const enteringLiveChannel =
      newState.channelId === this.voiceChannelId &&
      oldState.channelId !== this.voiceChannelId;

    if (!enteringLiveChannel) {
      return this.skip(
        userId,
        "not-entering-live-channel",
        oldState,
        newState,
        nowMs,
      );
    }

    const lastPosted = this.lastPostedAt.get(userId);
    if (lastPosted !== undefined && nowMs - lastPosted < this.cooldownMs) {
      return this.skip(userId, "cooldown", oldState, newState, nowMs, lastPosted);
    }

    this.lastPostedAt.set(userId, nowMs);
    this.logger.info(
      `[trigger] host ${userId} joined live channel ${this.voiceChannelId} ` +
        `(from ${oldState.channelId ?? "none"}); posting live announcement`,
    );
    return { action: "post", userId };
  }

  private skip(
    userId: string,
    reason: SkipReason,
    oldState: VoiceStateLike,
    newState: VoiceStateLike,
    nowMs: number,
    lastPosted?: number,
  ): Decision {
    const cooldownDetail =
      reason === "cooldown" && lastPosted !== undefined
        ? `; ${Math.round(nowMs - lastPosted)}ms since last post, cooldown is ${this.cooldownMs}ms`
        : "";
    this.logger.info(
      `[skip:${reason}] user ${userId} moved from ${oldState.channelId ?? "none"} ` +
        `to ${newState.channelId ?? "none"} in guild ${newState.guildId}${cooldownDetail}`,
    );
    return { action: "skip", userId, reason };
  }
}

export interface PostResult {
  ok: boolean;
  status: number;
}

export async function postLiveAnnouncement(
  webhookUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<PostResult> {
  const response = await fetchImpl(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      username: WEBHOOK_USERNAME,
      content: LIVE_MESSAGE,
      allowed_mentions: { parse: ["everyone"] },
    }),
  });

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Webhook post failed with status ${response.status}${text ? `: ${text}` : ""}`,
    );
  }

  return { ok: true, status: response.status };
}
