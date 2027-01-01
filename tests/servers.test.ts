import { Events, type Client, type Guild } from 'discord.js';
import { afterAll, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { createDb } from '../src/db/client.js';
import { addServer, deleteServers, listServerIds } from '../src/db/servers.js';
import { createClient } from '../src/discord/client.js';
import { registerServerEvents } from '../src/discord/server-events.js';
import { createLogger } from '../src/logger.js';

const logger = createLogger('silent');
const db = createDb(inject('databaseUrl'), logger);

beforeEach(async () => {
  await db.server.deleteMany();
});
afterAll(() => db.$disconnect());

/** Saves a server with one row in every table. Add new tables here. */
async function fillEveryTable(serverId: string) {
  const now = new Date();
  await addServer(db, serverId);
  await db.channel.create({ data: { id: `channel-${serverId}`, serverId, watched: true } });
  const conversation = await db.conversation.create({
    data: {
      serverId,
      channelId: `channel-${serverId}`,
      summary: 'A made-up topic',
      firstActivityAt: now,
      lastActivityAt: now,
      participants: { create: { userId: 'user', firstMessageAt: now } },
      clicks: {
        create: {
          userId: 'user',
          source: 'preview',
          replies: { create: { messageId: 'message', repliedAt: now } },
        },
      },
    },
  });
  await db.preview.create({
    data: {
      serverId,
      userId: 'user',
      daysBack: 7,
      items: {
        create: {
          conversationId: conversation.id,
          position: 0,
          kind: 'conversation',
          linkMessageId: 'message',
          linkType: 'none',
        },
      },
    },
  });
  await db.trendingPost.create({
    data: { serverId, messageId: `post-${serverId}`, conversationIds: [conversation.id] },
  });
  await db.newcomerAlert.create({ data: { serverId, userId: 'user', messageId: 'message' } });
  await db.optOut.create({ data: { serverId, userId: 'user' } });
  await db.aiCall.create({
    data: { serverId, purpose: 'test', tokensIn: 1, tokensOut: 1, costUsd: '0.000001' },
  });
  await db.weeklyTotal.create({ data: { serverId, week: now } });
  await db.testResult.create({
    data: { serverId, week: now, testGroup: 'shown', newPeople2h: 0, newPeople24h: 0 },
  });
}

/** Counts the rows in every table the database has, so a new table can't be forgotten. */
async function countRows(): Promise<Record<string, number>> {
  const tables = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name::text AS name FROM information_schema.tables
    WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations'`;
  const counts: Record<string, number> = {};
  for (const { name } of tables) {
    const rows = await db.$queryRawUnsafe<{ count: number }[]>(`SELECT count(*)::int AS count FROM "${name}"`);
    counts[name] = rows[0]?.count ?? 0;
  }
  return counts;
}

describe('saved servers', () => {
  it('saves a server once', async () => {
    expect(await addServer(db, '1')).toBe(true);
    expect(await addServer(db, '1')).toBe(false);
    expect(await db.server.findMany()).toMatchObject([
      { id: '1', status: 'setting_up', alertsOn: true, trendingChannelId: null },
    ]);
  });

  it('deletes everything tied to a server and nothing else', async () => {
    await fillEveryTable('leaving');
    await fillEveryTable('staying');
    const before = await countRows();
    const everyTable = (count: number) => Object.fromEntries(Object.keys(before).map((name) => [name, count]));
    expect(Object.keys(before)).toContain('Server');
    expect(before, 'Fill the new table in fillEveryTable').toEqual(everyTable(2));

    await deleteServers(db, ['leaving']);

    expect(await countRows()).toEqual(everyTable(1));
    expect(await listServerIds(db)).toEqual(['staying']);
  });
});

describe('server events', () => {
  const guild = (id: string) => ({ id }) as Guild;

  /** Changes the cache before each event, the way discord.js does. */
  function startClient(...serverIds: string[]) {
    const client = createClient(db, logger);
    registerServerEvents(client, db, logger, 50);
    for (const id of serverIds) client.guilds.cache.set(id, guild(id));
    return {
      client,
      ready: () =>
        client.emit(Events.ClientReady, {
          user: { tag: 'bot' },
          guilds: client.guilds,
          application: { flags: { bitfield: 0 } },
        } as Client<true>),
      join: (id: string) => {
        client.guilds.cache.set(id, guild(id));
        client.emit(Events.GuildCreate, guild(id));
      },
      leave: (id: string) => {
        client.guilds.cache.delete(id);
        client.emit(Events.GuildDelete, guild(id));
      },
    };
  }
  const expectServers = (ids: string[]) =>
    vi.waitFor(async () => expect((await listServerIds(db)).sort()).toEqual(ids));

  it('saves a server when the bot is added and deletes it when removed', async () => {
    const { ready, join, leave } = startClient();
    ready();
    join('1');
    await expectServers(['1']);
    leave('1');
    await expectServers([]);
  });

  it('saves servers the bot is already in when it connects', async () => {
    startClient('1').ready();
    await expectServers(['1']);
  });

  it('saves servers that added the bot while it was reconnecting', async () => {
    const { client, ready } = startClient();
    ready();
    client.guilds.cache.set('1', guild('1'));
    client.emit(Events.GuildAvailable, guild('1'));
    await expectServers(['1']);
  });

  it('deletes servers that removed the bot while it was offline', async () => {
    await fillEveryTable('left');
    await fillEveryTable('still-in');
    startClient('still-in').ready();
    await expectServers(['still-in']);
    expect(await db.channel.count()).toBe(1);
  });

  it('deletes nothing before it knows every server it is in', async () => {
    await fillEveryTable('not-loaded-yet');
    const { client } = startClient('1');
    const list = vi.spyOn(db.server, 'findMany');
    client.emit(Events.GuildAvailable, guild('1'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(list).not.toHaveBeenCalled();
    list.mockRestore();
  });

  it('deletes nothing during an outage', async () => {
    await fillEveryTable('1');
    const { client, ready, join } = startClient('1');
    ready();
    client.emit(Events.GuildUnavailable, guild('1'));
    join('2');
    await expectServers(['1', '2']);
    expect(await db.channel.count()).toBe(1);
  });

  it('deletes the old data when a server removes the bot and adds it straight back', async () => {
    await fillEveryTable('1');
    const { ready, join, leave } = startClient('1');
    ready();
    leave('1');
    join('1');
    await vi.waitFor(async () => expect(await db.channel.count()).toBe(0));
    await expectServers(['1']);
  });

  it('handles a removal that arrives while the server is being saved', async () => {
    const { ready, join, leave } = startClient();
    ready();
    const create = db.server.createMany.bind(db.server);
    let saving = () => {};
    const started = new Promise<void>((resolve) => (saving = resolve));
    const slow = vi.spyOn(db.server, 'createMany').mockImplementationOnce(((args: never) => {
      saving();
      return new Promise((resolve) => setTimeout(resolve, 100)).then(() => create(args));
    }) as never);
    join('1');
    await started;
    leave('1');
    await vi.waitFor(async () => {
      expect(await slow.mock.results[0]?.value).toEqual({ count: 1 });
      expect(await listServerIds(db)).toEqual([]);
    });
    slow.mockRestore();
  });

  it('retries after the database fails', async () => {
    await fillEveryTable('1');
    const { ready, leave } = startClient('1');
    ready();
    const failure = vi.spyOn(db.server, 'deleteMany').mockRejectedValueOnce(new Error('down'));
    leave('1');
    await expectServers([]);
    expect(failure).toHaveBeenCalledTimes(2);
    failure.mockRestore();
  });
});
