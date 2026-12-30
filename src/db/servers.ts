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
