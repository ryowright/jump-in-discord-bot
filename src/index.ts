import { botEnvSchema, loadEnvOrExit } from './config/env.js';
import { createDb } from './db/client.js';
import { createClient } from './discord/client.js';
import { registerServerEvents } from './discord/server-events.js';
import { createLogger } from './logger.js';

const env = loadEnvOrExit(botEnvSchema);
const logger = createLogger(env.LOG_LEVEL);
const db = createDb(env.DATABASE_URL, logger);
const client = createClient(db, logger);
registerServerEvents(client, db, logger);

// Railway sends SIGTERM when it replaces a deployment. Ctrl+C sends SIGINT.
let shuttingDown = false;
async function shutDown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  // A stuck query must not keep the process alive.
  setTimeout(() => process.exit(1), 5_000).unref();
  try {
    await client.destroy();
    await db.$disconnect();
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Could not shut down cleanly');
    process.exit(1);
  }
}
process.on('SIGTERM', (signal) => void shutDown(signal));
process.on('SIGINT', (signal) => void shutDown(signal));

try {
  await client.login(env.DISCORD_TOKEN);
} catch (error) {
  logger.fatal({ err: error }, 'Could not log in to Discord. Check DISCORD_TOKEN');
  process.exit(1);
}
