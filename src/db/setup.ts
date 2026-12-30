import type { Db } from './client.js';

export interface Setup {
  /** Null means everyone in the server */
  audienceRoleId: string | null;
  watchedChannelIds: string[];
}

export async function loadSetup(db: Db, serverId: string): Promise<Setup> {
  const server = await db.server.findUnique({
    where: { id: serverId },
    select: { audienceRoleId: true, channels: { where: { watched: true }, select: { id: true } } },
  });
  return {
    audienceRoleId: server?.audienceRoleId ?? null,
    watchedChannelIds: server?.channels.map(({ id }) => id) ?? [],
  };
}

/**
 * Saves the role and the channels together, because the channels were checked against that role.
 * Fails if the server isn't saved, so it can't bring back a server that just removed the bot.
 */
export async function saveSetup(db: Db, serverId: string, setup: Setup): Promise<void> {
  const { audienceRoleId, watchedChannelIds: ids } = setup;
  await db.$transaction([
    db.server.update({ where: { id: serverId }, data: { audienceRoleId } }),
    // Never delete these rows: a channel's conversations would go with it.
    db.channel.updateMany({ where: { serverId, id: { notIn: ids } }, data: { watched: false } }),
    db.channel.createMany({
      data: ids.map((id) => ({ id, serverId, watched: true })),
      skipDuplicates: true,
    }),
    db.channel.updateMany({ where: { serverId, id: { in: ids } }, data: { watched: true } }),
  ]);
}
