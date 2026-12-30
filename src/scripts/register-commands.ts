import { REST, Routes, type RESTGetCurrentApplicationResult } from 'discord.js';
import { discordEnvSchema, loadEnvOrExit } from '../config/env.js';
import { commands } from '../discord/commands/index.js';
import { createLogger } from '../logger.js';

// Replaces all of the app's slash commands with the current list.
// The token decides which Discord app this changes: development or production.
const env = loadEnvOrExit(discordEnvSchema);
const logger = createLogger(env.LOG_LEVEL);
const rest = new REST().setToken(env.DISCORD_TOKEN);

try {
  const app = (await rest.get(Routes.currentApplication())) as RESTGetCurrentApplicationResult;
  await rest.put(Routes.applicationCommands(app.id), { body: commands.map(({ data }) => data) });
  logger.info({ app: app.name, commands: commands.map(({ data }) => data.name) }, 'Commands registered');
} catch (error) {
  logger.fatal({ err: error }, 'Could not register commands. Check DISCORD_TOKEN');
  process.exitCode = 1;
}
