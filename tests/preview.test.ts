import { DiscordAPIError, MessageFlags, MessageType, PermissionFlagsBits as P, SnowflakeUtil } from 'discord.js';
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { AiCallError, type AiClient } from '../src/ai/claude.js';
import { settings } from '../src/config/settings.js';
import { createDb } from '../src/db/client.js';
import { keepPreviewAlive, startPreview, type SavedPreviewItem } from '../src/db/previews.js';
import { addServer as saveServer, isTurnedOn } from '../src/db/servers.js';
import { saveSetup } from '../src/db/setup.js';
import { createClient } from '../src/discord/client.js';
import { linkScreen, nothingScreen, readyScreen } from '../src/discord/preview-messages.js';
import { createPreviewRuns } from '../src/discord/preview-runs.js';
import { createLogger } from '../src/logger.js';
import {
  addServer,
  BOT_ROLE,
  channel,
  everyone,
  fakeNetwork,
  interact,
  OWNER,
  role,
  SERVER,
  type Reply,
  type Request,
} from './fake-discord.js';

const db = createDb(inject('databaseUrl'), createLogger('silent'));

beforeEach(async () => {
  await db.server.deleteMany();
  await saveServer(db, SERVER);
  setLimit('previewProgressMs', 10);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => db.$disconnect());

const GENERAL = '200000000000000001';
const GAMES = '200000000000000002';
const MIA = '300000000000000001';
const BEN = '300000000000000002';
const ANA = '300000000000000003';
const OTHER_ADMIN = '300000000000000009';
const SECRET = 'secret';
const HOUR = 60;
const DAY = 24 * HOUR;

type Setting = keyof typeof settings;
function setLimit(name: Setting, value: number) {
  vi.spyOn(settings, name, 'get').mockReturnValue(value);
}

let lastId = 0n;
const message = (minutesAgo: number, userId: string, text: string, extra: object = {}) => ({
  id: String(SnowflakeUtil.generate({ timestamp: Date.now() - minutesAgo * 60_000 }) + (++lastId % 1000n)),
  type: MessageType.Default as number,
  content: `${SECRET} ${text}`,
  author: { id: userId, username: `name-of-${userId}` },
  mentions: [] as object[],
  ...extra,
});
type Message = ReturnType<typeof message>;

/** A newcomer's hello, a question and a conversation, all in the last few days */
const activeWeek = () => {
  const talk = Array.from({ length: 6 }, (_, i) => message(2 * DAY - i, i % 2 ? BEN : ANA, `our garden plans part ${i}`));
  return {
    hello: message(HOUR, MIA, 'hello everyone I am new'),
    question: message(DAY, BEN, 'does anyone know a good shovel?'),
    talk,
  };
};
const newestFirst = (messages: Message[]) => messages.toSorted((a, b) => (BigInt(b.id) > BigInt(a.id) ? 1 : -1));

const notFound = () =>
  new DiscordAPIError({ code: 10008, message: 'Unknown Message' }, 10008, 404, 'GET', 'https://discord.com', {});

interface Asked {
  find_conversations: boolean;
  messages: { id: string; text: string }[];
  check_ids: string[];
}
/** Says that every message is one safe conversation, and that nobody answered */
const agree = (asked: Asked, changes: object = {}) => ({
  conversations: asked.find_conversations
    ? [
        {
          existing_id: null,
          message_ids: asked.messages.map(({ id }) => id),
          summary: 'Plans for the garden',
          opening: { message_id: asked.messages[0]?.id, type: 'opinion' },
          safe_to_show: true,
          ...changes,
        },
      ]
    : [],
  answered_checks: asked.check_ids.map((message_id) => ({
    message_id,
    summary: 'A made-up question',
    answered: false,
    wants_response: true,
    safe_to_show: true,
    ...changes,
  })),
});

async function start(
  options: {
    messages?: Message[];
    watched?: string[];
    channels?: object[];
    /** Null for no key */
    ai?: ((asked: Asked) => object) | null;
    answers?: Record<string, (request: Request) => unknown>;
    status?: 'live' | 'paused';
  } = {},
) {
  const { messages = [], watched = [GENERAL], channels = [channel(GENERAL), channel(GAMES)], ai = agree } = options;
  await saveSetup(db, SERVER, { audienceRoleId: null, watchedChannelIds: watched });
  const lines: string[] = [];
  const logger = createLogger('trace', { write: (line) => void lines.push(line) });
  const asked: Asked[] = [];
  const aiClient: AiClient = {
    estimateMost: () => ({ tokensIn: 1, tokensOut: 1, costUsd: 0.01 }),
    async ask({ content }) {
      const request = JSON.parse(content) as Asked;
      asked.push(request);
      return {
        outcome: 'finished',
        text: JSON.stringify(await Promise.resolve((ai ?? agree)(request))),
        usage: { tokensIn: 1, tokensOut: 1, costUsd: 0.001 },
      };
    },
  };
  const previews = createPreviewRuns(db, logger, ai ? aiClient : undefined);
  const client = createClient(db, logger, previews);
  const guild = addServer(client, { channels });
  const all = newestFirst(messages);
  const network = fakeNetwork(client, {
    '/applications/@me': () => ({ flags: 1 << 19 }),
    [`/channels/${GENERAL}/messages`]: ({ query }) => {
      const before = query?.get('before');
      return all.filter(({ id }) => !before || BigInt(id) < BigInt(before)).slice(0, Number(query?.get('limit')));
    },
    ...Object.fromEntries(
      all.map((item) => [`/channels/${GENERAL}/messages/${item.id}`, options.answers?.[item.id] ?? (() => item)]),
    ),
    [`/members/${MIA}`]: () => ({ joined_at: new Date(Date.now() - 2 * HOUR * 60_000).toISOString() }),
    [`/members/${BEN}`]: () => ({ joined_at: '2020-01-01T00:00:00.000Z' }),
    [`/members/${ANA}`]: () => ({ joined_at: '2020-01-01T00:00:00.000Z' }),
    ...options.answers,
  });
  /** Does something and waits until the message shows the text */
  async function until(text: string, ...args: [Parameters<typeof interact>[1], Parameters<typeof interact>[2]?]) {
    const before = network.replies().length;
    interact(client, ...args);
    return shows(text, before);
  }
  const shows = (text: string, from = 0) =>
    vi.waitFor(
      () => {
        const sent = network.replies().slice(from);
        const found = sent.find(({ message: { content } }) => content?.includes(text));
        if (!found) throw new Error(`Never showed "${text}", only: ${sent.map(({ message: m }) => m.content).join('\n---\n')}`);
        return found.message;
      },
      { timeout: 3_000 },
    );
  const texts = () => network.replies().flatMap(({ message: { content } }) => content ?? []);
  return { client, guild, previews, asked, until, shows, texts, logs: () => lines.join(''), ...network };
}

const buttons = (reply: Reply) =>
  (reply.components ?? []).flatMap((row) => row.components as unknown as { custom_id?: string; label: string; disabled?: boolean; url?: string }[]);
const labels = (reply: Reply) => buttons(reply).map(({ label }) => label);
const press = (reply: Reply, label: string) => {
  const found = buttons(reply).find((item) => item.label === label);
  if (!found?.custom_id) throw new Error(`No button "${label}" in ${labels(reply).join(', ')}`);
  return { button: found.custom_id.replace('setup:', '') };
};
const latest = () =>
  db.preview.findFirstOrThrow({
    orderBy: { startedAt: 'desc' },
    include: { items: { orderBy: { position: 'asc' }, include: { conversation: { include: { clicks: true } } } } },
  });
const READY = 'Here’s what you may have missed';
const everyMessage = ({ hello, question, talk }: ReturnType<typeof activeWeek>) => [hello, question, ...talk];

describe('making a preview', () => {
  it('goes from the channel screen to a private preview, newcomers first', async () => {
    const week = activeWeek();
    const { until, texts, replies, logs } = await start({ messages: everyMessage(week) });
    const channels = await until('Watching', { command: 'setup' });
    const preview = await until(READY, press(channels, 'See what I missed'));

    expect(texts().some((text) => text.includes('Looking for what you missed'))).toBe(true);
    expect(preview.content).toContain('I read 8 messages in 1 channel, going back up to 7 days. Only you can see this.');
    expect(preview.content).toMatch(/\*\*1\\\. A newcomer.*<t:[\s\S]*\*\*2\\\. A question.*<t:[\s\S]*\*\*3\\\. A conversation/);
    expect(labels(preview)).toEqual(['1. Say hi', '2. Help answer', '3. Weigh in', 'Turn it on', 'Change channels']);
    // The first answer decides who sees the message. After that, only that message is edited.
    expect(replies().filter(({ type }) => type === 5).every(({ message }) => message.flags === MessageFlags.Ephemeral)).toBe(true);

    expect(await latest()).toMatchObject({
      userId: OWNER,
      status: 'ready',
      problem: null,
      messagesRead: 8,
      items: [
        { kind: 'newcomer', linkMessageId: week.hello.id, conversation: { messageIds: [week.hello.id] } },
        { kind: 'question', linkMessageId: week.question.id },
        { kind: 'conversation', linkMessageId: week.talk[0]?.id, linkType: 'opinion' },
      ],
    });
    expect(logs()).toContain('Preview finished');
    expect(logs() + JSON.stringify(await latest())).not.toContain(SECRET);
    expect(logs()).not.toContain('garden');
    expect(texts().join()).not.toContain('name-of');
  });

  it('comes back with /setup after a restart, without calling the AI again', async () => {
    const messages = everyMessage(activeWeek());
    const first = await start({ messages });
    await first.until(READY, { button: 'preview' });
    const restarted = await start({ messages });
    const preview = await restarted.until(READY, { command: 'setup' });
    expect(labels(preview)).toContain('1. Say hi');
    await restarted.until(READY, { button: 'preview' });
    // Only an old message can still have this button.
    await restarted.until(READY, { button: 'preview:again' });
    expect(restarted.asked).toEqual([]);
    expect(await db.preview.count()).toBe(1);
  });

  it('makes one preview for a double click, and /setup shows its progress', async () => {
    let finish = () => {};
    const waiting = new Promise<void>((resolve) => (finish = resolve));
    const { until, client, shows, replies, asked } = await start({
      messages: everyMessage(activeWeek()),
      ai: async (request) => waiting.then(() => agree(request)),
    });
    interact(client, { button: 'preview' });
    interact(client, { button: 'preview' });
    await shows('(0 of');
    const progress = await until('Looking for what you missed', { command: 'setup' });
    expect(buttons(progress)).toEqual([]);
    const before = asked.length;
    finish();
    await shows(READY);
    await vi.waitFor(() => expect(replies().filter(({ message }) => message.content?.includes(READY))).toHaveLength(3));
    expect(asked).toHaveLength(before);
    expect(await db.preview.count()).toBe(1);
  });

  it('is made again when the member role changes', async () => {
    const { until, client } = await start({ messages: everyMessage(activeWeek()) });
    await until(READY, { button: 'preview' });
    addServer(client, { channels: [channel(GENERAL)], roles: [role('6', P.ViewChannel | P.ReadMessageHistory)] });
    await saveSetup(db, SERVER, { audienceRoleId: '6', watchedChannelIds: [GENERAL] });
    await until('Looking for what you missed', { button: 'preview' });
    await vi.waitFor(async () => expect(await db.preview.count({ where: { status: 'ready' } })).toBe(2));
  });

  it('is offered again after a day or when the channels change', async () => {
    const messages = everyMessage(activeWeek());
    const { until, asked } = await start({ messages });
    await until(READY, { button: 'preview' });
    expect(labels(await until(READY, { command: 'setup' }))).not.toContain('Look again');

    await db.preview.updateMany({ data: { finishedAt: new Date(Date.now() - DAY * 60_000) } });
    expect(labels(await until(READY, { command: 'setup' }))).toContain('Look again');
    await db.preview.updateMany({ data: { finishedAt: new Date() } });
    await saveSetup(db, SERVER, { audienceRoleId: null, watchedChannelIds: [GENERAL, GAMES] });
    const old = await until(READY, { command: 'setup' });
    const calls = asked.length;
    await until('in 2 channels', press(old, 'Look again'));
    await vi.waitFor(async () => expect(await db.preview.count({ where: { status: 'ready' } })).toBe(2));
    expect(asked.length).toBeGreaterThan(calls);
  });
});

describe('when there is little to show', () => {
  it('looks back 30 days, and never pays for the same message twice', async () => {
    const recent = message(DAY, BEN, 'does anyone know a good shovel?');
    const old = message(20 * DAY, ANA, 'what should I plant in spring?');
    const { until, texts, asked } = await start({
      messages: [recent, old],
      // The first look only has the recent question, which was answered.
      ai: (request) => agree(request, { answered: !request.messages.some(({ text }) => text.includes('spring')) }),
    });
    const preview = await until(READY, { button: 'preview' });
    expect(preview.content).toContain('going back up to 30 days');
    expect(texts().some((text) => text.includes('looking back 30'))).toBe(true);
    expect(asked.map(({ check_ids }) => check_ids.length)).toEqual([1, 1]);
    expect((await latest()).items).toMatchObject([{ linkMessageId: old.id }]);
  });

  it('shows a missed newcomer even when the AI never writes a usable summary', async () => {
    const { hello } = activeWeek();
    const { until, asked } = await start({
      messages: [hello],
      ai: (request) => agree(request, { summary: 'User 1 says hello' }),
    });
    const preview = await until(READY, { button: 'preview' });
    expect(preview.content).toMatch(/1\\\. A newcomer.*\nOpen it to see what they wrote\./);
    expect(preview.content).not.toContain('User 1');
    expect(asked).toHaveLength(2);
    const reply = await until('**A newcomer who may not have had a reply**', press(preview, '1. Say hi'));
    expect(buttons(reply)[0]?.url).toContain(hello.id);
  });

  it('says so when 30 days give nothing either', async () => {
    const { until, asked } = await start({ messages: [message(DAY, BEN, 'nice')] });
    const reply = await until('Nothing stood out this time', { button: 'preview' });
    expect(reply.content).toContain('going back up to 30 days');
    expect(labels(reply)).toEqual(['Change channels']);
    expect(asked).toEqual([]);
    expect(await latest()).toMatchObject({ status: 'nothing_found', problem: null, daysBack: 30 });
  });

  it('doesn’t look further back when the newest messages already fill the limit', async () => {
    setLimit('historyMessagesPerChannel', 2);
    const { until, texts } = await start({ messages: [1, 2, 3].map((days) => message(days * DAY, BEN, 'nice')) });
    const reply = await until('Nothing stood out this time', { button: 'preview' });
    expect(reply.content).toContain('going back up to 7 days');
    expect(texts().join()).not.toContain('looking back 30');
  });

  it('names channels it could not read', async () => {
    const { until } = await start({
      messages: everyMessage(activeWeek()),
      watched: [GENERAL, GAMES],
      answers: { [`/channels/${GAMES}/messages`]: () => Promise.reject(new Error('down')) },
    });
    const reply = await until(READY, { button: 'preview' });
    expect(reply.content).toContain('in 1 channel,');
    expect(reply.content).toContain(`I couldn’t read <#${GAMES}>`);
    expect(labels(reply)).toContain('Look again');
  });
});

describe('when Discord doesn’t give everything', () => {
  it.each([
    ['a channel stops halfway', { [`/channels/${GENERAL}/messages`]: ({ query }: Request) => (query?.has('before') ? Promise.reject(new Error('down')) : Array.from({ length: 100 }, (_, i) => message(i + 1, BEN, 'nice'))) }, 'everything from Discord'],
    ['a channel takes too long', { [`/channels/${GENERAL}/messages`]: () => new Promise(() => {}) }, 'took too long'],
    ['join dates take too long', { [`/members/${MIA}`]: () => new Promise(() => {}) }, 'took too long'],
  ])('never says "nothing" when %s', async (_, answers, reason) => {
    setLimit('historyTimeoutMs', 200);
    setLimit('joinDateTimeoutMs', 200);
    const { until, texts } = await start({ messages: [activeWeek().hello], answers });
    expect(labels(await until(reason, { button: 'preview' }))).toContain('Try again');
    expect(texts().join()).not.toContain('Nothing stood out');
  });
});

describe('what the AI found unsafe', () => {
  // The conversation started just before the last 7 days, so only the second look sees all of it.
  const early = message(7 * DAY + 3, ANA, 'so about the garden plans we made');
  const question = message(7 * DAY - 3, BEN, 'does anyone know a good shovel?');
  const isSecondLook = ({ messages }: Asked) => messages.some(({ text }) => text.includes('so about'));

  it('stays unsafe when looking further back', async () => {
    const { until, asked } = await start({
      messages: [early, question],
      ai: (request) => agree(request, { safe_to_show: isSecondLook(request) }),
    });
    await until('Nothing stood out this time', { button: 'preview' });
    expect(asked.some(isSecondLook)).toBe(true);
  });

  it('also covers a question inside an unsafe conversation', async () => {
    setLimit('aiChecksPerList', 1);
    const talk = [
      message(DAY + 1, ANA, 'does anyone know a good shovel?'),
      message(DAY, BEN, 'does anyone know a good rake then?'),
    ];
    const { until, asked } = await start({
      messages: talk,
      ai: (request) => agree(request, request.find_conversations ? { safe_to_show: false } : { answered: asked.length < 3 }),
    });
    await until('Nothing stood out this time', { button: 'preview' });
    // The second question was only checked in the second look.
    expect(asked.filter(({ check_ids }) => check_ids.length > 0)).toHaveLength(2);
  });
});

describe('when something goes wrong', () => {
  const fail = (affectsAllCalls: boolean) => () =>
    Promise.reject(new AiCallError('error', { canRetry: false, affectsAllCalls, isFree: true }));

  it.each([true, false])('never says "nothing" when the AI fails (every call: %s)', async (affectsAllCalls) => {
    const { until, texts } = await start({ messages: everyMessage(activeWeek()), ai: fail(affectsAllCalls) });
    const reply = await until('isn’t available right now', { button: 'preview' });
    expect(labels(reply)).toEqual(['Try again', 'Change channels']);
    expect(texts().join()).not.toMatch(/Nothing stood out|looking back 30/);
  });

  it('can be tried again after a failure', async () => {
    const messages = everyMessage(activeWeek());
    const failed = await start({ messages, ai: fail(true) });
    await failed.until('Try again', { button: 'preview' });
    const { until } = await start({ messages });
    await until(READY, press(await until('couldn’t finish', { command: 'setup' }), 'Try again'));
  });

  it('says when the daily limit resets, and doesn’t read again before that', async () => {
    await db.aiCall.create({ data: { serverId: SERVER, purpose: 'test', tokensIn: 1, tokensOut: 1, costUsd: '0.25' } });
    const { until, requests } = await start({ messages: everyMessage(activeWeek()) });
    const reply = await until('all the reading I can', { button: 'preview' });
    expect(reply.content).toMatch(/Try again <t:\d+:R>\./);
    expect(labels(reply)).toEqual(['Change channels']);
    const before = requests.filter(({ fullRoute }) => fullRoute.endsWith('/messages')).length;
    await until('all the reading I can', { button: 'preview' });
    expect(requests.filter(({ fullRoute }) => fullRoute.endsWith('/messages'))).toHaveLength(before);
  });

  it('shows what is ready when time runs out', async () => {
    setLimit('previewTimeoutMs', 400);
    const { until } = await start({
      messages: everyMessage(activeWeek()),
      ai: (request) => (request.find_conversations ? new Promise(() => {}) : agree(request)),
    });
    const reply = await until(READY, { button: 'preview' });
    expect(reply.content).toContain('I couldn’t check everything, so there may be more.');
    expect(await latest()).toMatchObject({ status: 'ready', problem: 'out_of_time' });
  });

  it('never saves an item from a channel that became private while the AI was reading', async () => {
    const { until } = await start({
      messages: everyMessage(activeWeek()),
      ai: async (request) => {
        await db.channel.updateMany({ data: { watched: false } });
        return agree(request);
      },
    });
    await until('couldn’t finish', { button: 'preview' });
    expect(await db.conversation.count()).toBe(0);
  });

  it('says it took too long when time runs out with nothing ready', async () => {
    setLimit('previewTimeoutMs', 300);
    const { until, texts } = await start({ messages: everyMessage(activeWeek()), ai: () => new Promise(() => {}) });
    await until('This took too long', { button: 'preview' });
    expect(texts().join()).not.toContain('looking back 30');
  });

  it('keeps the last good preview when looking again fails', async () => {
    const messages = everyMessage(activeWeek());
    await (await start({ messages })).until(READY, { button: 'preview' });
    await db.preview.updateMany({ data: { finishedAt: new Date(Date.now() - DAY * 60_000) } });
    const { until } = await start({ messages, ai: fail(true) });
    const failed = await until('couldn’t finish', press(await until(READY, { command: 'setup' }), 'Look again'));
    expect(labels(failed)).toEqual(['Try again', 'Show my last preview', 'Change channels']);
    await until(READY, press(failed, 'Show my last preview'));
  });

  it('doesn’t offer a button that does nothing after the limit was reached and the channels changed', async () => {
    const { until } = await start({ messages: everyMessage(activeWeek()) });
    await until(READY, { button: 'preview' });
    await db.preview.updateMany({ data: { problem: 'limit_reached' } });
    await saveSetup(db, SERVER, { audienceRoleId: null, watchedChannelIds: [GAMES] });
    expect(labels(await until('all the reading I can', { button: 'preview' }))).toEqual(['Change channels']);
  });

  it('asks for a new member role when the old one became an administrator role', async () => {
    const { until, client } = await start();
    addServer(client, { channels: [channel(GENERAL)], roles: [role('6', P.Administrator)] });
    await saveSetup(db, SERVER, { audienceRoleId: '6', watchedChannelIds: [GENERAL] });
    await until('became an administrator role', { button: 'preview' });
    expect(await db.preview.count()).toBe(0);
  });

  it('tries again when a result that was paid for can’t be saved', async () => {
    setLimit('previewSaveRetryMs', 10);
    const save = vi.fn();
    const { until } = await start({
      messages: [activeWeek().hello],
      ai: (request) => {
        // This is the only AI call, so the next transaction saves the result.
        save.mockRejectedValueOnce(new Error('down'));
        vi.spyOn(db, '$transaction').mockImplementationOnce(save);
        return agree(request);
      },
    });
    await until(READY, { button: 'preview' });
    expect(save).toHaveBeenCalledOnce();
    expect((await latest()).items).toHaveLength(1);
  });

  it('stays usable without an AI key, and reads nothing', async () => {
    const { until, requests, logs } = await start({ messages: everyMessage(activeWeek()), ai: null });
    await until('isn’t available right now', { button: 'preview' });
    expect(requests.some(({ fullRoute }) => fullRoute.endsWith('/messages'))).toBe(false);
    expect(logs()).toContain('ANTHROPIC_API_KEY is missing');
    await until('Watching', { command: 'setup' });
  });

  it('says so when Discord has message text turned off', async () => {
    const { until, logs } = await start({ answers: { '/applications/@me': () => ({ flags: 0 }) } });
    await until('I couldn’t read everything', { button: 'preview' });
    expect(logs()).toContain('turn on Message Content Intent');
  });

  it('offers a new try after the bot was cut off, and ignores a preview that is still running elsewhere', async () => {
    const preview = { serverId: SERVER, userId: OWNER, channelIds: [GENERAL], audienceRoleId: null, daysBack: 7 };
    const { until } = await start({ messages: everyMessage(activeWeek()) });
    await startPreview(db, preview, settings);
    await until('still working on it', { command: 'setup' });
    await until('still working on it', { button: 'preview' });

    await db.preview.updateMany({ data: { aliveAt: new Date(Date.now() - settings.previewStaleMs) } });
    await until(READY, press(await until('interrupted me', { command: 'setup' }), 'Try again'));
    expect(await db.preview.count({ where: { status: 'stopped', problem: 'interrupted' } })).toBe(1);
  });

  it('tells the owner when the bot shuts down partway', async () => {
    const { previews, client, shows, until } = await start({ messages: everyMessage(activeWeek()), ai: () => new Promise(() => {}) });
    interact(client, { button: 'preview' });
    await shows('(0 of');
    await previews.shutDown();
    await shows('interrupted me');
    expect(await latest()).toMatchObject({ status: 'stopped', problem: 'interrupted' });
    await until('interrupted me', { button: 'preview' });
    expect(await db.preview.count()).toBe(1);
  });

  it('stops spending when the server removes the bot', async () => {
    setLimit('previewHeartbeatMs', 20);
    const { client, shows, logs } = await start({ messages: everyMessage(activeWeek()), ai: () => new Promise(() => {}) });
    interact(client, { button: 'preview' });
    await shows('(0 of');
    await db.server.deleteMany();
    await vi.waitFor(() => expect(logs()).toContain('Preview finished'));
    await shows('interrupted me');
    expect(await db.conversation.count()).toBe(0);
  });

  it('lets only one copy of the bot start a preview', async () => {
    await start();
    const preview = { serverId: SERVER, userId: OWNER, channelIds: [GENERAL], audienceRoleId: null, daysBack: 7 };
    const results = await Promise.all(Array.from({ length: 5 }, () => startPreview(db, preview, settings)));
    const started = results.flatMap((result) => ('id' in result ? result.id : []));
    expect(started).toHaveLength(1);
    expect(await keepPreviewAlive(db, started[0] ?? '')).toBe(true);
  });
});

describe('who can see a preview', () => {
  it('shows another admin their own, never someone else’s', async () => {
    const { until, client, texts } = await start({ messages: everyMessage(activeWeek()) });
    const preview = await until(READY, { button: 'preview' });
    await until('Watching', { command: 'setup' }, { userId: OTHER_ADMIN });

    await until('has expired', press(preview, '1. Say hi'), { userId: OTHER_ADMIN });
    expect(await db.click.count()).toBe(0);
    interact(client, press(preview, '1. Say hi'), { permissions: P.ManageMessages });
    await vi.waitFor(() => expect(texts().join()).toContain('You need the **Manage Server** permission'));
    expect(await db.click.count()).toBe(0);
  });

  it('asks another admin to wait while one is running', async () => {
    const { until, client, shows } = await start({ messages: everyMessage(activeWeek()), ai: () => new Promise(() => {}) });
    interact(client, { button: 'preview' });
    await shows('(0 of');
    await until('for someone else', { button: 'preview' }, { userId: OTHER_ADMIN });
    expect(await db.preview.count()).toBe(1);
  });

  it('hides items from channels that became private or aren’t watched anymore', async () => {
    const { until, client } = await start({ messages: everyMessage(activeWeek()) });
    const preview = await until(READY, { button: 'preview' });
    addServer(client, {
      channels: [channel(GENERAL, [{ id: everyone, deny: P.ViewChannel }, { id: BOT_ROLE, allow: P.ViewChannel }])],
    });
    await until('out of date', { command: 'setup' });
    await until('I can’t open this anymore', press(preview, '1. Say hi'));
  });
});

describe('opening an item', () => {
  it('saves every click and gives a private link', async () => {
    const week = activeWeek();
    const { until, replies } = await start({ messages: everyMessage(week) });
    const preview = await until(READY, { button: 'preview' });
    const before = replies().length;
    const reply = await until('A made-up question', press(preview, '1. Say hi'));
    expect(replies()[before]).toMatchObject({ type: 5, message: { flags: MessageFlags.Ephemeral } });
    expect(buttons(reply)).toMatchObject([
      { label: 'Jump to message', url: `https://discord.com/channels/${SERVER}/${GENERAL}/${week.hello.id}` },
    ]);
    await until('A made-up question', press(preview, '1. Say hi'));
    expect((await latest()).items.map(({ conversation }) => conversation.clicks.length)).toEqual([2, 0, 0]);
    expect(await db.click.findFirst()).toMatchObject({ userId: OWNER, source: 'preview' });
  });

  it('links to another message when the picked one was deleted', async () => {
    const week = activeWeek();
    const [first, , , , fifth, sixth] = week.talk;
    const gone = () => Promise.reject(notFound());
    const { until } = await start({
      messages: everyMessage(week),
      answers: { [first!.id]: gone, [sixth!.id]: gone, [week.hello.id]: gone },
    });
    const preview = await until(READY, { button: 'preview' });
    const reply = await until('was deleted, so this opens another', press(preview, '3. Weigh in'));
    expect(buttons(reply)[0]?.url).toContain(fifth?.id);
    await until('so I can’t open it', press(preview, '1. Say hi'));
    expect(await db.click.count()).toBe(2);
  });

  it('prefers a message with some substance over a newer one', async () => {
    const week = activeWeek();
    const last = message(2 * DAY - 7, ANA, '');
    const { until } = await start({
      messages: [...everyMessage(week), last],
      answers: { [week.talk[0]!.id]: () => Promise.reject(notFound()) },
    });
    const preview = await until(READY, { button: 'preview' });
    const reply = await until('was deleted, so this opens another', press(preview, '3. Weigh in'));
    expect(buttons(reply)[0]?.url).toContain(week.talk[5]?.id);
  });

  it('still gives the link when Discord can’t say whether the message exists', async () => {
    const week = activeWeek();
    const { until } = await start({
      messages: everyMessage(week),
      answers: { [week.hello.id]: () => Promise.reject(new Error('down')) },
    });
    const preview = await until(READY, { button: 'preview' });
    expect(buttons(await until('A made-up question', press(preview, '1. Say hi')))[0]?.url).toContain(week.hello.id);
  });
});

describe('turning it on', () => {
  it('only saves the choice, and says that nothing is posted yet', async () => {
    const { until, shows, requests } = await start({ messages: everyMessage(activeWeek()) });
    const preview = await until(READY, { button: 'preview' });
    expect(await isTurnedOn(db, SERVER)).toBe(false);
    const from = requests.length;
    await until('Nothing will be posted yet', press(preview, 'Turn it on'));
    expect(await db.server.findFirst()).toMatchObject({ status: 'live' });
    expect(requests.slice(from).every(({ fullRoute }) => /^\/(interactions|webhooks)\//.test(fullRoute))).toBe(true);
    await shows('Nothing will be posted yet');
    const again = await until(READY, { command: 'setup' });
    expect(buttons(again).find(({ label }) => label === 'Turned on')?.disabled).toBe(true);
  });

  it('doesn’t restart a paused server', async () => {
    const { until } = await start();
    await db.server.updateMany({ data: { status: 'paused' } });
    await until('Nothing will be posted yet', { button: 'turn-on' });
    expect(await db.server.findFirst()).toMatchObject({ status: 'paused' });
  });
});

describe('the longest preview', () => {
  const now = new Date();
  const channelIds = Array.from({ length: 25 }, (_, index) => String(1300000000000000000n + BigInt(index)));
  const items = (['newcomer', 'newcomer', 'question', 'question', 'conversation'] as const).map(
    (kind, position): SavedPreviewItem => ({
      conversationId: `01900000-0000-7000-8000-00000000000${position}`,
      previewId: '',
      position,
      kind,
      linkMessageId: '1',
      linkType: 'shared_experience',
      conversation: {
        channelId: channelIds[position] ?? '',
        summary: 'Long_words '.repeat(12).slice(0, settings.summaryMaxLength),
        lastActivityAt: now,
      } as SavedPreviewItem['conversation'],
    }),
  );

  it('shows a summary as plain text, even when it looks like a list or a heading', () => {
    const [item] = items;
    const summaries = ['1. First pick', '- A dash', '# A title', '**Bold**'];
    for (const summary of summaries) {
      const conversation = { ...item!.conversation, summary };
      const { content } = linkScreen({ ...item!, conversation }, 'https://discord.com', false);
      // The summary comes right after the two stars that make it bold.
      expect(content.startsWith(`**${summary}`)).toBe(false);
      expect(content.replaceAll('\\', '')).toContain(summary);
    }
  });

  it('fits in one Discord message', () => {
    const state = { messagesRead: 50_000, channelsRead: 1, daysBack: 30, unreadChannelIds: channelIds, canLookAgain: true };
    const ready = readyScreen({ ...state, items, isIncomplete: true, isTurnedOn: false });
    for (const { content, components } of [ready, nothingScreen(state)]) {
      expect(content.length).toBeLessThanOrEqual(2_000);
      expect(() => components.map((row) => row.toJSON())).not.toThrow();
    }
  });
});
