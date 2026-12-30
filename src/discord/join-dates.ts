import { DiscordAPIError, RESTJSONErrorCodes, Routes, type APIGuildMember, type Guild } from 'discord.js';
import type { Logger } from 'pino';
import { startDeadline } from './deadline.js';

/** When someone joined, in milliseconds. Never treat "unknown" as a newcomer. */
export type JoinDate = number | 'left' | 'unknown';

/**
 * Looks up when people joined. Uses Discord's API directly because discord.js would keep the
 * members in memory. Fetching one member by ID doesn't need the Server Members intent.
 */
export async function findJoinDates(
  guild: Guild,
  userIds: readonly string[],
  timeoutMs: number,
  logger: Logger,
): Promise<Map<string, JoinDate>> {
  const deadline = startDeadline(timeoutMs);
  const errors: unknown[] = [];

  async function findJoinDate(userId: string): Promise<JoinDate> {
    try {
      const member = (await deadline.run((signal) =>
        guild.client.rest.get(Routes.guildMember(guild.id, userId), { signal }),
      )) as APIGuildMember | undefined;
      return member?.joined_at ? Date.parse(member.joined_at) : 'unknown';
    } catch (error) {
      if (isGone(error)) return 'left';
      errors.push(error);
      return 'unknown';
    }
  }

  const dates = await Promise.all(userIds.map(async (id) => [id, await findJoinDate(id)] as const));
  // One line for all of them, so an outage can't flood the logs.
  if (errors.length > 0) {
    logger.warn({ err: errors[0], serverId: guild.id, failed: errors.length }, 'Could not look up some join dates');
  }
  return new Map(dates);
}

function isGone(error: unknown) {
  return (
    error instanceof DiscordAPIError &&
    (error.code === RESTJSONErrorCodes.UnknownMember || error.code === RESTJSONErrorCodes.UnknownUser)
  );
}
