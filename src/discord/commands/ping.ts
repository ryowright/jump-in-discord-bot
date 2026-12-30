import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { Command } from './command.js';

export const ping: Command = {
  data: new SlashCommandBuilder()
    .setName('ping')
    .setDescription('Check that the bot is online')
    .toJSON(),

  async execute(interaction) {
    await interaction.reply({ content: 'Pong! I’m online.', flags: MessageFlags.Ephemeral });
  },
};
