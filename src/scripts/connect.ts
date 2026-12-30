import { Client, Events, GatewayIntentBits, type Guild } from 'discord.js';
import type { Logger } from 'pino';
import { botEnvSchema, loadEnvOrExit } from '../config/env.js';
import { createDb, type Db } from '../db/client.js';
import { MessageContentError } from '../discord/message-content.js';
import { createLogger } from '../logger.js';

/**
 * Connects, runs a script on the server whose ID was given, then exits. The client has no command
 * or server events, so it can run next to the bot.
 */
export async function runOnServer(
  command: string,
  run: (guild: Guild, db: Db, logger: Logger) => Promise<void>,
): Promise<never> {
  const env = loadEnvOrExit(botEnvSchema);
  const logger = createLogger(env.LOG_LEVEL);
  const db = createDb(env.DATABASE_URL, logger);
  const client = new Client({ intents: [GatewayIntentBits.Guilds] });
  client.on(Events.Error, (error) => logger.error({ err: error }, 'Discord client error'));

  try {
    const ready = new Promise<void>((resolve) => client.once(Events.ClientReady, () => resolve()));
    await client.login(env.DISCORD_TOKEN);
    await ready;
    const guild = findServer(client, command, process.argv[2]);
    if (guild) await run(guild, db, logger);
    else process.exitCode = 1;
  } catch (error) {
    if (error instanceof MessageContentError) console.error(`${error.message}.`);
    else logger.fatal({ err: error }, 'Could not read the history. Check DISCORD_TOKEN and that Postgres is running');
    process.exitCode = 1;
  }
  await client.destroy();
  await db.$disconnect();
  // Requests that ran out of time may still be waiting for Discord.
  process.exit();
}

function findServer(client: Client, command: string, id: string | undefined): Guild | undefined {
  const servers = client.guilds.cache;
  const guild = id ? servers.get(id) : servers.size === 1 ? servers.first() : undefined;
  if (!guild) {
    console.error(id ? `The bot isn't in a server with the ID ${id}.` : 'Say which server to read:');
    for (const server of servers.values()) console.error(`  npm run ${command} -- ${server.id}   (${server.name})`);
    if (servers.size === 0) console.error("  The bot isn't in any server yet.");
  }
  return guild;
}
