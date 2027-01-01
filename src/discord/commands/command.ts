import type {
  ChatInputCommandInteraction,
  MessageComponentInteraction,
  RESTPostAPIChatInputApplicationCommandsJSONBody,
} from 'discord.js';
import type { Logger } from 'pino';
import type { Db } from '../../db/client.js';
import type { PreviewRuns } from '../preview-runs.js';

/** What commands need besides the interaction */
export interface CommandContext {
  db: Db;
  logger: Logger;
  previews: PreviewRuns;
}

export interface Command {
  data: RESTPostAPIChatInputApplicationCommandsJSONBody;
  execute(interaction: ChatInputCommandInteraction, context: CommandContext): Promise<void>;
  /** Handles buttons and menus whose custom ID starts with the command's name and a colon. */
  handleComponent?(interaction: MessageComponentInteraction, context: CommandContext): Promise<void>;
}
