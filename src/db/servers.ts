import type { Db } from './client.js';

/** Saves a server if it isn't saved yet. Returns whether it was new. */
export async function addServer(db: Db, serverId: string): Promise<boolean> {
  const { count } = await db.server.createMany({ data: [{ id: serverId }], skipDuplicates: true });
  return count > 0;
}

/** Deletes servers and, through the database's cascade rules, everything tied to them. */
export async function deleteServers(db: Db, serverIds: string[]): Promise<number> {
  const { count } = await db.server.deleteMany({ where: { id: { in: serverIds } } });
  return count;
}

export async function listServerIds(db: Db): Promise<string[]> {
  const servers = await db.server.findMany({ select: { id: true } });
  return servers.map(({ id }) => id);
}

/** Saves that the owner wants #trending. A paused server stays paused. */
export async function turnOn(db: Db, serverId: string): Promise<void> {
  const { count } = await db.server.updateMany({
    where: { id: serverId, status: 'setting_up' },
    data: { status: 'live' },
  });
  if (count === 0 && !(await isTurnedOn(db, serverId))) throw new Error('The server is not saved');
}

export async function isTurnedOn(db: Db, serverId: string): Promise<boolean> {
  const server = await db.server.findUnique({ where: { id: serverId }, select: { status: true } });
  return server !== null && server.status !== 'setting_up';
}
