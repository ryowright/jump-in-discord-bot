import {
  MessageFlags,
  type ChatInputCommandInteraction,
  type Interaction,
  type MessageComponentInteraction,
} from 'discord.js';
import type { Command, CommandContext } from './commands/command.js';

/** Runs the matching command, button or menu. A failure is logged and never crashes the bot. */
export async function handleInteraction(
  interaction: Interaction,
  commands: readonly Command[],
  context: CommandContext,
): Promise<void> {
  if (!interaction.isChatInputCommand() && !interaction.isMessageComponent()) return;

  const { logger } = context;
  // Buttons and menus have custom IDs such as "setup:pick-role".
  const customId = interaction.isMessageComponent() ? interaction.customId : undefined;
  const commandName = interaction.isMessageComponent()
    ? interaction.customId.split(':')[0]
    : interaction.commandName;
  try {
    const command = commands.find(({ data }) => data.name === commandName);
    if (interaction.isMessageComponent()) {
      if (command?.handleComponent) {
        await command.handleComponent(interaction, context);
        return;
      }
    } else if (command) {
      await command.execute(interaction, context);
      return;
    }
    logger.warn({ commandName, customId }, 'Unknown command. Are the registered commands up to date?');
    await replyPrivately(interaction, 'I don’t know that command. It may have been removed.');
  } catch (error) {
    logger.error({ err: error, commandName, customId }, 'Command failed');
    try {
      await replyPrivately(interaction, 'Something went wrong. Please run the command again.');
    } catch (replyError) {
      logger.warn({ err: replyError, commandName, customId }, 'Could not send the error reply');
    }
  }
}

async function replyPrivately(
  interaction: ChatInputCommandInteraction | MessageComponentInteraction,
  content: string,
) {
  const message = { content, flags: MessageFlags.Ephemeral } as const;
  if (interaction.replied || interaction.deferred) await interaction.followUp(message);
  else await interaction.reply(message);
}
