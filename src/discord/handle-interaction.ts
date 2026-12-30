import { MessageFlags, type ChatInputCommandInteraction, type Interaction } from 'discord.js';
import type { Logger } from 'pino';
import type { Command } from './commands/command.js';

/** Runs the matching slash command. A failing command is logged and never crashes the bot. */
export async function handleInteraction(
  interaction: Interaction,
  commands: readonly Command[],
  logger: Logger,
): Promise<void> {
  if (!interaction.isChatInputCommand()) return;

  const { commandName } = interaction;
  try {
    const command = commands.find(({ data }) => data.name === commandName);
    if (!command) {
      logger.warn({ commandName }, 'Unknown command. Are the registered commands up to date?');
      await replyPrivately(interaction, 'I don’t know that command. It may have been removed.');
      return;
    }
    await command.execute(interaction);
  } catch (error) {
    logger.error({ err: error, commandName }, 'Command failed');
    try {
      await replyPrivately(interaction, 'Something went wrong. Please try again.');
    } catch (replyError) {
      logger.warn({ err: replyError, commandName }, 'Could not send the error reply');
    }
  }
}

async function replyPrivately(interaction: ChatInputCommandInteraction, content: string) {
  const message = { content, flags: MessageFlags.Ephemeral } as const;
  if (interaction.replied || interaction.deferred) await interaction.followUp(message);
  else await interaction.reply(message);
}
