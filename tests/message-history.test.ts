import {
  DiscordAPIError,
  Events,
  MessageReferenceType,
  MessageType,
  PermissionFlagsBits as P,
  SnowflakeUtil,
  type Client,
} from 'discord.js';
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { settings } from '../src/config/settings.js';
import { createDb } from '../src/db/client.js';
import { addServer as saveServer } from '../src/db/servers.js';
import { saveSetup } from '../src/db/setup.js';
import type { JoinDate } from '../src/core/chat-message.js';
import { createClient } from '../src/discord/client.js';
import { loadHistory, type ChannelHistory } from '../src/discord/message-history.js';
import { createLogger } from '../src/logger.js';
import { describeHistory } from '../src/scripts/history-report.js';
import {
  addServer,
  BOT_ROLE,
  channel,
  everyone,
  fakeNetwork,
  hiddenChannel,
  MEMBER_ROLE,
  role,
  SERVER,
  type Request,
} from './fake-discord.js';

const db = createDb(inject('databaseUrl'), createLogger('silent'));

beforeEach(async () => {
  await db.server.deleteMany();
  await saveServer(db, SERVER);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => db.$disconnect());

const GENERAL = '200000000000000001';
const GAMES = '200000000000000002';
const STAFF = '200000000000000003';
const ANA = '300000000000000001';
const BEN = '300000000000000002';
const DAY = 24 * 60;
const SECRET = 'secret message text';
const JOINED = '2026-01-02T03:04:05.000Z';

let lastId = 0n;
const message = (minutesAgo: number, extra: object = {}) => ({
  id: String(SnowflakeUtil.generate({ timestamp: Date.now() - minutesAgo * 60_000 }) + (++lastId % 1000n)),
  type: MessageType.Default as number,
  content: SECRET,
  author: { id: ANA, username: 'ana' },
  mentions: [] as object[],
  ...extra,
});
type Message = ReturnType<typeof message>;

/** One message a minute, newest first */
const chat = (count: number, extra: object = {}) => Array.from({ length: count }, (_, i) => message(i + 1, extra));

/** Answers the way Discord does: newest first, at most `limit`, older than `before` */
const history = (id: string, messages: Message[]) => ({
  [`/channels/${id}/messages`]: ({ query }: Request) => {
    const before = query?.get('before');
    return messages
      .filter((item) => !before || BigInt(item.id) < BigInt(before))
      .slice(0, Number(query?.get('limit') ?? 50));
  },
});

const discordError = (code: number, status: number) =>
  new DiscordAPIError({ code, message: 'Discord error' }, code, status, 'GET', `https://discord.com/${SECRET}`, {
    body: { content: SECRET },
  });
const member = (id: string, answer: () => unknown) => ({ [`/guilds/${SERVER}/members/${id}`]: answer });

async function start(
  options: {
    channels?: object[];
    watched?: string[];
    roles?: object[];
    audienceRoleId?: string;
    appFlags?: number;
    answers?: Record<string, (request: Request) => unknown>;
  } = {},
) {
  const { channels = [channel(GENERAL)], watched = [GENERAL], roles, audienceRoleId = null, answers } = options;
  await saveSetup(db, SERVER, { audienceRoleId, watchedChannelIds: watched });
  const lines: string[] = [];
  const logger = createLogger('trace', { write: (line) => void lines.push(line) });
  const client = createClient(db, logger);
  const guild = addServer(client, { channels, roles });
  const { requests } = fakeNetwork(client, {
    '/applications/@me': () => ({ flags: options.appFlags ?? 1 << 19 }),
    ...member(ANA, () => ({ joined_at: JOINED })),
    ...member(BEN, () => ({ joined_at: JOINED })),
    ...answers,
  });
  return {
    guild,
    logger,
    load: () => loadHistory(guild, db, logger),
    logs: () => lines.join(''),
    pagesOf: (id: string) => requests.filter(({ fullRoute }) => fullRoute === `/channels/${id}/messages`),
    requests,
  };
}

function messagesIn(channels: ChannelHistory[], id: string) {
  const found = channels.find(({ channelId }) => channelId === id);
  if (!found || !('messages' in found)) throw new Error(`${id} was not read`);
  return found.messages;
}

type Limit = 'historyMessagesPerChannel' | 'historyTimeoutMs' | 'joinDateTimeoutMs' | 'messageContentCheckTimeoutMs';
const setLimit = (name: Limit, value: number) =>
  vi.spyOn(settings, name, 'get').mockReturnValue(value as never);

describe('paging', () => {
  it('reads every page and returns the oldest message first', async () => {
    const messages = chat(250);
    const { load, pagesOf } = await start({ answers: history(GENERAL, messages) });
    const { channels } = await load();
    expect(messagesIn(channels, GENERAL).map(({ id }) => id)).toEqual(messages.map(({ id }) => id).reverse());
    expect(channels[0]).not.toHaveProperty('stoppedBy');
    expect(pagesOf(GENERAL).map(({ query }) => query?.get('before'))).toEqual([
      null,
      messages[99]?.id,
      messages[199]?.id,
    ]);
  });

  it('leaves out messages older than 7 days and stops there', async () => {
    const old = Array.from({ length: 300 }, (_, i) => message(7 * DAY + 1 + i));
    const { load, pagesOf } = await start({ answers: history(GENERAL, [message(1), message(7 * DAY - 1), ...old]) });
    const { channels } = await load();
    expect(channels).toMatchObject([{ messages: [{}, {}], skipped: 0 }]);
    expect(channels[0]).not.toHaveProperty('stoppedBy');
    expect(pagesOf(GENERAL)).toHaveLength(1);
  });

  it('reads further back when asked, and reports how far it is', async () => {
    const { guild, logger } = await start({ answers: history(GENERAL, [message(1), message(20 * DAY)]) });
    const onProgress = vi.fn();
    const { channels } = await loadHistory(guild, db, logger, { lookbackMs: 30 * DAY * 60_000, onProgress });
    expect(messagesIn(channels, GENERAL)).toHaveLength(2);
    expect(onProgress.mock.calls).toEqual([[{ step: 'reading', messages: 2 }], [{ step: 'join_dates', messages: 2 }]]);
  });

  it('keeps the newest messages when a channel has too many', async () => {
    setLimit('historyMessagesPerChannel', 150);
    const messages = chat(400);
    const { load, pagesOf } = await start({ answers: history(GENERAL, messages) });
    const { channels } = await load();
    expect(channels).toMatchObject([{ stoppedBy: 'message_limit' }]);
    expect(messagesIn(channels, GENERAL).map(({ id }) => id)).toEqual(
      messages.slice(0, 150).map(({ id }) => id).reverse(),
    );
    expect(pagesOf(GENERAL).map(({ query }) => query?.get('limit'))).toEqual(['100', '50']);
  });

  it('counts skipped messages toward the limit, so a bot can’t stall it', async () => {
    setLimit('historyMessagesPerChannel', 200);
    const { load, pagesOf } = await start({ answers: history(GENERAL, chat(500, { webhook_id: '8' })) });
    expect((await load()).channels).toMatchObject([{ messages: [], skipped: 200, stoppedBy: 'message_limit' }]);
    expect(pagesOf(GENERAL)).toHaveLength(2);
  });

  it('keeps what it has when time runs out, even if Discord never answers', async () => {
    setLimit('historyTimeoutMs', 100);
    const messages = chat(150);
    const pages = history(GENERAL, messages)[`/channels/${GENERAL}/messages`]!;
    const { load, pagesOf } = await start({
      channels: [channel(GENERAL), channel(GAMES)],
      watched: [GENERAL, GAMES],
      answers: {
        [`/channels/${GENERAL}/messages`]: (request) =>
          request.query?.has('before') ? new Promise(() => {}) : pages(request),
        ...history(GAMES, [message(1)]),
      },
    });
    const { channels } = await load();
    expect(messagesIn(channels, GENERAL)).toHaveLength(100);
    expect(channels.find(({ channelId }) => channelId === GENERAL)).toMatchObject({ stoppedBy: 'time_limit' });
    expect(messagesIn(channels, GAMES)).toHaveLength(1);
    // Tells discord.js to drop the request instead of leaving it queued.
    expect(pagesOf(GENERAL).at(-1)?.signal?.aborted).toBe(true);
  });

  describe('when a later page fails', () => {
    const failOnPage2 = (error: Error) => {
      const pages = history(GENERAL, chat(250))[`/channels/${GENERAL}/messages`]!;
      return {
        [`/channels/${GENERAL}/messages`]: (request: Request) =>
          request.query?.has('before') ? Promise.reject(error) : pages(request),
      };
    };

    it('keeps the earlier pages after an outage', async () => {
      const { load, logs } = await start({ answers: failOnPage2(new Error('Service Unavailable')) });
      const { channels } = await load();
      expect(messagesIn(channels, GENERAL)).toHaveLength(100);
      expect(channels).toMatchObject([{ stoppedBy: 'read_failed' }]);
      expect(logs()).toContain('Could not finish reading a channel');
    });

    it('drops the channel when Discord refuses', async () => {
      const { load } = await start({ answers: failOnPage2(discordError(50001, 403)) });
      expect((await load()).channels).toEqual([{ channelId: GENERAL, problem: 'read_failed' }]);
    });
  });
});

describe('converting messages', () => {
  it('keeps only what later steps need', async () => {
    const question = message(5);
    const answer = message(4, {
      type: MessageType.Reply,
      author: { id: BEN, username: 'ben' },
      message_reference: { type: MessageReferenceType.Default, message_id: question.id },
      mentions: [{ id: ANA, username: 'ana' }],
      reactions: [{ count: 2 }, { count: 1 }],
    });
    const { load } = await start({ answers: history(GENERAL, [answer, question]) });
    const basics = { channelId: GENERAL, text: SECRET };
    expect(messagesIn((await load()).channels, GENERAL)).toEqual([
      { ...basics, id: question.id, authorId: ANA, sentAt: SnowflakeUtil.timestampFrom(question.id), mentionedUserIds: [], reactionCount: 0 },
      { ...basics, id: answer.id, authorId: BEN, sentAt: SnowflakeUtil.timestampFrom(answer.id), replyToId: question.id, mentionedUserIds: [ANA], reactionCount: 3 },
    ]);
  });

  it('skips bots, webhooks, system messages and people who opted out', async () => {
    await db.optOut.create({ data: { serverId: SERVER, userId: BEN } });
    const kept = message(11);
    const { load, requests } = await start({
      answers: history(GENERAL, [
        message(1, { author: { id: '9', username: 'bot', bot: true } }),
        message(2, { webhook_id: '8' }),
        message(3, { type: MessageType.UserJoin }),
        message(4, { type: MessageType.ChannelPinnedMessage }),
        message(5, { author: { id: BEN, username: 'ben' } }),
        kept,
      ]),
    });
    const { channels, joinDates } = await load();
    expect(channels).toMatchObject([{ messages: [{ id: kept.id }], skipped: 5 }]);
    expect([...joinDates.keys()]).toEqual([ANA]);
    expect(requests.some(({ fullRoute }) => fullRoute.endsWith(BEN))).toBe(false);
  });

  it('never keeps forwarded text, which may come from a private channel', async () => {
    const forward = message(1, {
      content: '',
      message_reference: { type: MessageReferenceType.Forward, message_id: '1', channel_id: STAFF },
      message_snapshots: [{ message: { content: SECRET } }],
    });
    const { load } = await start({ answers: history(GENERAL, [forward]) });
    const [converted] = messagesIn((await load()).channels, GENERAL);
    expect(converted).toMatchObject({ id: forward.id, text: '' });
    expect(converted).not.toHaveProperty('replyToId');
    expect(JSON.stringify(converted)).not.toContain('secret');
  });
});

describe('channels it must not read', () => {
  it('reads the others when one fails', async () => {
    const { load, logs } = await start({
      channels: [channel(GENERAL), channel(GAMES)],
      watched: [GENERAL, GAMES],
      answers: {
        [`/channels/${GENERAL}/messages`]: () => Promise.reject(discordError(50001, 403)),
        ...history(GAMES, [message(1)]),
      },
    });
    const { channels } = await load();
    expect(channels).toContainEqual({ channelId: GENERAL, problem: 'read_failed' });
    expect(messagesIn(channels, GAMES)).toHaveLength(1);
    expect(logs()).toContain('Could not read a channel');
  });

  it('never asks for messages in a channel that became private, hidden, age-restricted or deleted', async () => {
    const ids = ['1', '2', '3', '4'].map((n) => `40000000000000000${n}`) as [string, string, string, string];
    const { load, requests } = await start({
      channels: [
        channel(ids[0], [{ id: everyone, deny: P.ViewChannel }, { id: BOT_ROLE, allow: P.ViewChannel }]),
        hiddenChannel(ids[1]),
        channel(ids[2], [], { nsfw: true }),
      ],
      watched: ids,
    });
    const { channels } = await load();
    const problems = new Map(channels.map((item) => [item.channelId, 'problem' in item && item.problem]));
    expect(ids.map((id) => problems.get(id))).toEqual(['private', 'hidden_from_bot', 'age_restricted', 'not_a_text_channel']);
    expect(requests.some(({ fullRoute }) => fullRoute.endsWith('/messages'))).toBe(false);
  });

  const hide = (guild: Awaited<ReturnType<typeof start>>['guild']) => {
    const hidden = channel(GENERAL, [{ id: everyone, deny: P.ViewChannel }, { id: BOT_ROLE, allow: P.ViewChannel }]);
    (guild.channels.cache.get(GENERAL) as unknown as { _patch(data: object): void })._patch(hidden);
  };

  it('drops everything when a channel becomes private between pages', async () => {
    const pages = history(GENERAL, chat(250))[`/channels/${GENERAL}/messages`]!;
    const { guild, load, pagesOf } = await start({
      answers: {
        [`/channels/${GENERAL}/messages`]: (request) => {
          hide(guild);
          return pages(request);
        },
      },
    });
    expect((await load()).channels).toEqual([{ channelId: GENERAL, problem: 'private' }]);
    expect(pagesOf(GENERAL)).toHaveLength(1);
  });

  it('drops everything when a channel becomes private while join dates are looked up', async () => {
    const { guild, load } = await start({
      answers: {
        ...history(GENERAL, [message(11)]),
        ...member(ANA, () => {
          hide(guild);
          return { joined_at: JOINED };
        }),
      },
    });
    expect(await load()).toEqual({ channels: [{ channelId: GENERAL, problem: 'private' }], joinDates: new Map() });
  });

  it.each([
    ['was deleted', []],
    ['became an administrator role', [role('500000000000000001', P.Administrator)]],
  ])('reads nothing when the member role %s', async (_, roles) => {
    const { load, requests } = await start({ roles, audienceRoleId: '500000000000000001' });
    expect((await load()).channels).toEqual([{ channelId: GENERAL, problem: 'member_role_unusable' }]);
    expect(requests.some(({ fullRoute }) => fullRoute.endsWith('/messages'))).toBe(false);
  });

  it('checks channels against the saved member role', async () => {
    const membersOnly = [
      { id: everyone, deny: P.ViewChannel },
      { id: MEMBER_ROLE, allow: P.ViewChannel | P.ReadMessageHistory },
      { id: BOT_ROLE, allow: P.ViewChannel },
    ];
    const { load } = await start({
      channels: [channel(GENERAL, membersOnly)],
      audienceRoleId: MEMBER_ROLE,
      answers: history(GENERAL, [message(1)]),
    });
    expect(messagesIn((await load()).channels, GENERAL)).toHaveLength(1);
  });
});

describe('join dates', () => {
  const twoPeople = [message(11), message(12, { author: { id: BEN, username: 'ben' } }), message(13)];

  it('looks each person up once, and knows who left', async () => {
    const { load, requests } = await start({
      answers: { ...history(GENERAL, twoPeople), ...member(BEN, () => Promise.reject(discordError(10007, 404))) },
    });
    expect((await load()).joinDates).toEqual(new Map<string, unknown>([[ANA, Date.parse(JOINED)], [BEN, 'left']]));
    expect(requests.filter(({ fullRoute }) => fullRoute.includes('/members/'))).toHaveLength(2);
  });

  const CAT = '300000000000000003';
  const by = (id: string) => ({ author: { id, username: id } });
  const lookups = (requests: Request[]) =>
    requests.flatMap(({ fullRoute }) => (fullRoute.includes('/members/') ? fullRoute.split('/').at(-1) : []));

  it('starts with those who wrote least, then the most recent, in case time runs out', async () => {
    const { load, requests } = await start({
      channels: [channel(GENERAL), channel(GAMES)],
      watched: [GENERAL, GAMES],
      answers: {
        ...history(GENERAL, [message(15), message(16, by(BEN)), message(20, by(CAT))]),
        ...history(GAMES, [message(11, by(BEN))]),
      },
    });
    await load();
    expect(lookups(requests)).toEqual([ANA, CAT, BEN]);
  });

  it('skips people who can’t have been missed', async () => {
    const answered = message(30, by(BEN));
    const { load, requests } = await start({
      answers: history(GENERAL, [
        message(1), // Too recent to be ignored
        message(15, { content: '😂 https://example.com', ...by(BEN) }), // Nothing to answer
        message(18, { thread: { id: '1' }, ...by(CAT) }), // May have been answered in the thread
        message(20, { type: MessageType.Reply, message_reference: { message_id: answered.id }, ...by(CAT), content: '' }),
        answered,
      ]),
    });
    expect((await load()).joinDates).toEqual(new Map());
    expect(lookups(requests)).toEqual([]);
  });

  it('doesn’t look up join dates that are already known', async () => {
    const { guild, logger, requests } = await start({ answers: history(GENERAL, twoPeople) });
    const knownJoinDates = new Map<string, JoinDate>([[ANA, 5], [BEN, 'unknown'], [CAT, 'left']]);
    const { joinDates } = await loadHistory(guild, db, logger, { knownJoinDates });
    expect(joinDates).toEqual(new Map([[ANA, 5], [BEN, Date.parse(JOINED)]]));
    expect(lookups(requests)).toEqual([BEN]);
  });

  it('says unknown when a lookup fails, has no date or takes too long', async () => {
    setLimit('joinDateTimeoutMs', 100);
    const { load, logs, requests } = await start({
      answers: {
        ...history(GENERAL, [...twoPeople, message(14, by(CAT))]),
        ...member(ANA, () => Promise.reject(discordError(0, 500))),
        ...member(BEN, () => ({ joined_at: null })),
        ...member(CAT, () => new Promise(() => {})),
      },
    });
    expect((await load()).joinDates).toEqual(new Map([[ANA, 'unknown'], [BEN, 'unknown'], [CAT, 'unknown']]));
    expect(logs()).toContain('"failed":1');
    expect(requests.find(({ fullRoute }) => fullRoute.endsWith(CAT))?.signal?.aborted).toBe(true);
  });
});

describe('message text', () => {
  it.each([1 << 18, 1 << 19])('is available when Discord reports flag %i', async (appFlags) => {
    const { load } = await start({ appFlags, answers: history(GENERAL, [message(1)]) });
    expect(messagesIn((await load()).channels, GENERAL)).toMatchObject([{ text: SECRET }]);
  });

  it('gives a clear error when it is turned off, instead of reading blanks', async () => {
    const { load, pagesOf } = await start({ appFlags: 0 });
    await expect(load()).rejects.toThrow('turn on Message Content Intent');
    expect(pagesOf(GENERAL)).toHaveLength(0);
  });

  it('gives up if Discord never says whether it is on', async () => {
    setLimit('messageContentCheckTimeoutMs', 50);
    const { load } = await start({ answers: { '/applications/@me': () => new Promise(() => {}) } });
    await expect(load()).rejects.toThrow('took too long');
  });

  it('reads nothing while the server is down', async () => {
    const { guild, load, requests } = await start();
    guild.available = false;
    await expect(load()).rejects.toThrow('server is down');
    expect(requests).toEqual([]);
  });

  it.each([
    [0, true],
    [1 << 19, false],
  ])('with app flags %i, warns when the bot starts: %s', async (bitfield, warns) => {
    const { guild, logs } = await start();
    const { client } = guild;
    const ready = { user: { tag: 'bot' }, guilds: client.guilds, application: { flags: { bitfield } } };
    client.emit(Events.ClientReady, ready as unknown as Client<true>);
    expect(logs()).toContain('Bot is online');
    expect(logs().includes('turn on Message Content Intent')).toBe(warns);
  });

  it('never reaches the logs, the report or the database', async () => {
    const cutOff = () => JSON.parse(`{"content": ${SECRET}`) as unknown;
    expect(cutOff).toThrow('secret'); // JSON errors quote what they couldn't read.
    const { load, logs } = await start({
      channels: [channel(GENERAL), channel(GAMES), channel(STAFF)],
      watched: [GENERAL, GAMES, STAFF],
      answers: {
        ...history(GENERAL, [message(11), message(12, { author: { id: BEN, username: 'ben' } })]),
        [`/channels/${GAMES}/messages`]: () => Promise.reject(discordError(50001, 403)),
        [`/channels/${STAFF}/messages`]: cutOff,
        ...member(BEN, cutOff),
      },
    });
    const loaded = await load();
    expect(messagesIn(loaded.channels, GENERAL)).toMatchObject([{ text: SECRET }, { text: SECRET }]);

    const report = describeHistory(loaded, { days: 7, channelName: (id) => id });
    expect(report).toContain(`#${GENERAL}: 2 messages, 0 skipped, all of the last 7 days`);
    expect(report).toContain(`#${GAMES}: not read (read failed)`);
    expect(report).toContain('may be unanswered: 1 found, 0 left the server, 1 unknown');
    expect(logs()).toContain('Could not read a channel');
    expect(logs()).toContain('Could not look up some join dates');

    const tables = await db.$queryRaw<{ name: string }[]>`
      SELECT table_name::text AS name FROM information_schema.tables WHERE table_schema = 'public'`;
    let saved = '';
    for (const { name } of tables) {
      saved += JSON.stringify(await db.$queryRawUnsafe(`SELECT to_jsonb(t)::text AS row FROM "${name}" t`));
    }
    expect(saved).toContain(GENERAL);
    for (const output of [report, logs(), saved]) expect(output).not.toContain('secret');
  });
});
