import type { Command } from './command.js';
import { ping } from './ping.js';

/** Every slash command. Run `npm run register` after changing this list or a command's data. */
export const commands: readonly Command[] = [ping];
