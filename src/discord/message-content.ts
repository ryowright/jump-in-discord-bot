import { ApplicationFlags, Routes, type APIApplication, type REST } from 'discord.js';
import { startDeadline } from './deadline.js';

export const MESSAGE_CONTENT_HELP =
  'Message text is turned off for this Discord app. In the Discord Developer Portal, open the app, ' +
  'go to Bot > Privileged Gateway Intents and turn on Message Content Intent';

export class MessageContentError extends Error {
  override name = 'MessageContentError';
}

/** Whether Discord sends this app message text. If not, the text arrives blank with no error. */
export function hasMessageContent(appFlags: number): boolean {
  // Discord sets the "limited" flag on small apps and the other one on approved apps.
  return (appFlags & (ApplicationFlags.GatewayMessageContent | ApplicationFlags.GatewayMessageContentLimited)) !== 0;
}

/** Asks Discord each time, so turning the setting on works without a restart. */
export async function requireMessageContent(rest: REST, timeoutMs: number): Promise<void> {
  const app = (await startDeadline(timeoutMs).run((signal) =>
    rest.get(Routes.currentApplication(), { signal }),
  )) as APIApplication | undefined;
  if (!app) throw new Error('Discord took too long to say whether message text is turned on');
  if (!hasMessageContent(app.flags ?? 0)) throw new MessageContentError(MESSAGE_CONTENT_HELP);
}
