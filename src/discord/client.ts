import { Client, Events, GatewayIntentBits } from 'discord.js';
import type { Logger } from 'pino';
import type { Db } from '../db/client.js';
import { commands } from './commands/index.js';
import { handleInteraction } from './handle-interaction.js';
import { hasMessageContent, MESSAGE_CONTENT_HELP } from './message-content.js';
import { createPreviewRuns } from './preview-runs.js';

export function createClient(db: Db, logger: Logger, previews = createPreviewRuns(db, logger)): Client {
  const client = new Client({
    intents: [GatewayIntentBits.Guilds],
    // Nothing the bot sends may ping anyone.
    allowedMentions: { parse: [], repliedUser: false },
  });

  client.once(Events.ClientReady, (ready) => {
    logger.info({ bot: ready.user.tag, servers: ready.guilds.cache.size }, 'Bot is online');
    if (!hasMessageContent(ready.application.flags.bitfield)) logger.warn(MESSAGE_CONTENT_HELP);
  });
  client.on(Events.InteractionCreate, (interaction) => {
    void handleInteraction(interaction, commands, { db, logger, previews });
  });
  // Without an error listener, a connection error would crash the process.
  client.on(Events.Error, (error) => {
    logger.error({ err: error }, 'Discord client error');
  });

  return client;
}
