import { ChannelType, MessageFlags, PermissionFlagsBits as P, SnowflakeUtil } from 'discord.js';
import { afterAll, afterEach, beforeEach, describe, expect, inject, it, vi } from 'vitest';
import { settings } from '../src/config/settings.js';
import { createDb } from '../src/db/client.js';
import { addServer as saveServer } from '../src/db/servers.js';
import { loadSetup, saveSetup } from '../src/db/setup.js';
import type { ChannelProblem } from '../src/discord/channel-access.js';
import { createClient } from '../src/discord/client.js';
import { setup } from '../src/discord/commands/setup.js';
import { channelScreen, reasons } from '../src/discord/setup-messages.js';
import { createLogger } from '../src/logger.js';
import {
  addServer,
  BOT_ROLE,
  channel,
  everyone,
  fakeNetwork,
  hiddenChannel,
  interact,
  MEMBER_ROLE,
  role,
  SERVER,
} from './fake-discord.js';

const db = createDb(inject('databaseUrl'), createLogger('silent'));

beforeEach(async () => {
  await db.server.deleteMany();
  await saveServer(db, SERVER);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => db.$disconnect());

const idAt = (time: number, extra = 0) => String(SnowflakeUtil.generate({ timestamp: time }) + BigInt(extra));
const minutesAgo = (minutes: number) => Date.now() - minutes * 60_000;

const message = (time: number, extra: object = {}) => ({
  id: idAt(time),
  type: 0,
  content: 'secret message text',
  author: { id: '5', username: 'someone' },
  ...extra,
});

const GENERAL = '200000000000000001';
const GAMES = '200000000000000002';
const STAFF = '200000000000000003';
const staffOnly = [
  { id: everyone, deny: P.ViewChannel },
  { id: BOT_ROLE, allow: P.ViewChannel },
];

type ServerData = Parameters<typeof addServer>[1];

function start(data: ServerData, answers: Record<string, () => unknown> = {}) {
  const lines: string[] = [];
  const client = createClient(db, createLogger('debug', { write: (line) => void lines.push(line) }));
  addServer(client, data);
  const network = fakeNetwork(client, {
    // Discord leaves out channels the bot can't view.
    [`/guilds/${SERVER}/channels`]: () =>
      data.channels.filter((item) => (item as { flags: number }).flags === 0),
    ...answers,
  });
  /** Waits for the reply that finishes the action, and returns it. */
  async function run(...args: [Parameters<typeof interact>[1], Parameters<typeof interact>[2]?]) {
    const before = network.replies().length;
    interact(client, ...args);
    const isCommand = 'command' in args[0];
    return vi.waitFor(() => {
      const sent = network.replies().slice(before);
      const last = sent.at(-1);
      // Clicks are first acknowledged, then the message is edited.
      if (!last || (!isCommand && last.type !== undefined && last.type !== 4)) throw new Error('No reply yet');
      return last.message;
    });
  }
  return { client, run, logs: () => lines.join(''), ...network };
}

const saved = () => loadSetup(db, SERVER);
const watchedIds = async () => (await saved()).watchedChannelIds.sort();
const defaults = (reply: { components: { components: { default_values?: { id: string }[] }[] }[] }) =>
  reply.components.flatMap((row) => row.components).flatMap((item) => item.default_values?.map(({ id }) => id) ?? []);
const customIds = (reply: { components: { components: { custom_id: string }[] }[] }) =>
  reply.components.flatMap((row) => row.components).map(({ custom_id }) => custom_id);

describe('who can run /setup', () => {
  it('is hidden from people without Manage Server, and from direct messages', () => {
    expect(setup.data).toMatchObject({ default_member_permissions: String(P.ManageGuild), contexts: [0] });
  });

  it('answers privately with what the bot reads, sends and stores', async () => {
    const { run } = start({ channels: [] });
    const reply = await run({ command: 'setup' });
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
    for (const label of ['What I read', 'What goes to the AI', 'What I store']) expect(reply.content).toContain(label);
  });

  it.each([
    ['the command', { command: 'setup' }],
    ['a button', { button: 'choose-channels' }],
    ['a menu', { channels: [GENERAL] }],
  ])('refuses %s without Manage Server', async (_, action) => {
    const { run } = start({ channels: [channel(GENERAL)] });
    const reply = await run(action, { permissions: P.ManageMessages | P.ManageChannels });
    expect(reply).toMatchObject({
      content: expect.stringContaining('Manage Server') as string,
      flags: MessageFlags.Ephemeral,
    });
    expect(await watchedIds()).toEqual([]);
  });

  it('explains itself outside a server', async () => {
    const { run } = start({ channels: [] });
    expect((await run({ command: 'setup' }, { inServer: false })).content).toContain('Add me to a server');
  });
});

describe('picking channels', () => {
  it('saves the choice, and shows it after a restart', async () => {
    const channels = [channel(GENERAL), channel(GAMES)];
    const reply = await start({ channels }).run({ channels: [GENERAL, GAMES] });
    expect(reply.content).toContain('Saved.');
    expect(await watchedIds()).toEqual([GENERAL, GAMES]);

    const restarted = await start({ channels }).run({ button: 'choose-channels' });
    expect(restarted.content).toContain('Watching');
    expect(defaults(restarted).sort()).toEqual([GENERAL, GAMES]);
  });

  it('refuses a private channel with a reason and saves the rest', async () => {
    const { run } = start({ channels: [channel(GENERAL), channel(STAFF, staffOnly)] });
    const reply = await run({ channels: [GENERAL, STAFF] });
    expect(reply.content).toContain(`<#${STAFF}>: This is private`);
    expect(await watchedIds()).toEqual([GENERAL]);
  });

  it('keeps the earlier choice when every new one is refused', async () => {
    await saveSetup(db, SERVER, { audienceRoleId: null, watchedChannelIds: [GENERAL] });
    const { run } = start({ channels: [channel(GENERAL), channel(STAFF, staffOnly)] });
    const reply = await run({ channels: [STAFF] });
    expect(reply.content).toContain('Nothing was changed');
    expect(defaults(reply)).toEqual([GENERAL]);
    expect(await watchedIds()).toEqual([GENERAL]);
  });

  it('refuses a channel the bot can’t view, even after Discord names it in the menu choice', async () => {
    const { run } = start({ channels: [channel(GENERAL), hiddenChannel(STAFF)] });
    // Discord sends the name and flags here, but not the permissions.
    const seen = [{ id: STAFF, guild_id: SERVER, type: ChannelType.GuildText, name: 'staff', flags: 0 }];
    const reply = await run({ channels: [STAFF], seen });
    expect(reply.content).toContain('I don’t have access to this channel');
    expect(reply.content).toContain('View Channel');
    expect(await watchedIds()).toEqual([]);
  });

  it.each([
    ['members can’t read its history', [{ id: everyone, deny: P.ReadMessageHistory }], {}, 'Members can’t read older'],
    ['it is age-restricted', [], { nsfw: true }, 'age-restricted'],
    ['it is a forum', [], { type: ChannelType.GuildForum }, 'isn’t a text channel'],
  ])('refuses a channel when %s', async (_, overrides, extra, reason) => {
    const { run } = start({ channels: [channel(GENERAL, overrides, extra)] });
    expect((await run({ channels: [GENERAL] })).content).toContain(reason);
    expect(await watchedIds()).toEqual([]);
  });

  it('names the permission the bot is missing', async () => {
    const { run } = start({ channels: [channel(GENERAL, [{ id: BOT_ROLE, deny: P.ReadMessageHistory }])] });
    expect((await run({ channels: [GENERAL] })).content).toContain('I’m missing **Read Message History**');
  });

  it('fits the longest possible answer in one message', () => {
    const ids = Array.from({ length: 25 }, (_, index) => String(1300000000000000000n + BigInt(index)));
    const problems = Object.keys(reasons) as ChannelProblem[];
    const { content } = channelScreen({
      id: SERVER,
      audienceRoleId: SERVER,
      watched: ids,
      refused: ids.map((id, index) => ({ id, problem: problems[index % problems.length] ?? 'private' })),
      notice: 'Nothing was changed. Pick at least one channel I can watch.',
    });
    expect(content.length).toBeLessThanOrEqual(2_000);
  });

  it('keeps an unpicked channel’s conversations', async () => {
    await saveSetup(db, SERVER, { audienceRoleId: null, watchedChannelIds: [GENERAL, GAMES] });
    const now = new Date();
    await db.conversation.create({
      data: { serverId: SERVER, channelId: GAMES, summary: 'Made up', firstActivityAt: now, lastActivityAt: now },
    });
    await start({ channels: [channel(GENERAL), channel(GAMES)] }).run({ channels: [GENERAL] });
    expect(await watchedIds()).toEqual([GENERAL]);
    expect(await db.conversation.count()).toBe(1);
  });

  it('never brings back a server whose data was deleted', async () => {
    await db.server.deleteMany();
    const { run } = start({ channels: [channel(GENERAL)] });
    expect((await run({ channels: [GENERAL] })).content).toContain('Something went wrong');
    expect(await db.server.count()).toBe(0);
  });
});

describe('suggested channels', () => {
  const active = (id: string, overrides = [] as typeof staffOnly, extra = {}) =>
    channel(id, overrides, { last_message_id: idAt(minutesAgo(1)), ...extra });
  const history = (id: string, messages: () => unknown) => ({ [`/channels/${id}/messages`]: messages });

  it('selects the busiest public channels and saves them with one click', async () => {
    const { run, requests, logs } = start(
      { channels: [active(GENERAL), active(GAMES), active(STAFF, staffOnly)] },
      {
        ...history(GENERAL, () => [message(minutesAgo(1))]),
        ...history(GAMES, () => [message(minutesAgo(1)), message(minutesAgo(2))]),
      },
    );
    const reply = await run({ button: 'choose-channels' });
    expect(defaults(reply)).toEqual([GAMES, GENERAL]);
    expect(customIds(reply)).toContain('setup:watch-suggested');
    expect(requests.map(({ fullRoute }) => fullRoute)).not.toContain(`/channels/${STAFF}/messages`);
    expect(await watchedIds()).toEqual([]);

    await run({ button: 'watch-suggested' }, { message: reply });
    expect(await watchedIds()).toEqual([GENERAL, GAMES]);
    expect(logs()).not.toContain('secret');
  });

  it('counts only messages people wrote', async () => {
    const { run } = start(
      { channels: [active(GENERAL), active(GAMES)] },
      {
        ...history(GENERAL, () => [message(minutesAgo(1))]),
        ...history(GAMES, () => [
          message(minutesAgo(1), { author: { id: '6', username: 'bot', bot: true } }),
          message(minutesAgo(1), { type: 7 }),
          message(minutesAgo(1), { webhook_id: '8' }),
        ]),
      },
    );
    expect(defaults(await run({ button: 'choose-channels' }))).toEqual([GENERAL]);
  });

  it('doesn’t read channels that have been quiet for a week', async () => {
    const quiet = channel(GENERAL, [], { last_message_id: idAt(minutesAgo(8 * 24 * 60)) });
    const { run, requests } = start({ channels: [quiet] });
    expect((await run({ button: 'choose-channels' })).content).toContain('Pick the channels to watch');
    expect(requests.some(({ fullRoute }) => fullRoute.endsWith('/messages'))).toBe(false);
  });

  it('keeps going when a channel fails or takes too long', async () => {
    vi.spyOn(settings, 'suggestionTimeoutMs', 'get').mockReturnValue(100 as never);
    const { run } = start(
      { channels: [active(GENERAL), active(GAMES), active(STAFF)] },
      {
        ...history(GENERAL, () => [message(minutesAgo(1))]),
        ...history(GAMES, () => Promise.reject(new Error('Missing Access'))),
        ...history(STAFF, () => new Promise(() => {})),
      },
    );
    expect(defaults(await run({ button: 'choose-channels' }))).toEqual([GENERAL]);
  });

  it('still lets the owner pick when Discord can’t list the channels', async () => {
    const { run } = start(
      { channels: [active(GENERAL)] },
      { [`/guilds/${SERVER}/channels`]: () => Promise.reject(new Error('down')) },
    );
    expect((await run({ button: 'choose-channels' })).content).toContain('Pick the channels to watch');
  });
});

describe('the member role', () => {
  const membersOnly = [
    { id: everyone, deny: P.ViewChannel },
    { id: MEMBER_ROLE, allow: P.ViewChannel },
    { id: BOT_ROLE, allow: P.ViewChannel },
  ];
  const gated = { channels: [channel(GENERAL, membersOnly), channel(GAMES, membersOnly), channel(STAFF, staffOnly)] };

  it('is asked for when most channels are hidden from @everyone', async () => {
    expect(customIds(await start(gated).run({ button: 'choose-channels' }))).toContain('setup:pick-role');
    const open = { channels: [channel(GENERAL), channel(STAFF, staffOnly)] };
    expect(customIds(await start(open).run({ button: 'choose-channels' }))).not.toContain('setup:pick-role');
  });

  it('decides which channels are allowed', async () => {
    const { run } = start(gated);
    expect((await run({ channels: [GENERAL] })).content).toContain('This is private');
    expect((await run({ roles: [MEMBER_ROLE] })).content).toContain('Member role saved');
    expect((await run({ channels: [GENERAL, STAFF] })).content).toContain(`<#${STAFF}>: This is private`);
    expect(await saved()).toEqual({ audienceRoleId: MEMBER_ROLE, watchedChannelIds: [GENERAL] });
  });

  it('stops watching channels the new audience can’t see', async () => {
    await saveSetup(db, SERVER, { audienceRoleId: MEMBER_ROLE, watchedChannelIds: [GENERAL] });
    const reply = await start(gated).run({ button: 'everyone' });
    expect(reply.content).toContain(`<#${GENERAL}>: This is private`);
    expect(await saved()).toEqual({ audienceRoleId: null, watchedChannelIds: [] });
  });

  it.each([
    ['a bot’s role', BOT_ROLE],
    ['an administrator role', '6'],
    ['a deleted role', '7'],
  ])('can’t be %s', async (_, id) => {
    const { run } = start({ ...gated, roles: [role('6', P.Administrator)] });
    expect((await run({ roles: [id] })).content).toContain('I can’t use that role');
    expect((await saved()).audienceRoleId).toBeNull();
  });

  it('is asked for again if it was deleted, and allows nothing until then', async () => {
    await saveSetup(db, SERVER, { audienceRoleId: '7', watchedChannelIds: [] });
    const { run } = start({ channels: [channel(GENERAL)] });
    expect((await run({ channels: [GENERAL] })).content).toContain('was deleted');
    expect(await watchedIds()).toEqual([]);
  });
});
