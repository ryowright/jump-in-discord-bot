import {
  ChannelType,
  ComponentType,
  InteractionContextType,
  MessageFlags,
  PermissionFlagsBits,
  SelectMenuDefaultValueType,
  SlashCommandBuilder,
  SnowflakeUtil,
  type ChatInputCommandInteraction,
  type Guild,
  type MessageComponentInteraction,
  type Role,
} from 'discord.js';
import { settings } from '../../config/settings.js';
import { pickBusiest } from '../../core/busiest-channels.js';
import { loadLatestPreview } from '../../db/previews.js';
import { turnOn } from '../../db/servers.js';
import { loadSetup, saveSetup, type Setup } from '../../db/setup.js';
import { canBeAudience, findAudience, findChannelProblem, membersNeedRole } from '../channel-access.js';
import { readActivity } from '../channel-activity.js';
import { openPreviewItem } from '../preview-items.js';
import { stillWorkingScreen, turnedOnNotice } from '../preview-messages.js';
import { canLookAgain, createPreviewScreen, isOutdated } from '../preview-screen.js';
import {
  channelScreen,
  introScreen,
  loadingScreen,
  roleScreen,
  setupActions,
  type RefusedChannel,
  type Screen,
} from '../setup-messages.js';
import type { Command, CommandContext } from './command.js';

type Component = MessageComponentInteraction<'cached'>;

export const setup: Command = {
  data: new SlashCommandBuilder()
    .setName('setup')
    .setDescription('Set up Jump In and see what you missed')
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
    .setContexts(InteractionContextType.Guild)
    .toJSON(),

  async execute(interaction, context) {
    if (await refuse(interaction)) return;
    if (!interaction.inCachedGuild()) return;
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    // The private message disappears when Discord reloads, so pick up where the owner stopped.
    const { guild, user } = interaction;
    if (context.previews.follow(guild.id, user.id, (screen) => interaction.editReply(screen))) return;
    const saved = await loadSetup(context.db, guild.id);
    const preview = await loadLatestPreview(context.db, { serverId: guild.id, userId: user.id }, settings);
    if (saved.watchedChannelIds.length === 0) await interaction.editReply(introScreen);
    else if (preview?.status === 'running') await interaction.editReply(stillWorkingScreen);
    else if (preview) await interaction.editReply(await createPreviewScreen(guild, context.db, preview));
    else await showChannels(interaction, context, saved);
  },

  async handleComponent(interaction, context) {
    if (await refuse(interaction)) return;
    if (!interaction.inCachedGuild()) return;

    const [, action, detail] = interaction.customId.split(':');
    if (action === setupActions.openItem) {
      await openPreviewItem(interaction, context, detail ?? '');
      return;
    }
    // Finding the busiest channels can take seconds, so say what's happening.
    if (action === setupActions.chooseChannels) await interaction.update(loadingScreen);
    else await interaction.deferUpdate();

    const saved = await loadSetup(context.db, interaction.guildId);
    switch (action) {
      case setupActions.chooseChannels:
        if (saved.watchedChannelIds.length === 0 && !saved.audienceRoleId && membersNeedRole(interaction.guild)) {
          await interaction.editReply(roleScreen());
        } else {
          await showChannels(interaction, context, saved);
        }
        break;
      case setupActions.changeRole:
        await interaction.editReply(roleScreen());
        break;
      case setupActions.everyone:
        await saveAudience(interaction, context, saved, interaction.guild.roles.everyone);
        break;
      case setupActions.pickRole: {
        const role = interaction.isRoleSelectMenu()
          ? interaction.guild.roles.cache.get(interaction.values[0] ?? '')
          : undefined;
        await saveAudience(interaction, context, saved, role);
        break;
      }
      case setupActions.watchSuggested:
        await saveChannels(interaction, context, saved, readSelectedChannels(interaction));
        break;
      case setupActions.pickChannels:
        await saveChannels(
          interaction,
          context,
          saved,
          interaction.isChannelSelectMenu() ? interaction.values : [],
        );
        break;
      case setupActions.preview:
        await showPreview(interaction, context, saved, detail);
        break;
      case setupActions.turnOn: {
        const { guild, user } = interaction;
        await turnOn(context.db, guild.id);
        const preview = await loadLatestPreview(context.db, { serverId: guild.id, userId: user.id }, settings);
        if (preview?.status === 'ready') await interaction.editReply(await createPreviewScreen(guild, context.db, preview));
        await interaction.followUp({ content: turnedOnNotice, flags: MessageFlags.Ephemeral });
        break;
      }
      default:
        await showChannels(interaction, context, saved);
    }
  },
};

/** Discord hides the command too, but a server's admins can change who sees it. */
async function refuse(interaction: ChatInputCommandInteraction | MessageComponentInteraction) {
  let content: string;
  if (!interaction.inCachedGuild()) content = 'Add me to a server first, then run /setup there.';
  else if (!interaction.memberPermissions.has(PermissionFlagsBits.ManageGuild)) {
    content = 'You need the **Manage Server** permission to set me up.';
  } else return false;
  await interaction.reply({ content, flags: MessageFlags.Ephemeral });
  return true;
}

/** Shows the saved preview if a new one would find the same, and makes a new one otherwise. */
async function showPreview(interaction: Component, context: CommandContext, saved: Setup, which: string | undefined) {
  const { guild, user } = interaction;
  const show = (screen: Screen) => interaction.editReply(screen);
  if (context.previews.follow(guild.id, user.id, show)) return;

  const owner = { serverId: guild.id, userId: user.id };
  const earlier = which === 'earlier' ? await loadLatestPreview(context.db, owner, settings, 'ready') : undefined;
  if (earlier) {
    await show(await createPreviewScreen(guild, context.db, earlier));
    return;
  }
  const preview = await loadLatestPreview(context.db, owner, settings);
  if (preview?.status === 'running') {
    await show(stillWorkingScreen);
    return;
  }
  const isWorthMaking =
    !preview ||
    (canLookAgain(guild, preview, saved) && (which === 'again' || preview.status === 'stopped' || isOutdated(guild, preview, saved)));
  if (!isWorthMaking) {
    await show(await createPreviewScreen(guild, context.db, preview));
    return;
  }

  const audience = findAudience(guild, saved.audienceRoleId);
  const canRead =
    audience && canBeAudience(audience) && checkChannels(guild, saved.watchedChannelIds, audience).allowed.length > 0;
  if (!canRead) {
    // Says what is wrong with the role or the channels.
    await showChannels(interaction, context, saved);
    return;
  }
  context.previews.start(guild, user.id, saved, show);
}

async function showChannels(
  interaction: Component | ChatInputCommandInteraction<'cached'>,
  { logger }: CommandContext,
  saved: Setup,
  extra: { refused?: RefusedChannel[]; notice?: string } = {},
) {
  const { guild } = interaction;
  const audience = findAudience(guild, saved.audienceRoleId);
  if (!audience || !canBeAudience(audience)) {
    const notice = audience
      ? 'I can’t use your member role anymore, because it became an administrator role.'
      : 'The member role you picked before was deleted.';
    await interaction.editReply(roleScreen(notice));
    return;
  }

  const { allowed, refused } = checkChannels(guild, saved.watchedChannelIds, audience);
  // A saved channel can also be one that was just refused.
  const newlyRefused = (extra.refused ?? []).filter(({ id }) => !refused.some((other) => other.id === id));
  let suggested: string[] = [];
  if (saved.watchedChannelIds.length === 0) {
    try {
      suggested = await suggestChannels(guild, audience, logger);
    } catch (error) {
      // The owner can still pick channels without suggestions.
      logger.warn({ err: error }, 'Could not suggest channels');
    }
  }
  await interaction.editReply(
    channelScreen({
      id: interaction.id,
      audienceRoleId: saved.audienceRoleId,
      watched: allowed,
      suggested,
      refused: [...refused, ...newlyRefused],
      notice: extra.notice,
    }),
  );
}

async function saveAudience(
  interaction: Component,
  context: CommandContext,
  saved: Setup,
  role: Role | undefined,
) {
  if (!role || !canBeAudience(role)) {
    const notice = 'I can’t use that role. Pick one that regular members get, not a bot’s role or an administrator role.';
    await interaction.editReply(roleScreen(notice));
    return;
  }
  const { guild } = interaction;
  const { allowed, refused } = checkChannels(guild, saved.watchedChannelIds, role);
  const updated = { audienceRoleId: role.id === guild.id ? null : role.id, watchedChannelIds: allowed };
  await saveSetup(context.db, guild.id, updated);
  await showChannels(interaction, context, updated, { refused, notice: 'Member role saved.' });
}

async function saveChannels(
  interaction: Component,
  context: CommandContext,
  saved: Setup,
  channelIds: string[],
) {
  const { guild } = interaction;
  const audience = findAudience(guild, saved.audienceRoleId);
  const { allowed, refused } = audience
    ? checkChannels(guild, channelIds, audience)
    : { allowed: [], refused: [] };
  if (!audience || allowed.length === 0) {
    const notice = 'Nothing was changed. Pick at least one channel I can watch.';
    await showChannels(interaction, context, saved, { refused, notice });
    return;
  }
  const updated = { ...saved, watchedChannelIds: allowed };
  await saveSetup(context.db, guild.id, updated);
  await showChannels(interaction, context, updated, { refused, notice: 'Saved.' });
}

function checkChannels(guild: Guild, channelIds: string[], audience: Role) {
  const allowed: string[] = [];
  const refused: RefusedChannel[] = [];
  for (const id of channelIds) {
    const problem = findChannelProblem(guild, id, audience);
    if (problem) refused.push({ id, problem });
    else allowed.push(id);
  }
  return { allowed, refused };
}

async function suggestChannels(guild: Guild, audience: Role, logger: CommandContext['logger']) {
  const now = Date.now();
  const { suggestionLookbackMs: lookbackMs, suggestedChannels: limit } = settings;
  // Ask Discord again, because the saved copy of each channel's last message goes out of date.
  const channels = await guild.channels.fetch();
  const lastMessageAt = (id: string | null) => (id ? SnowflakeUtil.timestampFrom(id) : 0);
  const recent = [...channels.values()]
    .filter((channel) => channel?.type === ChannelType.GuildText)
    .filter(({ id }) => !findChannelProblem(guild, id, audience))
    .filter(({ lastMessageId }) => lastMessageAt(lastMessageId) >= now - lookbackMs)
    .sort((a, b) => lastMessageAt(b.lastMessageId) - lastMessageAt(a.lastMessageId))
    .slice(0, settings.channelsCheckedForSuggestions);
  const activity = await readActivity(recent, settings.suggestionTimeoutMs, logger);
  return pickBusiest(activity, { now, lookbackMs, limit });
}

/** The channels already selected in the message's menu. Discord sends the message with each click. */
function readSelectedChannels({ message }: Component): string[] {
  return message.components
    .filter((row) => row.type === ComponentType.ActionRow)
    .flatMap((row) => row.components)
    .filter((component) => component.type === ComponentType.ChannelSelect)
    .flatMap(({ data }) => data.default_values ?? [])
    .filter(({ type }) => type === SelectMenuDefaultValueType.Channel)
    .map(({ id }) => id);
}
