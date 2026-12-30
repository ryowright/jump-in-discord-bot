import { ChannelType, PermissionFlagsBits, type Guild, type GuildBasedChannel, type Role } from 'discord.js';

export type ChannelProblem =
  | 'not_a_text_channel'
  | 'hidden_from_bot'
  | 'private'
  | 'no_history_for_members'
  | 'age_restricted'
  | 'no_history_for_bot';

const { ViewChannel, ReadMessageHistory, Administrator } = PermissionFlagsBits;

/** The role every member has: the saved one, or @everyone. Missing if the saved role was deleted. */
export function findAudience(guild: Guild, audienceRoleId: string | null): Role | undefined {
  // @everyone has the same ID as the server.
  return guild.roles.cache.get(audienceRoleId ?? guild.id);
}

/** Roles that can't stand for regular members: bots' own roles, and roles that see every channel. */
export function canBeAudience(role: Role): boolean {
  return !role.managed && !role.permissions.has(Administrator);
}

/** Says why the bot must not watch a channel, or returns undefined if it can. */
export function findChannelProblem(
  guild: Guild,
  channelId: string,
  audience: Role,
): ChannelProblem | undefined {
  const channel = guild.channels.cache.get(channelId);
  if (channel?.type !== ChannelType.GuildText) return 'not_a_text_channel';

  const { me } = guild.members;
  const bot = me && channel.permissionsFor(me);
  // Must come first. Discord hides the real settings of channels the bot can't view.
  if (!bot?.has(ViewChannel)) return 'hidden_from_bot';

  const members = channel.permissionsFor(audience);
  if (!members.has(ViewChannel)) return 'private';
  if (!members.has(ReadMessageHistory)) return 'no_history_for_members';
  if (channel.nsfw) return 'age_restricted';
  if (!bot.has(ReadMessageHistory)) return 'no_history_for_bot';
  return undefined;
}

/** Whether most text channels are hidden from @everyone, so members probably need a role first. */
export function membersNeedRole(guild: Guild): boolean {
  const textChannels = guild.channels.cache.filter((channel) => channel.type === ChannelType.GuildText);
  const visible = textChannels.filter((channel) => isVisibleTo(channel, guild.roles.everyone));
  return visible.size < textChannels.size / 2;
}

function isVisibleTo(channel: GuildBasedChannel, role: Role) {
  return channel.permissionsFor(role).has(ViewChannel);
}
