const HOUR_MS = 60 * 60 * 1000;

export interface ChannelActivity {
  channelId: string;
  /** Times of the messages people wrote, in milliseconds. Leaves out bots and system messages. */
  humanMessageTimes: number[];
  /** Set when the channel has more messages than were read. Nothing is known before this time. */
  readBackTo?: number;
}

/** Picks the channels where people write the most messages per hour, busiest first. */
export function pickBusiest(
  channels: readonly ChannelActivity[],
  options: { now: number; lookbackMs: number; limit: number },
): string[] {
  const { now, lookbackMs, limit } = options;

  function messagesPerHour({ humanMessageTimes, readBackTo = 0 }: ChannelActivity) {
    const start = Math.max(now - lookbackMs, readBackTo);
    const count = humanMessageTimes.filter((time) => time >= start).length;
    // Under an hour of history says little, so a short burst can't claim a huge rate.
    return count / Math.max((now - start) / HOUR_MS, 1);
  }

  return channels
    .map((channel) => ({ id: channel.channelId, rate: messagesPerHour(channel) }))
    .filter(({ rate }) => rate > 0)
    .sort((a, b) => b.rate - a.rate)
    .slice(0, limit)
    .map(({ id }) => id);
}
