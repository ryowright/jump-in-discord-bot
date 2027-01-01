import {
  DiscordAPIError,
  MessageFlags,
  RESTJSONErrorCodes,
  Routes,
  type APIMessage,
  type Guild,
  type MessageComponentInteraction,
} from 'discord.js';
import { settings } from '../config/settings.js';
import { countWords } from '../core/message-text.js';
import { loadPreviewItem, savePreviewClick, type SavedPreviewItem } from '../db/previews.js';
import { loadSetup } from '../db/setup.js';
import type { CommandContext } from './commands/command.js';
import { startDeadline } from './deadline.js';
import { deletedItemNotice, expiredItemNotice, hiddenItemNotice, linkScreen } from './preview-messages.js';
import { canShow } from './preview-screen.js';

/**
 * Answers a click on an item with a link to its message, and saves the click. Discord doesn't say
 * whether the link was opened after that.
 */
export async function openPreviewItem(
  interaction: MessageComponentInteraction<'cached'>,
  { db, logger }: CommandContext,
  conversationId: string,
): Promise<void> {
  await interaction.deferReply({ flags: MessageFlags.Ephemeral });
  const { guild, user } = interaction;
  const item = await loadPreviewItem(db, { conversationId, serverId: guild.id, userId: user.id }, settings);
  if (!item) {
    await interaction.editReply(expiredItemNotice);
    return;
  }
  try {
    await savePreviewClick(db, conversationId, user.id);
  } catch (error) {
    // The owner should still get the link.
    logger.error({ err: error, serverId: guild.id }, 'Could not save a click');
  }

  const { channelId } = item.conversation;
  if (!canShow(guild, channelId, await loadSetup(db, guild.id))) {
    await interaction.editReply(hiddenItemNotice);
    return;
  }
  const messageId = await findLinkedMessage(guild, item, logger);
  await interaction.editReply(
    messageId
      ? linkScreen(item, `https://discord.com/channels/${guild.id}/${channelId}/${messageId}`, messageId !== item.linkMessageId)
      : deletedItemNotice,
  );
}

/**
 * Finds the message to link to. If the picked one was deleted, takes the latest one left in the
 * conversation with some substance, or else the latest. Returns undefined if none is left.
 */
async function findLinkedMessage(
  guild: Guild,
  { linkMessageId, conversation: { channelId, messageIds } }: SavedPreviewItem,
  logger: CommandContext['logger'],
): Promise<string | undefined> {
  const deadline = startDeadline(settings.linkCheckTimeoutMs);
  let latest: string | undefined;
  const others = messageIds.filter((id) => id !== linkMessageId).reverse();
  for (const id of [linkMessageId, ...others.slice(0, settings.linkFallbacks)]) {
    try {
      const message = (await deadline.run((signal) =>
        guild.client.rest.get(Routes.channelMessage(channelId, id), { signal }),
      )) as APIMessage | undefined;
      // Out of time. A link that may not work is better than none.
      if (!message) return latest ?? id;
      if (id === linkMessageId || countWords(message.content) >= settings.substanceWords) return id;
      latest ??= id;
    } catch (error) {
      if (error instanceof DiscordAPIError && error.code === RESTJSONErrorCodes.UnknownMessage) continue;
      logger.warn({ err: error, serverId: guild.id, channelId }, 'Could not check the message of an item');
      return latest ?? id;
    }
  }
  return latest;
}
