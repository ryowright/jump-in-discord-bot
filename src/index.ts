import { createClaude } from './ai/claude.js';
import { botEnvSchema, loadEnvOrExit } from './config/env.js';
import { settings } from './config/settings.js';
import { createDb } from './db/client.js';
import { createClient } from './discord/client.js';
import { createPreviewRuns } from './discord/preview-runs.js';
import { registerServerEvents } from './discord/server-events.js';
import { createLogger } from './logger.js';

const env = loadEnvOrExit(botEnvSchema);
const logger = createLogger(env.LOG_LEVEL);
const db = createDb(env.DATABASE_URL, logger);
const ai = env.ANTHROPIC_API_KEY ? createClaude(env.ANTHROPIC_API_KEY, settings) : undefined;
if (!ai) logger.warn('ANTHROPIC_API_KEY is missing, so the bot can’t make previews');
const previews = createPreviewRuns(db, logger, ai);
const client = createClient(db, logger, previews);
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
    await previews.shutDown();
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
