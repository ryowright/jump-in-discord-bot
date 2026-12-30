import { Events, type Client, type Guild } from 'discord.js';
import type { Logger } from 'pino';
import type { Db } from '../db/client.js';
import { addServer, deleteServers, listServerIds } from '../db/servers.js';

/**
 * Keeps the saved servers in step with the servers the bot is in. Every event triggers the same
 * comparison, so anything missed while offline, starting up or without a database gets caught.
 */
export function registerServerEvents(client: Client, db: Db, logger: Logger, retryMs = 60_000): void {
  // Servers whose data must go, even if they add the bot back before we get to it.
  const removed = new Set<string>();
  let ready = false;
  let waiting = false;
  let queue = Promise.resolve();
  let retry: NodeJS.Timeout | undefined;

  async function sync() {
    const saved = await listServerIds(db);
    // The cache holds every server the bot is in, including ones that are down.
    const leaving = saved.filter((id) => removed.has(id) || !client.guilds.cache.has(id));
    const handled = [...removed];
    if (leaving.length > 0) await deleteServers(db, leaving);
    for (const id of handled) removed.delete(id);
    for (const serverId of leaving) logger.info({ serverId }, 'Server removed and its data deleted');

    const kept = new Set(saved.filter((id) => !leaving.includes(id)));
    for (const serverId of [...client.guilds.cache.keys()].filter((id) => !kept.has(id))) {
      if (await addServer(db, serverId)) logger.info({ serverId }, 'Server added');
    }
  }

  // Runs one comparison at a time. Events that arrive while one is waiting share it.
  function requestSync() {
    // Until the bot is ready, the cache may be missing servers, which would delete their data.
    if (!ready || waiting) return;
    waiting = true;
    queue = queue.then(async () => {
      waiting = false;
      clearTimeout(retry);
      try {
        await sync();
      } catch (error) {
        logger.error({ err: error, retryMs }, 'Could not update the saved servers. Will retry');
        retry = setTimeout(requestSync, retryMs).unref();
      }
    });
  }

  client.once(Events.ClientReady, () => {
    ready = true;
    requestSync();
  });
  client.on(Events.GuildCreate, requestSync);
  // Sent instead of GuildCreate for servers the bot joined while it was reconnecting.
  client.on(Events.GuildAvailable, requestSync);
  // Not sent for outages. Those are GuildUnavailable, and must never delete anything.
  client.on(Events.GuildDelete, ({ id }: Guild) => {
    removed.add(id);
    requestSync();
  });
}
