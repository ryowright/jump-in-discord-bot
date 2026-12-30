import { Client, Events, GatewayIntentBits } from 'discord.js';
import type { Logger } from 'pino';
import { commands } from './commands/index.js';
import { handleInteraction } from './handle-interaction.js';

export function createClient(logger: Logger): Client {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    // Nothing the bot sends may ping anyone.
    allowedMentions: { parse: [], repliedUser: false },
  });

  client.once(Events.ClientReady, (ready) => {
    logger.info({ bot: ready.user.tag, servers: ready.guilds.cache.size }, 'Bot is online');
  });
  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, commands, logger);
  });
  // Without an error listener, a connection error would crash the process.
  client.on(Events.Error, (error) => {
    logger.error({ err: error }, 'Discord client error');
  });

  return client;
}
