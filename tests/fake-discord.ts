import {
  ChannelType,
  ComponentType,
  InteractionType,
  PermissionFlagsBits as P,
  SnowflakeUtil,
  type Client,
  type Guild,
} from 'discord.js';
import { vi } from 'vitest';

// Builds servers and clicks from the data Discord sends, so tests use discord.js's own
// permission rules. Only the network is fake.

export const SERVER = '100000000000000000';
export const BOT = '100000000000000001';
export const BOT_ROLE = '100000000000000002';
export const MEMBER_ROLE = '100000000000000003';
export const OWNER = '100000000000000004';
const APP = '100000000000000005';

const READ = P.ViewChannel | P.ReadMessageHistory;
export const everyone = SERVER;

interface Override {
  id: string;
  allow?: bigint;
  deny?: bigint;
}

export function role(id: string, permissions = 0n, extra: object = {}) {
  return { id, name: id, permissions: String(permissions), position: 1, color: 0, colors: {}, flags: 0, managed: false, ...extra };
}

export function channel(id: string, overrides: Override[] = [], extra: object = {}) {
  return {
    id,
    guild_id: SERVER,
    name: id,
    type: ChannelType.GuildText,
    position: 0,
    flags: 0,
    last_message_id: null as string | null,
    permission_overwrites: overrides.map(({ id: roleId, allow = 0n, deny = 0n }) => ({
      id: roleId,
      type: 0,
      allow: String(allow),
      deny: String(deny),
    })),
    ...extra,
  };
}

/** What Discord sends for a channel the bot can't view */
export const hiddenChannel = (id: string) =>
  channel(id, [{ id: everyone, deny: P.ViewChannel }], { name: '___hidden___', flags: 1 << 17 });

export function addServer(
  client: Client,
  data: { channels: object[]; roles?: object[]; everyoneCan?: bigint; botCan?: bigint },
): Guild {
  const { channels, roles = [], everyoneCan = READ, botCan = READ } = data;
  client.user = { id: BOT } as Client<true>['user'];
  const guilds = client.guilds as unknown as { _add(data: object): Guild };
  return guilds._add({
    id: SERVER,
    name: 'Test server',
    owner_id: OWNER,
    roles: [role(everyone, everyoneCan), role(BOT_ROLE, botCan, { managed: true }), role(MEMBER_ROLE), ...roles],
    channels,
    members: [{ user: { id: BOT, username: 'bot', bot: true }, roles: [BOT_ROLE], flags: 0 }],
  });
}

export interface Request {
  method: string;
  fullRoute: string;
  query?: URLSearchParams;
  signal?: AbortSignal;
  body?: unknown;
}
export interface Reply {
  content: string;
  flags?: number;
  components: { components: { custom_id: string; default_values?: { id: string }[] }[] }[];
}

/** Answers every request the bot makes and keeps what it sent. */
export function fakeNetwork(client: Client, answers: Record<string, (request: Request) => unknown> = {}) {
  const requests: Request[] = [];
  vi.spyOn(client.rest, 'request').mockImplementation((options) => {
    const request = options as Request;
    requests.push(request);
    const answer = Object.entries(answers).find(([route]) => request.fullRoute.endsWith(route))?.[1];
    if (answer) return Promise.resolve(request).then(answer);
    return Promise.resolve({ id: '1', channel_id: '1', type: 0, author: { id: BOT, username: 'bot' }, content: '' });
  });
  /** Everything shown to the user, oldest first */
  const replies = () =>
    requests
      .filter(({ fullRoute }) => /^\/(interactions|webhooks)\//.test(fullRoute))
      .map(({ body, method }) => {
        const callback = body as { type?: number; data?: Reply } & Reply;
        return { method, type: callback.type, message: callback.data ?? callback };
      });
  return { requests, replies };
}

let lastId = 0n;

/** Sends the bot a command, button click or menu choice, the way Discord does. */
export function interact(
  client: Client,
  action: { command: string } | { button: string } | { roles: string[] } | { channels: string[]; seen?: object[] },
  options: { permissions?: bigint; message?: Reply; inServer?: boolean; userId?: string } = {},
) {
  const { permissions = P.ManageGuild, message, inServer = true, userId = OWNER } = options;
  const user = { id: userId, username: 'owner', discriminator: '0', avatar: null };
  const id = String(SnowflakeUtil.generate() + ++lastId);
  let data: object;
  if ('command' in action) data = { id: '1', name: action.command, type: 1 };
  else if ('button' in action) data = { custom_id: `setup:${action.button}`, component_type: ComponentType.Button };
  else if ('roles' in action) {
    data = { custom_id: 'setup:pick-role', component_type: ComponentType.RoleSelect, values: action.roles };
  } else {
    data = {
      custom_id: 'setup:pick-channels:1',
      component_type: ComponentType.ChannelSelect,
      values: action.channels,
      resolved: { channels: Object.fromEntries((action.seen ?? []).map((seen) => [(seen as { id: string }).id, seen])) },
    };
  }
  const { InteractionCreate } = (client as unknown as { actions: { InteractionCreate: { handle(data: object): void } } })
    .actions;
  InteractionCreate.handle({
    id,
    application_id: APP,
    token: 'token',
    version: 1,
    type: 'command' in action ? InteractionType.ApplicationCommand : InteractionType.MessageComponent,
    app_permissions: '0',
    entitlements: [],
    authorizing_integration_owners: {},
    locale: 'en-US',
    channel: { id: '1', type: ChannelType.GuildText, guild_id: SERVER },
    data,
    ...(inServer
      ? { guild_id: SERVER, member: { user, roles: [], flags: 0, permissions: String(permissions) } }
      : { user }),
    ...('command' in action
      ? {}
      : { message: { id: '1', channel_id: '1', type: 0, author: { id: BOT, username: 'bot' }, content: '', flags: 64, components: message?.components ?? [] } }),
  });
}
