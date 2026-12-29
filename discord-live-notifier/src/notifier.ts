export const LIVE_MESSAGE = [
  "@everyone",
  "🔴 NASFX IS LIVE",
  "🇺🇸 NEW YORK SESSION",
  "Live analysis & trade execution.",
  "⬇️ JOIN HERE",
  "https://discord.gg/K66fZxwfz",
].join("\n");

export const WEBHOOK_USERNAME = "ATLAS";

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
