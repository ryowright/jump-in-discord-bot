import type { Db } from './client.js';

/** The people in a server whose messages must be ignored */
export async function listOptOuts(db: Db, serverId: string): Promise<Set<string>> {
  const optOuts = await db.optOut.findMany({ where: { serverId }, select: { userId: true } });
  return new Set(optOuts.map(({ userId }) => userId));
}
