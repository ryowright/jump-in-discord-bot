import { loadEnvOrExit } from './config/env.js';
import { createClient } from './discord/client.js';
import { createLogger } from './logger.js';

const env = loadEnvOrExit();
const logger = createLogger(env.LOG_LEVEL);
const client = createClient(logger);

// Railway sends SIGTERM when it replaces a deployment. Ctrl+C sends SIGINT.
let shuttingDown = false;
async function shutDown(signal: NodeJS.Signals) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down');
  try {
    await client.destroy();
    process.exit(0);
  } catch (error) {
    logger.error({ err: error }, 'Could not disconnect cleanly');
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
