import { setTimeout as sleep } from 'node:timers/promises';
import { MessageType, Routes, SnowflakeUtil, type APIMessage, type TextChannel } from 'discord.js';
import type { Logger } from 'pino';
import type { ChannelActivity } from '../core/busiest-channels.js';

/** The most Discord returns at once */
const PAGE_SIZE = 100;

/**
 * Reads when people last wrote in each channel. Channels that fail or take too long are left out.
 * Uses Discord's API directly because discord.js would keep the authors in memory. Only the times
 * are kept, never the text or who wrote it.
 */
export async function readActivity(
  channels: readonly TextChannel[],
  timeoutMs: number,
  logger: Logger,
): Promise<ChannelActivity[]> {
  const finished: ChannelActivity[] = [];
  const reading = channels.map(async (channel) => {
    try {
      const messages = (await channel.client.rest.get(Routes.channelMessages(channel.id), {
        query: new URLSearchParams({ limit: String(PAGE_SIZE) }),
      })) as APIMessage[];
      const oldest = messages.at(-1);
      finished.push({
        channelId: channel.id,
        humanMessageTimes: messages.filter(isFromPerson).map(({ id }) => SnowflakeUtil.timestampFrom(id)),
        ...(oldest && messages.length >= PAGE_SIZE && { readBackTo: SnowflakeUtil.timestampFrom(oldest.id) }),
      });
    } catch (error) {
      logger.warn({ err: error, channelId: channel.id }, 'Could not check how busy a channel is');
    }
  });
  await Promise.race([Promise.all(reading), sleep(timeoutMs, undefined, { ref: false })]);
  return [...finished];
}

/** Join notices carry a person's name, and webhooks such as news feeds aren't marked as bots. */
export function isFromPerson({ author, type, webhook_id: webhookId }: APIMessage) {
  return !author.bot && !webhookId && (type === MessageType.Default || type === MessageType.Reply);
}
