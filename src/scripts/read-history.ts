import { Client, Events, GatewayIntentBits, type Guild } from 'discord.js';
import { botEnvSchema, loadEnvOrExit } from '../config/env.js';
import { settings } from '../config/settings.js';
import { createDb } from '../db/client.js';
import { MessageContentError } from '../discord/message-content.js';
import { loadHistory } from '../discord/message-history.js';
import { createLogger } from '../logger.js';
import { describeHistory } from './history-report.js';

// Reads the watched channels of one server and prints a count for each. Saves nothing.
// This client has no command or server events, so it can run next to the bot.
const env = loadEnvOrExit(botEnvSchema);
const logger = createLogger(env.LOG_LEVEL);
const db = createDb(env.DATABASE_URL, logger);
const client = new Client({ intents: [GatewayIntentBits.Guilds] });
client.on(Events.Error, (error) => logger.error({ err: error }, 'Discord client error'));

try {
  const ready = new Promise<void>((resolve) => client.once(Events.ClientReady, () => resolve()));
  await client.login(env.DISCORD_TOKEN);
  await ready;
  const guild = findServer(process.argv[2]);
  if (guild) await report(guild);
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

function findServer(id: string | undefined): Guild | undefined {
  const servers = client.guilds.cache;
  const guild = id ? servers.get(id) : servers.size === 1 ? servers.first() : undefined;
  if (!guild) {
    console.error(id ? `The bot isn't in a server with the ID ${id}.` : 'Say which server to read:');
    for (const server of servers.values()) console.error(`  npm run history -- ${server.id}   (${server.name})`);
    if (servers.size === 0) console.error("  The bot isn't in any server yet.");
  }
  return guild;
}

async function report(guild: Guild) {
  console.log(`Reading ${guild.name}…\n`);
  const start = performance.now();
  const history = await loadHistory(guild, db, logger);
  if (history.channels.length === 0) {
    console.log('No channels are watched yet. Run /setup in the server first.');
    return;
  }
  const days = settings.historyLookbackMs / (24 * 60 * 60 * 1000);
  const channelName = (id: string) => guild.channels.cache.get(id)?.name ?? id;
  console.log(describeHistory(history, { days, channelName }));
  console.log(`Took ${((performance.now() - start) / 1000).toFixed(1)} seconds`);
}
