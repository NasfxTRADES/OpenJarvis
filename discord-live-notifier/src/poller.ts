import {
  emptyState,
  type HostState,
  type NotifierState,
} from "./model.js";

export interface PollerLogger {
  info(message: string): void;
}

export type PollSkipReason =
  | "not-host"
  | "not-in-live-channel"
  | "already-in-live-channel"
  | "cooldown";

export type PollDecision =
  | { action: "post"; userId: string }
  | { action: "skip"; userId: string; reason: PollSkipReason };

export interface LivePollerOptions {
  voiceChannelId: string;
  hostUserIds: Iterable<string>;
  cooldownMs: number;
  logger?: PollerLogger;
  /** State from an earlier run, so the cooldown and last channel carry over. */
  state?: NotifierState;
}

/**
 * Turns a sequence of voice-channel polls for one host into post decisions.
 * Pure logic: the caller supplies the observed channel and the current time.
 */
export class LivePoller {
  private readonly voiceChannelId: string;
  private readonly hostUserIds: Set<string>;
  private readonly cooldownMs: number;
  private readonly logger: PollerLogger;
  private readonly lastChannelByUser = new Map<string, string | null>();
  private readonly lastPostedAt = new Map<string, number>();

  constructor(options: LivePollerOptions) {
    this.voiceChannelId = options.voiceChannelId;
    this.hostUserIds = new Set(options.hostUserIds);
    this.cooldownMs = options.cooldownMs;
    this.logger = options.logger ?? console;

    const state = options.state ?? emptyState();
    for (const [userId, host] of Object.entries(state.hosts)) {
      this.lastChannelByUser.set(userId, host.lastChannelId);
      if (host.lastPostedAt !== undefined) {
        this.lastPostedAt.set(userId, host.lastPostedAt);
      }
    }
  }

  exportState(): NotifierState {
    const hosts: Record<string, HostState> = {};
    for (const userId of this.hostUserIds) {
      const host: HostState = {
        lastChannelId: this.lastChannelByUser.get(userId) ?? null,
      };
      const lastPostedAt = this.lastPostedAt.get(userId);
      if (lastPostedAt !== undefined) {
        host.lastPostedAt = lastPostedAt;
      }
      hosts[userId] = host;
    }
    return { version: 1, hosts };
  }

  handlePoll(
    userId: string,
    channelId: string | null,
    nowMs: number = Date.now(),
  ): PollDecision {
    if (!this.hostUserIds.has(userId)) {
      this.logger.info(`[skip:not-host] user ${userId} is not a configured host`);
      return { action: "skip", userId, reason: "not-host" };
    }

    const previousChannel = this.lastChannelByUser.get(userId) ?? null;
    this.lastChannelByUser.set(userId, channelId);

    const isInLiveChannel = channelId === this.voiceChannelId;
    const wasInLiveChannel = previousChannel === this.voiceChannelId;

    if (!isInLiveChannel) {
      if (wasInLiveChannel) {
        this.logger.info(
          `[leave] host ${userId} left live channel ${this.voiceChannelId} (now ${channelId ?? "not in voice"})`,
        );
      } else if (channelId !== previousChannel) {
        this.logger.info(
          `[skip:not-in-live-channel] host ${userId} is in ${channelId ?? "no voice channel"}, not ${this.voiceChannelId}`,
        );
      }
      return { action: "skip", userId, reason: "not-in-live-channel" };
    }

    if (wasInLiveChannel) {
      return { action: "skip", userId, reason: "already-in-live-channel" };
    }

    const lastPosted = this.lastPostedAt.get(userId);
    if (lastPosted !== undefined && nowMs - lastPosted < this.cooldownMs) {
      this.logger.info(
        `[skip:cooldown] host ${userId} re-entered live channel ${this.voiceChannelId} ` +
          `${Math.round(nowMs - lastPosted)}ms after last post; cooldown is ${this.cooldownMs}ms`,
      );
      return { action: "skip", userId, reason: "cooldown" };
    }

    this.lastPostedAt.set(userId, nowMs);
    this.logger.info(
      `[trigger] host ${userId} entered live channel ${this.voiceChannelId}; posting live announcement`,
    );
    return { action: "post", userId };
  }

  /**
   * Clears the post record after a failed webhook post, so the next poll
   * sees the host in the live channel again and retries the post.
   */
  markPostFailed(userId: string): void {
    if (!this.hostUserIds.has(userId)) {
      return;
    }
    this.lastPostedAt.delete(userId);
    this.lastChannelByUser.set(userId, null);
    this.logger.info(
      `[webhook] cleared post state for host ${userId} so a later poll retries`,
    );
  }
}

export interface VoiceStateResponse {
  channel_id?: string | null;
}

/**
 * GET /guilds/{guild.id}/voice-states/{user.id}.
 * Returns the user's current voice channel ID, or null when the user is not
 * in voice (Discord answers 404 "Unknown Voice State").
 */
export async function fetchVoiceChannelId(
  guildId: string,
  userId: string,
  botToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const url = `https://discord.com/api/v10/guilds/${encodeURIComponent(guildId)}/voice-states/${encodeURIComponent(userId)}`;
  const response = await fetchImpl(url, {
    headers: { Authorization: `Bot ${botToken}` },
  });

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const text = await response.text().catch(() => "");
    throw new Error(
      `Voice state request failed with status ${response.status}${text ? `: ${text}` : ""}`,
    );
  }

  const data = (await response.json()) as VoiceStateResponse;
  return data.channel_id ?? null;
}
