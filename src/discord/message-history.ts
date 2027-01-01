import { DiscordAPIError, MessageType, Routes, SnowflakeUtil, type APIMessage, type Guild } from 'discord.js';
import type { Logger } from 'pino';
import { settings } from '../config/settings.js';
import type { ChatMessage, JoinDate } from '../core/chat-message.js';
import { findPeopleToLookUp } from '../core/unanswered.js';
import type { Db } from '../db/client.js';
import { listOptOuts } from '../db/opt-outs.js';
import { loadSetup } from '../db/setup.js';
import { canBeAudience, findAudience, findChannelProblem, type ChannelProblem } from './channel-access.js';
import { isFromPerson } from './channel-activity.js';
import { startDeadline, type Deadline } from './deadline.js';
import { findJoinDates } from './join-dates.js';
import { requireMessageContent } from './message-content.js';

/** The most Discord returns at once */
const PAGE_SIZE = 100;

export type HistoryProblem = ChannelProblem | 'member_role_unusable' | 'read_failed';

export interface ReadChannel {
  channelId: string;
  /** Oldest first */
  messages: ChatMessage[];
  /** Messages left out: bots, system messages and people who opted out */
  skipped: number;
  /** Set when reading ended early, so older messages may be missing */
  stoppedBy?: 'message_limit' | 'time_limit' | 'read_failed';
}

export interface UnreadChannel {
  channelId: string;
  problem: HistoryProblem;
}

export type ChannelHistory = ReadChannel | UnreadChannel;

export interface ServerHistory {
  channels: ChannelHistory[];
  /** For everyone in `channels` who wrote a message that may have gone unanswered */
  joinDates: Map<string, JoinDate>;
}

export type HistoryProgress = { step: 'reading'; messages: number } | { step: 'join_dates'; messages: number };

export interface HistoryOptions {
  lookbackMs?: number;
  /** Join dates that were already found, so they aren't looked up again */
  knownJoinDates?: ReadonlyMap<string, JoinDate>;
  onProgress?: (progress: HistoryProgress) => void;
}

/**
 * Reads recent messages from a server's watched channels. A channel that can't be read never stops
 * the others. The result holds message text, so keep it in memory only: never save or log it.
 */
export async function loadHistory(
  guild: Guild,
  db: Db,
  logger: Logger,
  options: HistoryOptions = {},
): Promise<ServerHistory> {
  const { lookbackMs = settings.historyLookbackMs, knownJoinDates = new Map<string, JoinDate>(), onProgress } = options;
  // Discord doesn't send the channels and roles of a server that is down.
  if (!guild.available) throw new Error('Discord says this server is down. Try again later');
  await requireMessageContent(guild.client.rest, settings.messageContentCheckTimeoutMs);
  const [{ audienceRoleId, watchedChannelIds }, optedOut] = await Promise.all([
    loadSetup(db, guild.id),
    listOptOuts(db, guild.id),
  ]);
  const findProblem = (channelId: string) => findHistoryProblem(guild, channelId, audienceRoleId);
  const since = Date.now() - lookbackMs;
  const deadline = startDeadline(settings.historyTimeoutMs);
  let messageCount = 0;
  const onPage = (added: number) => {
    messageCount += added;
    onProgress?.({ step: 'reading', messages: messageCount });
  };

  const histories = await Promise.all(
    watchedChannelIds.map(async (channelId): Promise<ChannelHistory> => {
      try {
        return await readChannel(guild, channelId, { since, optedOut, deadline, findProblem, onPage, logger });
      } catch (error) {
        logger.warn({ err: error, serverId: guild.id, channelId }, 'Could not read a channel');
        return { channelId, problem: 'read_failed' };
      }
    }),
  );
  onProgress?.({ step: 'join_dates', messages: listMessages(histories).length });
  const people = findPeopleToLookUp(listMessages(histories), { ...settings, now: Date.now() });
  const isKnown = (userId: string) => (knownJoinDates.get(userId) ?? 'unknown') !== 'unknown';
  const found = await findJoinDates(
    guild,
    people.filter((userId) => !isKnown(userId)),
    settings.joinDateTimeoutMs,
    logger,
  );

  // Reading takes a while, and a channel may have become private in the meantime.
  const channels = histories.map((history): ChannelHistory => {
    const problem = findProblem(history.channelId);
    return problem ? { channelId: history.channelId, problem } : history;
  });
  const kept = new Set(listMessages(channels).map(({ authorId }) => authorId));
  const joinDates = people
    .filter((userId) => kept.has(userId))
    .map((userId) => [userId, found.get(userId) ?? knownJoinDates.get(userId) ?? 'unknown'] as const);
  return { channels, joinDates: new Map(joinDates) };
}

/**
 * Reads one channel from newest to oldest, so a limit cuts off the oldest messages. Uses Discord's
 * API directly because discord.js would keep the messages in memory.
 */
async function readChannel(
  guild: Guild,
  channelId: string,
  options: {
    since: number;
    optedOut: ReadonlySet<string>;
    deadline: Deadline;
    findProblem: (channelId: string) => HistoryProblem | undefined;
    onPage: (added: number) => void;
    logger: Logger;
  },
): Promise<ChannelHistory> {
  const { since, optedOut, deadline, findProblem, onPage, logger } = options;
  const messages: ChatMessage[] = [];
  let read = 0;
  let before: string | undefined;
  const finish = (stoppedBy?: ReadChannel['stoppedBy']): ReadChannel => ({
    channelId,
    messages: messages.reverse(),
    skipped: read - messages.length,
    ...(stoppedBy && { stoppedBy }),
  });

  while (read < settings.historyMessagesPerChannel) {
    // Checked before every page, because permissions can change while reading.
    const problem = findProblem(channelId);
    if (problem) return { channelId, problem };

    const limit = Math.min(PAGE_SIZE, settings.historyMessagesPerChannel - read);
    const query = new URLSearchParams({ limit: String(limit), ...(before && { before }) });
    let page: APIMessage[] | undefined;
    try {
      page = (await deadline.run((signal) =>
        guild.client.rest.get(Routes.channelMessages(channelId), { query, signal }),
      )) as APIMessage[] | undefined;
    } catch (error) {
      // Discord refusing means the bot lost access, so drop the channel. Keep the rest after an outage.
      if (!before || error instanceof DiscordAPIError) throw error;
      logger.warn({ err: error, serverId: guild.id, channelId }, 'Could not finish reading a channel');
      return finish('read_failed');
    }
    if (!page) return finish('time_limit');

    const recent = page.filter(({ id }) => SnowflakeUtil.timestampFrom(id) >= since);
    read += recent.length;
    const kept = recent.filter((message) => isFromPerson(message) && !optedOut.has(message.author.id));
    messages.push(...kept.map((message) => toChatMessage(message, channelId)));
    onPage(kept.length);
    if (page.length < limit || recent.length < page.length) return finish();
    before = page.at(-1)?.id;
  }
  return finish('message_limit');
}

/** Says why a channel's messages must not be read or shown, or returns undefined if they can be. */
export function findHistoryProblem(
  guild: Guild,
  channelId: string,
  audienceRoleId: string | null,
): HistoryProblem | undefined {
  const audience = findAudience(guild, audienceRoleId);
  // A role that became an administrator would make every private channel look public.
  if (!audience || !canBeAudience(audience)) return 'member_role_unusable';
  return findChannelProblem(guild, channelId, audience);
}

/** Forwarded text is left out on purpose, because it may come from a private channel. */
function toChatMessage(message: APIMessage, channelId: string): ChatMessage {
  const replyToId = message.type === MessageType.Reply ? message.message_reference?.message_id : undefined;
  return {
    id: message.id,
    channelId,
    authorId: message.author.id,
    sentAt: SnowflakeUtil.timestampFrom(message.id),
    text: message.content,
    ...(replyToId && { replyToId }),
    ...(message.thread && { hasThread: true }),
    mentionedUserIds: message.mentions.map(({ id }) => id),
    reactionCount: (message.reactions ?? []).reduce((total, { count }) => total + count, 0),
  };
}

function listMessages(channels: ChannelHistory[]): ChatMessage[] {
  return channels.flatMap((channel) => ('messages' in channel ? channel.messages : []));
}
